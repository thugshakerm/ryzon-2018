#include "rt.h"

#define H(name) void H_##name(Cpu *c)
#define MAX_KEYS 1024

typedef struct {
    uint32_t errno_slot;
    uint32_t values[MAX_KEYS];
} ThreadData;

static uint32_t key_used[MAX_KEYS];
static uint32_t key_dtor[MAX_KEYS];
static ThreadData main_thread;

static ThreadData *td(Cpu *c) {
    if (!c->host) c->host = &main_thread;
    return (ThreadData *)c->host;
}

uint32_t *rt_errno_slot(Cpu *c) {
    ThreadData *t = td(c);
    if (!t->errno_slot) t->errno_slot = rt_calloc(1, 16);
    return (uint32_t *)HP(t->errno_slot);
}

void rt_set_errno(Cpu *c, uint32_t e) { *rt_errno_slot(c) = e; }

H(pthread_key_create) {
    for (uint32_t k = 1; k < MAX_KEYS; k++) {
        if (!key_used[k]) {
            key_used[k] = 1;
            key_dtor[k] = A1;
            ST32(A0, k);
            RET32(0);
            return;
        }
    }
    RET32(11);
}

H(pthread_key_delete) {
    if (A0 < MAX_KEYS) key_used[A0] = 0;
    RET32(0);
}

H(pthread_getspecific) { RET32(A0 < MAX_KEYS ? td(c)->values[A0] : 0); }

H(pthread_setspecific) {
    if (A0 >= MAX_KEYS) { RET32(22); return; }
    td(c)->values[A0] = A1;
    RET32(0);
}

H(pthread_once) {
    uint32_t once = A0, fn = A1;
    uint32_t *w = (uint32_t *)HP(once);
    for (;;) {
        uint32_t v = __atomic_load_n(w, __ATOMIC_ACQUIRE);
        if (v == 2) break;
        if (v == 0 && __atomic_compare_exchange_n(w, &v, 1, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE)) {
            rt_guest_call(c, fn, 0);
            __atomic_store_n(w, 2, __ATOMIC_RELEASE);
            rt_wake(w, 0xffffffffu);
            break;
        }
        rt_wait(w, 1, -1);
    }
    RET32(0);
}

#define MX_KEEP 0xe000u
#define MX_TYPE(v) (((v) >> 14) & 3u)
#define MX_OWNER(v) ((v) >> 16)

static uint32_t mutex_lock(Cpu *c, uint32_t m, int try_only) {
    uint32_t *w = (uint32_t *)HP(m);
    uint32_t v = __atomic_load_n(w, __ATOMIC_RELAXED);
    uint32_t type = MX_TYPE(v);
    uint32_t self = c->tid & 0xffffu;
    if (type && (v & 3u) && MX_OWNER(v) == self) {
        if (type == 2) return 35;
        __atomic_fetch_add(w, 4, __ATOMIC_RELAXED);
        return 0;
    }
    uint32_t own = type ? self << 16 : 0;
    uint32_t state = 1;
    for (;;) {
        uint32_t cur = __atomic_load_n(w, __ATOMIC_RELAXED);
        if ((cur & 3u) == 0) {
            if (__atomic_compare_exchange_n(w, &cur, (cur & MX_KEEP) | own | state, 0, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)) return 0;
            continue;
        }
        if (try_only) return 16;
        if ((cur & 3u) == 1) {
            uint32_t want = (cur & ~3u) | 2u;
            if (!__atomic_compare_exchange_n(w, &cur, want, 0, __ATOMIC_RELAXED, __ATOMIC_RELAXED)) continue;
            cur = want;
        }
        state = 2;
        rt_wait(w, cur, -1);
    }
}

static uint32_t mutex_unlock(Cpu *c, uint32_t m) {
    uint32_t *w = (uint32_t *)HP(m);
    uint32_t v = __atomic_load_n(w, __ATOMIC_RELAXED);
    uint32_t type = MX_TYPE(v);
    if (type) {
        if (!(v & 3u) || MX_OWNER(v) != (c->tid & 0xffffu)) return 1;
        if (v & 0x1ffcu) {
            __atomic_fetch_sub(w, 4, __ATOMIC_RELAXED);
            return 0;
        }
    }
    uint32_t old = __atomic_exchange_n(w, v & MX_KEEP, __ATOMIC_RELEASE);
    if ((old & 3u) == 2) rt_wake(w, 1);
    return 0;
}

H(pthread_mutex_init) { ST32(A0, A1 ? (LD32(A1) & 3u) << 14 : 0); RET32(0); }
H(pthread_mutex_destroy) { RET32(0); }
H(pthread_mutex_lock) { RET32(mutex_lock(c, A0, 0)); }
H(pthread_mutex_trylock) { RET32(mutex_lock(c, A0, 1)); }
H(pthread_mutex_unlock) { RET32(mutex_unlock(c, A0)); }
H(pthread_mutexattr_init) { ST32(A0, 0); RET32(0); }
H(pthread_mutexattr_settype) { ST32(A0, A1 & 3u); RET32(0); }
H(pthread_mutexattr_destroy) { RET32(0); }

static uint32_t cond_wait(Cpu *c, uint32_t cv, uint32_t m, int64_t timeout_ns) {
    uint32_t *w = (uint32_t *)HP(cv);
    uint32_t seq = __atomic_load_n(w, __ATOMIC_RELAXED);
    mutex_unlock(c, m);
    int r = rt_wait(w, seq, timeout_ns);
    mutex_lock(c, m, 0);
    return r == 2 ? 110 : 0;
}

H(pthread_cond_init) { ST32(A0, 0); RET32(0); }
H(pthread_cond_destroy) { RET32(0); }
H(pthread_cond_signal) { __atomic_fetch_add((uint32_t *)HP(A0), 4, __ATOMIC_RELEASE); rt_wake((uint32_t *)HP(A0), 1); RET32(0); }
H(pthread_cond_broadcast) { __atomic_fetch_add((uint32_t *)HP(A0), 4, __ATOMIC_RELEASE); rt_wake((uint32_t *)HP(A0), 0xffffffffu); RET32(0); }
H(pthread_cond_wait) { RET32(cond_wait(c, A0, A1, -1)); }
H(pthread_cond_timedwait) {
    int64_t at = (int64_t)LD32(A2) * 1000000000ll + (int64_t)LD32(A2 + 4);
    int64_t now = (int64_t)(js_wall_ms() * 1e6);
    int64_t left = at - now;
    if (left <= 0) {
        mutex_unlock(c, A1);
        mutex_lock(c, A1, 0);
        RET32(110);
        return;
    }
    RET32(cond_wait(c, A0, A1, left));
}

H(pthread_attr_init) { rt_memset(PTR(A0), 0, 24); RET32(0); }
H(pthread_attr_setdetachstate) { ST32(A0, (LD32(A0) & ~1u) | (A1 & 1u)); RET32(0); }
H(pthread_attr_getdetachstate) { ST32(A1, LD32(A0) & 1u); RET32(0); }
H(pthread_attr_setstacksize) { ST32(A0 + 8, A1); RET32(0); }
H(pthread_attr_setschedparam) { RET32(0); }
H(pthread_self) { RET32(c->tid); }
H(pthread_equal) { RET32(A0 == A1); }

#define MAX_THREADS 512u

typedef struct {
    uint32_t state;
    uint32_t detached;
    uint32_t start, arg, ret;
    uint32_t wasm_stack;
    uint32_t stack_top, stack_size;
    uint32_t gone;
    Cpu *cpu;
} Thread;

static Thread threads[MAX_THREADS];
static uint32_t thread_next = 2;

WASM_IMPORT(js_thread_spawn) uint32_t js_thread_spawn(uint32_t tid, uint32_t wasm_stack_top);

#define ENDED 2u
#define CLAIMED 3u
#define WASM_STACK (1u << 20)

static int claim(Thread *t) {
    if (__atomic_load_n(&t->state, __ATOMIC_ACQUIRE) != ENDED) return 0;
    if (!__atomic_load_n(&t->gone, __ATOMIC_ACQUIRE)) return 0;
    if (!__atomic_load_n(&t->detached, __ATOMIC_ACQUIRE)) return 0;
    uint32_t ended = ENDED;
    return __atomic_compare_exchange_n(&t->state, &ended, CLAIMED, 0, __ATOMIC_ACQ_REL, __ATOMIC_RELAXED);
}

static uint32_t reuse(uint32_t size, uint32_t most) {
    uint32_t used = __atomic_load_n(&thread_next, __ATOMIC_ACQUIRE);
    if (used > MAX_THREADS) used = MAX_THREADS;
    for (uint32_t tid = 2; tid < used; tid++) {
        Thread *t = &threads[tid];
        if (t->stack_size >= size && t->stack_size <= most && claim(t)) return tid;
    }
    return 0;
}

H(pthread_create) {
    uint32_t size = A1 && LD32(A1 + 8) ? LD32(A1 + 8) : 1u << 20;
    if (size < (256u << 10)) size = 256u << 10;
    size = (size + 15u) & ~15u;
    uint32_t tid = reuse(size, 2 * size);
    if (!tid) {
        tid = __atomic_fetch_add(&thread_next, 1, __ATOMIC_RELAXED);
        if (tid >= MAX_THREADS) {
            __atomic_store_n(&thread_next, MAX_THREADS, __ATOMIC_RELAXED);
            tid = reuse(size, 0xffffffffu);
            if (!tid) { RET32(11); return; }
        }
    }
    Thread *t = &threads[tid];
    ThreadData *data;
    if (t->cpu) {
        data = (ThreadData *)t->cpu->host;
        rt_memset(t->cpu, 0, sizeof(Cpu));
        rt_memset(data, 0, sizeof(ThreadData));
        t->cpu->r[13] = t->stack_top;
    } else {
        t->cpu = rt_cpu_new(size);
        t->stack_top = t->cpu->r[13];
        t->stack_size = size;
        data = HP(rt_calloc(1, sizeof(ThreadData)));
        t->wasm_stack = rt_memalign(16, WASM_STACK);
    }
    t->cpu->tid = tid;
    t->cpu->host = data;
    t->detached = A1 ? LD32(A1) & 1u : 0;
    t->start = A2;
    t->arg = A3;
    t->gone = 0;
    __atomic_store_n(&t->state, 1, __ATOMIC_RELEASE);
    ST32(A0, tid);
    if (!js_thread_spawn(tid, t->wasm_stack + WASM_STACK)) {
        rt_log("could not start thread %u (start image 0x%x)\n", tid, A2 - RT_BASE);
        RET32(11);
        return;
    }
    RET32(0);
}

WASM_EXPORT(rt_thread_gone) uint32_t rt_thread_gone(uint32_t tid) { return (uint32_t)(uintptr_t)&threads[tid].gone; }

WASM_EXPORT(rt_thread_main) void rt_thread_main(uint32_t tid) {
    Thread *t = &threads[tid];
    Cpu *c = t->cpu;
    uint32_t r = rt_guest_call(c, t->start, 1, t->arg);
    ThreadData *d = (ThreadData *)c->host;
    for (int round = 0; round < 4; round++) {
        int any = 0;
        for (uint32_t k = 1; k < MAX_KEYS; k++) {
            uint32_t v = d->values[k];
            if (v && key_used[k] && key_dtor[k]) {
                d->values[k] = 0;
                rt_guest_call(c, key_dtor[k], 1, v);
                any = 1;
            }
        }
        if (!any) break;
    }
    t->ret = r;
    __atomic_store_n(&t->state, 2, __ATOMIC_RELEASE);
    rt_wake(&t->state, 0xffffffffu);
}

H(pthread_detach) {
    if (A0 < MAX_THREADS) __atomic_store_n(&threads[A0].detached, 1, __ATOMIC_RELEASE);
    RET32(0);
}

H(pthread_join) {
    if (A0 >= MAX_THREADS || !threads[A0].state) { RET32(3); return; }
    Thread *t = &threads[A0];
    for (;;) {
        uint32_t s = __atomic_load_n(&t->state, __ATOMIC_ACQUIRE);
        if (s == 2) break;
        rt_wait(&t->state, s, -1);
    }
    if (A1) ST32(A1, t->ret);
    __atomic_store_n(&t->detached, 1, __ATOMIC_RELEASE);
    RET32(0);
}

static uint32_t sleep_word;

static void sleep_ns(int64_t ns) {
    if (ns <= 0) return;
    rt_wait(&sleep_word, 0, ns);
}

H(nanosleep) {
    sleep_ns((int64_t)LD32(A0) * 1000000000ll + (int64_t)LD32(A0 + 4));
    RET32(0);
}

H(usleep) {
    sleep_ns((int64_t)A0 * 1000ll);
    RET32(0);
}

H(sched_yield) { RET32(0); }

uint32_t rt_futex(Cpu *c, uint32_t addr, uint32_t op, uint32_t val, uint32_t ts) {
    op &= 0x7f;
    uint32_t *w = (uint32_t *)HP(addr);
    if (op == 0 || op == 9) {
        int64_t ns = -1;
        if (ts) ns = (int64_t)LD32(ts) * 1000000000ll + (int64_t)LD32(ts + 4);
        int r = rt_wait(w, val, ns);
        if (r == 1) { rt_set_errno(c, 11); return 0xffffffffu; }
        if (r == 2) { rt_set_errno(c, 110); return 0xffffffffu; }
        return 0;
    }
    if (op == 1 || op == 10) return rt_wake(w, val);
    rt_set_errno(c, 38);
    return 0xffffffffu;
}
