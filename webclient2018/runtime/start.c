#include "rt.h"

uint32_t rt_sF;
static Cpu main_cpu;
static uint32_t next_cpu_tid = 1;

static void init_ctype(uint32_t ctype, uint32_t lower_tab, uint32_t upper_tab) {
    for (int ch = -1; ch < 256; ch++) {
        uint8_t f = 0;
        if (ch >= 'A' && ch <= 'Z') f |= 0x01;
        if (ch >= 'a' && ch <= 'z') f |= 0x02;
        if (ch >= '0' && ch <= '9') f |= 0x04;
        if (ch == ' ' || (ch >= '\t' && ch <= '\r')) f |= 0x08;
        if (ch > ' ' && ch < 127 && !(f & 0x07)) f |= 0x10;
        if ((ch >= 0 && ch < ' ') || ch == 127) f |= 0x20;
        if ((ch >= '0' && ch <= '9') || ((ch | 32) >= 'a' && (ch | 32) <= 'f')) f |= 0x40;
        if (ch == ' ') f |= 0x80;
        if (ctype) ST8(ctype + (uint32_t)(ch + 1), ch < 0 ? 0 : f);
        int lo = ch >= 'A' && ch <= 'Z' ? ch + 32 : ch;
        int up = ch >= 'a' && ch <= 'z' ? ch - 32 : ch;
        if (lower_tab) ST16(lower_tab + 2 * (uint32_t)(ch + 1), (uint32_t)lo);
        if (upper_tab) ST16(upper_tab + 2 * (uint32_t)(ch + 1), (uint32_t)up);
    }
}

static uint32_t data_import(const char *name) {
    for (uint32_t i = 0; i < rt_data_import_count; i++)
        if (!rt_strcmp(rt_data_imports[i].name, name)) return rt_data_imports[i].addr;
    return 0;
}

Cpu *rt_cpu_new(uint32_t stack_size) {
    Cpu *c = (Cpu *)HP(rt_calloc(1, sizeof(Cpu)));
    uint32_t stack = rt_memalign(16, stack_size);
    c->r[13] = (stack + stack_size) & ~15u;
    c->tid = next_cpu_tid++;
    return c;
}

uint32_t rt_guest_calla(Cpu *c, uint32_t addr, int nargs, const uint32_t *args) {
    uint32_t saved[16];
    uint32_t sn = c->n, sz = c->z, sc = c->c, sv = c->v;
    for (int i = 0; i < 16; i++) saved[i] = c->r[i];
    uint32_t extra = nargs > 4 ? (uint32_t)(nargs - 4) : 0;
    uint32_t sp = (c->r[13] - 64 - 4 * extra) & ~7u;
    for (uint32_t i = 0; i < extra; i++) ST32(sp + 4 * i, args[4 + i]);
    for (int i = 0; i < nargs && i < 4; i++) c->r[i] = args[i];
    c->r[13] = sp;
    c->r[14] = 0xfffffff0u;
    rt_call(c, addr);
    if (c->unw) {
        rt_log("unwind to 0x%08x escaped guest call 0x%08x\n", c->unw_pc, addr);
        c->unw = 0;
    }
    uint32_t r0 = c->r[0], r1 = c->r[1];
    for (int i = 0; i < 16; i++) c->r[i] = saved[i];
    c->r[0] = r0;
    c->r[1] = r1;
    c->n = sn; c->z = sz; c->c = sc; c->v = sv;
    return r0;
}

uint32_t rt_guest_call(Cpu *c, uint32_t addr, int nargs, ...) {
    uint32_t args[16];
    va_list ap;
    va_start(ap, nargs);
    for (int i = 0; i < nargs && i < 16; i++) args[i] = va_arg(ap, uint32_t);
    va_end(ap);
    return rt_guest_calla(c, addr, nargs < 16 ? nargs : 16, args);
}

WASM_EXPORT(rt_start) uint32_t rt_start(void) {
    extern uint8_t __heap_base;
    uint32_t hb = (uint32_t)(uintptr_t)&__heap_base;
    if (hb > RT_BASE) rt_fatal("runtime data (%x) overlaps the guest image\n", hb);
    rt_memset(HP(rt_image_file_end), 0, rt_image_span - rt_image_file_end);
    rt_heap_init(rt_image_data_end + 0x100000u);
    rt_index_functions();
    rt_jni_init();
    rt_sF = data_import("__sF");
    if (rt_sF) for (uint32_t i = 0; i < 3; i++) { ST16(rt_sF + i * 84u + 12, i ? 0x8u : 0x4u); ST16(rt_sF + i * 84u + 14, i); }
    uint32_t guard = data_import("__stack_chk_guard");
    if (guard) ST32(guard, 0x5ec0de42u);
    uint32_t ctype = data_import("_ctype_"), lower_tab = data_import("_tolower_tab_"), upper_tab = data_import("_toupper_tab_");
    if (ctype) ST32(ctype, ctype + 8);
    if (lower_tab) ST32(lower_tab, lower_tab + 8);
    if (upper_tab) ST32(upper_tab, upper_tab + 8);
    init_ctype(ctype ? ctype + 8 : 0, lower_tab ? lower_tab + 8 : 0, upper_tab ? upper_tab + 8 : 0);
    Cpu *c = rt_cpu_new(8u << 20);
    main_cpu = *c;
    main_cpu.tid = 1;
    return rt_init_count;
}

WASM_EXPORT(rt_main_cpu) uint32_t rt_main_cpu(void) { return (uint32_t)(uintptr_t)&main_cpu; }

WASM_EXPORT(rt_run_init) void rt_run_init(uint32_t i) {
    if (i < rt_init_count && rt_init_array[i] && rt_init_array[i] != 0xffffffffu && rt_init_array[i] != RT_BASE - 1u) rt_guest_call(&main_cpu, rt_init_array[i], 0);
}

WASM_EXPORT(rt_init_addr) uint32_t rt_init_addr(uint32_t i) { return i < rt_init_count ? rt_init_array[i] : 0; }

WASM_EXPORT(rt_call4) uint32_t rt_call4(uint32_t addr, uint32_t a, uint32_t b, uint32_t c2, uint32_t d) {
    return rt_guest_call(&main_cpu, addr, 4, a, b, c2, d);
}

WASM_EXPORT(rt_calln) uint32_t rt_calln(uint32_t addr, uint32_t args, uint32_t n) {
    return rt_guest_calla(&main_cpu, addr, (int)n, (const uint32_t *)HP(args));
}

WASM_EXPORT(rt_last_r1) uint32_t rt_last_r1(void) { return main_cpu.r[1]; }

WASM_EXPORT(rt_malloc_export) uint32_t rt_malloc_export(uint32_t n) { return rt_malloc(n); }
