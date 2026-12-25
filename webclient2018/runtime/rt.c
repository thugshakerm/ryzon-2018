#include "rt.h"

uint32_t rt_data_end;

typedef struct { GuestFn fn; uint32_t arg; } HostFn;
static HostFn hostfns[RT_HOSTFN_MAX];
static uint32_t hostfn_count;

uint32_t rt_hostfn(GuestFn fn, uint32_t arg) {
    if (hostfn_count >= RT_HOSTFN_MAX) rt_fatal("too many host functions\n");
    hostfns[hostfn_count].fn = fn;
    hostfns[hostfn_count].arg = arg;
    return RT_HOSTFN_BASE + RT_HOSTFN_STRIDE * hostfn_count++;
}

static uint32_t plt_imm(uint32_t ins) {
    uint32_t imm = ins & 0xffu, r = ((ins >> 8) & 0xfu) * 2u;
    return r ? (imm >> r) | (imm << (32u - r)) : imm;
}

static void kuser(Cpu *c, uint32_t a) {
    if (a == 0xffff0fa0u) {
        __atomic_thread_fence(__ATOMIC_SEQ_CST);
    } else if (a == 0xffff0fc0u) {
        uint32_t expected = c->r[0];
        int ok = __atomic_compare_exchange_n((uint32_t *)HP(c->r[2]), &expected, c->r[1], 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST);
        c->r[0] = ok ? 0 : 1;
        c->c = ok ? 1 : 0;
        c->z = ok ? 1 : 0;
    } else if (a == 0xffff0f60u) {
        uint64_t expected = *(uint64_t *)HP(c->r[0]);
        uint64_t desired = *(uint64_t *)HP(c->r[1]);
        int ok = __atomic_compare_exchange_n((uint64_t *)HP(c->r[2]), &expected, desired, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST);
        c->r[0] = ok ? 0 : 1;
        c->c = ok ? 1 : 0;
        c->z = ok ? 1 : 0;
    } else if (a == 0xffff0fe0u) {
        c->r[0] = c->tls;
    } else if (a == 0xffff0ffcu) {
        c->r[0] = 2;
    } else {
        rt_trap(c, a, "unknown kernel helper");
    }
}

#define FN_BLOCK 6
static uint32_t *fn_index;
static uint32_t fn_first, fn_blocks;

extern void F_2b64a0(Cpu *c), F_683260(Cpu *c), F_25d434(Cpu *c), F_54d6f6(Cpu *c);
WASM_IMPORT(js_fullscreen) void js_fullscreen(uint32_t on);

static void lua_home_page_enabled(Cpu *c) {
    static uint32_t connected;
    uint32_t service = c->r[0];
    if (connected != service) {
        connected = service;
        F_2b64a0(c);
        c->r[1] = c->r[0];
        c->r[0] = service;
        F_683260(c);
    }
    c->r[0] = LD8(service + 0x50u);
}

static void toggle_fullscreen(Cpu *c) {
    F_25d434(c);
    uint32_t on = !LD8(c->r[0] + 0xafu);
    c->r[1] = on;
    F_54d6f6(c);
    js_fullscreen(on);
}

static const FnEntry replaced[] = { { 0x1682f78u, lua_home_page_enabled }, { 0x15d4144u, toggle_fullscreen } };

static void replace_functions(void) {
    for (uint32_t i = 0; i < sizeof replaced / sizeof *replaced; i++) {
        uint32_t lo = 0, hi = rt_fn_count;
        while (lo < hi) {
            uint32_t mid = (lo + hi) / 2;
            if (rt_fn_table[mid].addr < replaced[i].addr) lo = mid + 1;
            else hi = mid;
        }
        if (lo == rt_fn_count || rt_fn_table[lo].addr != replaced[i].addr) rt_fatal("a replaced function is missing\n");
        uintptr_t entry = (uintptr_t)&rt_fn_table[lo];
        __asm__("" : "+r"(entry));
        *(GuestFn volatile *)(entry + offsetof(FnEntry, fn)) = replaced[i].fn;
    }
}

void rt_index_functions(void) {
    if (!rt_fn_count) return;
    replace_functions();
    fn_first = rt_fn_table[0].addr >> FN_BLOCK;
    uint32_t last = rt_fn_table[rt_fn_count - 1].addr >> FN_BLOCK;
    uint32_t blocks = last - fn_first + 1;
    uint32_t *index = (uint32_t *)HP(rt_malloc(4 * blocks));
    uint32_t i = 0;
    for (uint32_t b = 0; b < blocks; b++) {
        while (i < rt_fn_count && (rt_fn_table[i].addr >> FN_BLOCK) < fn_first + b) i++;
        index[b] = i;
    }
    fn_blocks = blocks;
    __atomic_store_n(&fn_index, index, __ATOMIC_RELEASE);
}

void rt_call(Cpu *c, uint32_t addr) {
    uint32_t a = addr & ~1u;
    if (a >= RT_HOSTFN_BASE && a < RT_HOSTFN_BASE + hostfn_count * RT_HOSTFN_STRIDE) {
        HostFn *h = &hostfns[(a - RT_HOSTFN_BASE) / RT_HOSTFN_STRIDE];
        c->hostarg = h->arg;
        h->fn(c);
        return;
    }
    if (a >= RT_IMPORT_BASE && a < RT_IMPORT_BASE + rt_import_count * RT_IMPORT_STRIDE) {
        rt_import_table[(a - RT_IMPORT_BASE) / RT_IMPORT_STRIDE].fn(c);
        return;
    }
    uint32_t block = (a >> FN_BLOCK) - fn_first;
    if (block < fn_blocks) {
        for (uint32_t i = fn_index[block]; i < rt_fn_count && rt_fn_table[i].addr <= a; i++) {
            if (rt_fn_table[i].addr == a) {
                rt_fn_table[i].fn(c);
                return;
            }
        }
    }
    if (a >= 0xffff0f00u) {
        kuser(c, a);
        return;
    }
    if (!(addr & 3u) && a >= RT_BASE && a + 12u <= RT_BASE + rt_image_span) {
        uint32_t w0 = LD32(a), w1 = LD32(a + 4), w2 = LD32(a + 8);
        if ((w0 & 0xfffff000u) == 0xe28fc000u && (w1 & 0xfffff000u) == 0xe28cc000u && (w2 & 0xfffff000u) == 0xe5bcf000u) {
            uint32_t got = a + 8 + plt_imm(w0) + plt_imm(w1) + (w2 & 0xfffu);
            uint32_t target = LD32(got);
            if (target && target != addr) {
                c->r[12] = got;
                rt_call(c, target);
                return;
            }
        }
        if (w0 == 0xe59fc000u && w1 == 0xe08cf00fu) {
            uint32_t target = w2 + a + 12u;
            c->r[12] = target;
            rt_call(c, target);
            return;
        }
        if (w0 == 0xe59fc004u && w1 == 0xe08fc00cu && w2 == 0xe12fff1cu) {
            uint32_t target = LD32(a + 12u) + a + 12u;
            c->r[12] = target;
            rt_call(c, target);
            return;
        }
        if (w0 == 0xe51ff004u) {
            rt_call(c, w1);
            return;
        }
    }
    rt_trap(c, addr, "call to unknown address");
}

void rt_trap(Cpu *c, uint32_t addr, const char *what) {
    rt_log("trap at 0x%08x (image 0x%x): %s\n", addr, addr - RT_BASE, what);
    for (int i = 0; i < 16; i += 4)
        rt_log("  r%-2d %08x  r%-2d %08x  r%-2d %08x  r%-2d %08x\n", i, c->r[i], i + 1, c->r[i + 1], i + 2, c->r[i + 2], i + 3, c->r[i + 3]);
    rt_log("  lr image 0x%x\n", c->r[14] - RT_BASE);
    js_abort();
}

void rt_unimpl(Cpu *c, const char *name) {
    rt_log("unimplemented import %s (lr image 0x%x)\n", name, c->r[14] - RT_BASE);
    js_abort();
}

void rt_fence(void) { __atomic_thread_fence(__ATOMIC_SEQ_CST); }

void rt_ldrex(Cpu *c, uint32_t addr, uint32_t size) {
    uint64_t v;
    switch (size) {
    case 1: v = __atomic_load_n((uint8_t *)HP(addr), __ATOMIC_SEQ_CST); break;
    case 2: v = __atomic_load_n((uint16_t *)HP(addr), __ATOMIC_SEQ_CST); break;
    case 4: v = __atomic_load_n((uint32_t *)HP(addr), __ATOMIC_SEQ_CST); break;
    default: v = __atomic_load_n((uint64_t *)HP(addr), __ATOMIC_SEQ_CST); break;
    }
    c->ex_addr = addr;
    c->ex_size = size;
    c->ex_val = v;
    c->ex_live = 1;
}

uint32_t rt_strex(Cpu *c, uint32_t addr, uint64_t value, uint32_t size) {
    if (!c->ex_live || c->ex_addr != addr || c->ex_size != size) return 1;
    c->ex_live = 0;
    int ok;
    switch (size) {
    case 1: { uint8_t e = (uint8_t)c->ex_val; ok = __atomic_compare_exchange_n((uint8_t *)HP(addr), &e, (uint8_t)value, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); break; }
    case 2: { uint16_t e = (uint16_t)c->ex_val; ok = __atomic_compare_exchange_n((uint16_t *)HP(addr), &e, (uint16_t)value, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); break; }
    case 4: { uint32_t e = (uint32_t)c->ex_val; ok = __atomic_compare_exchange_n((uint32_t *)HP(addr), &e, (uint32_t)value, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); break; }
    default: { uint64_t e = c->ex_val; ok = __atomic_compare_exchange_n((uint64_t *)HP(addr), &e, value, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); break; }
    }
    return ok ? 0 : 1;
}

void rt_svc(Cpu *c, uint32_t imm) {
    rt_log("svc #%u r7=%u\n", imm, c->r[7]);
    rt_trap(c, c->r[15], "svc");
}

uint32_t fp_cmp32(float a, float b) {
    if (a != a || b != b) return 0x3;
    if (a == b) return 0x6;
    return a < b ? 0x8 : 0x2;
}

uint32_t fp_cmp64(double a, double b) {
    if (a != a || b != b) return 0x3;
    if (a == b) return 0x6;
    return a < b ? 0x8 : 0x2;
}

int32_t fp_s32(double x) {
    if (x != x) return 0;
    if (x >= 2147483647.0) return 2147483647;
    if (x <= -2147483648.0) return (int32_t)0x80000000u;
    return (int32_t)x;
}

uint32_t fp_u32(double x) {
    if (x != x || x <= 0) return 0;
    if (x >= 4294967295.0) return 0xffffffffu;
    return (uint32_t)x;
}

static double pow2(int k) {
    double r = 1;
    while (k > 0) { r *= 2; k--; }
    while (k < 0) { r *= 0.5; k++; }
    return r;
}

float fp_fix_to_f32(uint32_t x, int sign, int fbits) {
    double v = sign ? (double)(int32_t)x : (double)x;
    return (float)(v / pow2(fbits));
}

double fp_fix_to_f64(uint32_t x, int sign, int fbits) {
    double v = sign ? (double)(int32_t)x : (double)x;
    return v / pow2(fbits);
}

uint32_t fp_f_to_fix(double x, int sign, int fbits) {
    double v = x * pow2(fbits);
    return sign ? (uint32_t)fp_s32(v) : fp_u32(v);
}

void cur_regs(ArgCur *a, Cpu *c, uint32_t first) { a->c = c; a->idx = first; a->mode = 0; a->ap = 0; }
void cur_valist(ArgCur *a, Cpu *c, uint32_t ap) { a->c = c; a->ap = ap; a->mode = 1; a->idx = 0; }

uint32_t cur_w(ArgCur *a) {
    if (a->mode) {
        uint32_t v = LD32(a->ap);
        a->ap += 4;
        return v;
    }
    return argw(a->c, a->idx++);
}

uint64_t cur_d(ArgCur *a) {
    if (a->mode) {
        a->ap = (a->ap + 7) & ~7u;
        uint64_t v = LD64(a->ap);
        a->ap += 8;
        return v;
    }
    if (a->idx & 1) a->idx++;
    uint64_t lo = argw(a->c, a->idx), hi = argw(a->c, a->idx + 1);
    a->idx += 2;
    return lo | hi << 32;
}

static void sink_fd(void *ctx, const char *s, uint32_t n) { js_write((int)(uintptr_t)ctx, s, n); }

static uint32_t fmt_host(FmtSink sink, void *ctx, const char *fmt, va_list ap);

void rt_log(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    fmt_host(sink_fd, (void *)2, fmt, ap);
    va_end(ap);
}

_Noreturn void rt_fatal(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    fmt_host(sink_fd, (void *)2, fmt, ap);
    va_end(ap);
    js_abort();
}

typedef struct { char *buf; uint32_t size, len; } BufCtx;

static void sink_buf(void *ctx, const char *s, uint32_t n) {
    BufCtx *b = ctx;
    for (uint32_t i = 0; i < n; i++) {
        if (b->len + 1 < b->size) b->buf[b->len] = s[i];
        b->len++;
    }
}

uint32_t rt_snprintf(char *buf, uint32_t size, const char *fmt, ...) {
    BufCtx b = { buf, size, 0 };
    va_list ap;
    va_start(ap, fmt);
    fmt_host(sink_buf, &b, fmt, ap);
    va_end(ap);
    if (size) buf[b.len < size ? b.len : size - 1] = 0;
    return b.len;
}

uint32_t rt_vsnprintf(char *buf, uint32_t size, const char *fmt, ArgCur *args) {
    BufCtx b = { buf, size, 0 };
    rt_format(sink_buf, &b, fmt, args);
    if (size) buf[b.len < size ? b.len : size - 1] = 0;
    return b.len;
}

typedef struct { va_list *ap; } HostArgs;

static uint32_t fmt_host(FmtSink sink, void *ctx, const char *fmt, va_list ap) {
    uint32_t words[32] __attribute__((aligned(8)));
    uint32_t nw = 0;
    const char *p = fmt;
    while (*p && nw < 30) {
        if (*p++ != '%') continue;
        if (*p == '%') { p++; continue; }
        while (*p && __builtin_strchr("-+ #0123456789.", *p)) p++;
        int ll = 0;
        while (*p == 'l' || *p == 'h' || *p == 'z') { if (*p == 'l') ll++; p++; }
        char conv = *p ? *p++ : 0;
        if (conv == 'f' || conv == 'g' || conv == 'e') {
            if (nw & 1) nw++;
            uint64_t v = from_double(va_arg(ap, double));
            words[nw++] = (uint32_t)v;
            words[nw++] = (uint32_t)(v >> 32);
        } else if (conv == 's' || conv == 'p') {
            words[nw++] = (uint32_t)(uintptr_t)va_arg(ap, const char *);
        } else if (ll >= 2) {
            if (nw & 1) nw++;
            uint64_t v = va_arg(ap, unsigned long long);
            words[nw++] = (uint32_t)v;
            words[nw++] = (uint32_t)(v >> 32);
        } else {
            words[nw++] = va_arg(ap, unsigned int);
        }
    }
    Cpu fake;
    __builtin_memset(&fake, 0, sizeof fake);
    ArgCur a;
    a.c = &fake;
    a.mode = 2;
    a.ap = (uint32_t)(uintptr_t)words;
    a.idx = 0;
    return rt_format(sink, ctx, fmt, &a);
}

#define JB_MAGIC 0x52b1a80fu

void rt_setjmp(Cpu *c, uint32_t ret) {
    uint32_t b = c->r[0];
    ST32(b, JB_MAGIC);
    for (int i = 0; i < 8; i++) ST32(b + 4 + 4 * i, c->r[4 + i]);
    ST32(b + 36, c->r[13]);
    ST32(b + 40, ret);
    for (int i = 0; i < 8; i++) ST64(b + 48 + 8 * i, c->x.d[8 + i]);
    c->r[0] = 0;
}

void H_longjmp(Cpu *c) {
    uint32_t b = c->r[0];
    uint32_t val = c->r[1];
    if (LD32(b) != JB_MAGIC) rt_trap(c, c->r[14], "longjmp to a buffer setjmp did not fill");
    for (int i = 0; i < 8; i++) c->r[4 + i] = LD32(b + 4 + 4 * i);
    c->r[13] = LD32(b + 36);
    c->r[14] = LD32(b + 40);
    for (int i = 0; i < 8; i++) c->x.d[8 + i] = LD64(b + 48 + 8 * i);
    c->r[0] = val ? val : 1;
    c->unw_pc = c->r[14];
    c->unw_sp = c->r[13];
    c->unw = 1;
}

void H_siglongjmp(Cpu *c) { H_longjmp(c); }

int rt_wait(uint32_t *addr, uint32_t expected, int64_t timeout_ns) {
#if defined(__wasm__)
    return __builtin_wasm_memory_atomic_wait32((int *)addr, (int)expected, timeout_ns);
#else
    (void)timeout_ns;
    return __atomic_load_n(addr, __ATOMIC_ACQUIRE) == expected ? 2 : 1;
#endif
}

uint32_t rt_wake(uint32_t *addr, uint32_t count) {
#if defined(__wasm__)
    return __builtin_wasm_memory_atomic_notify((int *)addr, count);
#else
    (void)addr;
    (void)count;
    return 0;
#endif
}

#if defined(__wasm__)
WASM_EXPORT(rt_set_stack) void rt_set_stack(uint32_t top) {
    __asm__ volatile(".globaltype __stack_pointer, i32\n\tlocal.get %0\n\tglobal.set __stack_pointer" : : "r"(top));
}
#endif
