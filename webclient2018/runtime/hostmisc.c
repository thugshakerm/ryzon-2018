#include "rt.h"

#define H(name) void H_##name(Cpu *c)

static double D0(Cpu *c) { return as_double(argd_at(c, 0)); }
static double D1(Cpu *c) { return as_double(argd_at(c, 2)); }
static float F0(Cpu *c) { return as_float(c->r[0]); }
static float F1(Cpu *c) { return as_float(c->r[1]); }
#define RD(x) RET64(from_double(x))
#define RF(x) RET32(from_float(x))

H(sqrt) { RD(__builtin_sqrt(D0(c))); }
H(sqrtf) { RF(__builtin_sqrtf(F0(c))); }
H(floor) { RD(__builtin_floor(D0(c))); }
H(floorf) { RF(__builtin_floorf(F0(c))); }
H(ceil) { RD(__builtin_ceil(D0(c))); }
H(ceilf) { RF(__builtin_ceilf(F0(c))); }
H(truncf) { RF(__builtin_truncf(F0(c))); }
H(rintf) { RF(__builtin_rintf(F0(c))); }
H(fmaxf) { RF(__builtin_fmaxf(F0(c), F1(c))); }
H(fminf) { RF(__builtin_fminf(F0(c), F1(c))); }

H(roundf) {
    float x = F0(c);
    RF(x < 0 ? -__builtin_floorf(-x + 0.5f) : __builtin_floorf(x + 0.5f));
}

H(llround) {
    double x = D0(c);
    double r = x < 0 ? -__builtin_floor(-x + 0.5) : __builtin_floor(x + 0.5);
    RET64((uint64_t)(int64_t)r);
}

#define M1(name, op) H(name) { RD(js_math1(op, D0(c))); } H(name##f) { RF((float)js_math1(op, F0(c))); }
M1(sin, M_SIN)
M1(cos, M_COS)
M1(tan, M_TAN)
M1(asin, M_ASIN)
M1(acos, M_ACOS)
M1(atan, M_ATAN)
M1(exp, M_EXP)
M1(log, M_LOG)
M1(sinh, M_SINH)
M1(cosh, M_COSH)
M1(tanh, M_TANH)
M1(exp2, M_EXP2)

H(log10) { RD(js_math1(M_LOG10, D0(c))); }
H(pow) { RD(js_math2(M_POW, D0(c), D1(c))); }
H(powf) { RF((float)js_math2(M_POW, F0(c), F1(c))); }
H(atan2) { RD(js_math2(M_ATAN2, D0(c), D1(c))); }
H(atan2f) { RF((float)js_math2(M_ATAN2, F0(c), F1(c))); }
H(fmod) { RD(js_math2(M_FMOD, D0(c), D1(c))); }
H(fmodf) { RF((float)js_math2(M_FMOD, F0(c), F1(c))); }

static double ldexp_(double x, int e) {
    while (e > 1000) { x *= 0x1p1000; e -= 1000; }
    while (e < -1000) { x *= 0x1p-1000; e += 1000; }
    uint64_t bits = (uint64_t)(e + 1023) << 52;
    double m;
    __builtin_memcpy(&m, &bits, 8);
    if (e < -1022) return x * 0x1p-1022 * ldexp_(1.0, e + 1022);
    return x * m;
}

static double frexp_(double x, int *e) {
    *e = 0;
    if (x == 0 || x != x || x == __builtin_inf() || x == -__builtin_inf()) return x;
    uint64_t b = from_double(x);
    int ex = (int)((b >> 52) & 0x7ff);
    if (ex == 0) {
        x *= 0x1p64;
        b = from_double(x);
        ex = (int)((b >> 52) & 0x7ff) - 64;
    }
    *e = ex - 1022;
    b = (b & ~(0x7ffull << 52)) | (1022ull << 52);
    return as_double(b);
}

H(ldexp) { RD(ldexp_(D0(c), (int32_t)c->r[2])); }
H(ldexpf) { RF((float)ldexp_(F0(c), (int32_t)c->r[1])); }

H(frexp) {
    int e;
    double m = frexp_(D0(c), &e);
    ST32(c->r[2], (uint32_t)e);
    RD(m);
}

H(frexpf) {
    int e;
    double m = frexp_(F0(c), &e);
    ST32(c->r[1], (uint32_t)e);
    RF((float)m);
}

H(modf) {
    double x = D0(c);
    double i = __builtin_trunc(x);
    ST64(c->r[2], from_double(i));
    RD(x - i);
}

H(modff) {
    float x = F0(c);
    float i = __builtin_truncf(x);
    ST32(c->r[1], from_float(i));
    RF(x - i);
}

H(nextafterf) {
    float x = F0(c), y = F1(c);
    if (x != x || y != y) { RF(x + y); return; }
    if (x == y) { RF(y); return; }
    uint32_t b = from_float(x);
    if (x == 0) b = (from_float(y) & 0x80000000u) | 1;
    else if ((x < y) == (x > 0)) b++;
    else b--;
    RET32(b);
}

H(dlopen) { RET32(A0 ? 0x10 : 0x11); }
H(dlclose) { RET32(0); }
H(dlerror) { RET32(0); }

H(dlsym) {
    const char *name = STR(A1);
    for (uint32_t i = 0; i < rt_import_count; i++) {
        if (!rt_strcmp(rt_import_table[i].name, name)) {
            RET32(RT_IMPORT_BASE + i * RT_IMPORT_STRIDE);
            return;
        }
    }
    rt_log("dlsym(%s) not found\n", name);
    RET32(0);
}

H(bsd_signal) { RET32(0); }
H(sigaction) { if (A2) rt_memset(PTR(A2), 0, 16); RET32(0); }
H(sigprocmask) { if (A2) rt_memset(PTR(A2), 0, 4); RET32(0); }

H(syscall) {
    uint32_t nr = A0;
    if (nr == 240) {
        RET32(rt_futex(c, A1, A2, A3, argw(c, 4)));
        return;
    }
    if (nr == 224) { RET32(c->tid); return; }
    rt_log("syscall %u\n", nr);
    rt_set_errno(c, 38);
    RET32(0xffffffffu);
}
