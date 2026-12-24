#ifndef RBX18_CPU_H
#define RBX18_CPU_H
#include <stdint.h>
#include <stddef.h>

typedef struct Cpu Cpu;
struct Cpu {
    uint32_t r[16];
    uint32_t n, z, c, v, q;
    uint32_t fpscr;
    uint32_t ex_addr, ex_size, ex_live;
    uint64_t ex_val;
    uint32_t tls;
    uint32_t tid;
    uint32_t unw, unw_pc, unw_sp;
    union {
        uint32_t s[64];
        uint64_t d[32];
        float f[64];
        double df[32];
        uint8_t b[256];
        uint16_t h[128];
        int8_t sb[256];
        int16_t sh[128];
        int32_t si[64];
        int64_t sd[32];
    } x;
    void *host;
    uint32_t hostarg;
};

typedef void (*GuestFn)(Cpu *);

#if defined(__wasm__)
#define HP(a) ((void *)(uintptr_t)(uint32_t)(a))
#else
extern uint8_t *rt_membase;
#define HP(a) ((void *)(rt_membase + (uint32_t)(a)))
#endif

static inline uint32_t LD32(uint32_t a) { uint32_t x; __builtin_memcpy(&x, HP(a), 4); return x; }
static inline uint32_t LD16(uint32_t a) { uint16_t x; __builtin_memcpy(&x, HP(a), 2); return x; }
static inline uint32_t LD8(uint32_t a) { return *(uint8_t *)HP(a); }
static inline uint32_t LDS16(uint32_t a) { int16_t x; __builtin_memcpy(&x, HP(a), 2); return (uint32_t)(int32_t)x; }
static inline uint32_t LDS8(uint32_t a) { return (uint32_t)(int32_t)*(int8_t *)HP(a); }
static inline uint64_t LD64(uint32_t a) { uint64_t x; __builtin_memcpy(&x, HP(a), 8); return x; }
static inline void ST32(uint32_t a, uint32_t v) { __builtin_memcpy(HP(a), &v, 4); }
static inline void ST16(uint32_t a, uint32_t v) { uint16_t x = (uint16_t)v; __builtin_memcpy(HP(a), &x, 2); }
static inline void ST8(uint32_t a, uint32_t v) { *(uint8_t *)HP(a) = (uint8_t)v; }
static inline void ST64(uint32_t a, uint64_t v) { __builtin_memcpy(HP(a), &v, 8); }

static inline uint32_t LSLi(uint32_t x, uint32_t s) { return s >= 32 ? 0 : x << s; }
static inline uint32_t LSRi(uint32_t x, uint32_t s) { return s >= 32 ? 0 : x >> s; }
static inline uint32_t ASRi(uint32_t x, uint32_t s) { return (uint32_t)((int32_t)x >> (s >= 32 ? 31 : s)); }
static inline uint32_t RORi(uint32_t x, uint32_t s) { s &= 31; return s ? (x >> s) | (x << (32 - s)) : x; }
static inline uint32_t RRXi(uint32_t x, uint32_t c) { return (x >> 1) | (c << 31); }
static inline uint32_t LSLc(uint32_t x, uint32_t s, uint32_t c) { return s == 0 ? c : s <= 32 ? (x >> (32 - s)) & 1 : 0; }
static inline uint32_t LSRc(uint32_t x, uint32_t s, uint32_t c) { return s == 0 ? c : s <= 32 ? (x >> (s - 1)) & 1 : 0; }
static inline uint32_t ASRc(uint32_t x, uint32_t s, uint32_t c) { return s == 0 ? c : s < 32 ? (x >> (s - 1)) & 1 : x >> 31; }
static inline uint32_t RORc(uint32_t x, uint32_t s, uint32_t c) { return s == 0 ? c : RORi(x, s) >> 31; }
static inline uint32_t RRXc(uint32_t x, uint32_t c) { (void)c; return x & 1; }

#define DECL uint32_t r0, r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11, r12, sp, lr, n, z, cf, v; uint32_t t0, t1, t2, t3; uint64_t u0; (void)t0; (void)t1; (void)t2; (void)t3; (void)u0
#define SI r0 = c->r[0]; r1 = c->r[1]; r2 = c->r[2]; r3 = c->r[3]; r4 = c->r[4]; r5 = c->r[5]; r6 = c->r[6]; r7 = c->r[7]; r8 = c->r[8]; r9 = c->r[9]; r10 = c->r[10]; r11 = c->r[11]; r12 = c->r[12]; sp = c->r[13]; lr = c->r[14]; n = c->n; z = c->z; cf = c->c; v = c->v
#define SO c->r[0] = r0; c->r[1] = r1; c->r[2] = r2; c->r[3] = r3; c->r[4] = r4; c->r[5] = r5; c->r[6] = r6; c->r[7] = r7; c->r[8] = r8; c->r[9] = r9; c->r[10] = r10; c->r[11] = r11; c->r[12] = r12; c->r[13] = sp; c->r[14] = lr; c->n = n; c->z = z; c->c = cf; c->v = v

#define NZ(r) (n = (r) >> 31, z = (r) == 0)
#define ADCF(d, a, b, ci) do { uint32_t _a = (a), _b = (b); uint64_t _t = (uint64_t)_a + _b + (ci); uint32_t _r = (uint32_t)_t; n = _r >> 31; z = _r == 0; cf = (uint32_t)(_t >> 32); v = ((_a ^ _r) & (_b ^ _r)) >> 31; d = _r; } while (0)
#define ADDF(d, a, b) ADCF(d, a, b, 0)
#define SUBF(d, a, b) ADCF(d, a, ~(uint32_t)(b), 1)
#define SBCF(d, a, b) ADCF(d, a, ~(uint32_t)(b), cf)

#ifdef RBX18_TRACE
void trace_hook(uint32_t a, uint32_t r0, uint32_t r1, uint32_t r2, uint32_t r3, uint32_t r4, uint32_t r5, uint32_t n, uint32_t z, uint32_t c, uint32_t v);
#define TRC(a) trace_hook(a, r0, r1, r2, r3, r4, r5, n, z, cf, v)
#endif

#define UNWCHK if (__builtin_expect(c->unw != 0, 0)) goto unwind
#define OVERRUN if (__builtin_expect(c->r[13] > sp, 0)) return
#define CALL(f) do { SO; f(c); UNWCHK; OVERRUN; SI; } while (0)
#define TAIL(f) do { SO; f(c); return; } while (0)
#define ICALL(a) do { SO; rt_call(c, (a)); UNWCHK; OVERRUN; SI; } while (0)
#define JMP(a) do { SO; c->unw_pc = (a); c->unw_sp = sp; c->unw = 1; return; } while (0)
#define ITAIL(a) do { SO; rt_call(c, (a)); return; } while (0)
#define RET do { SO; return; } while (0)
#define TRAP(a, s) do { SO; rt_trap(c, (a), (s)); return; } while (0)

void rt_call(Cpu *c, uint32_t addr);
void rt_trap(Cpu *c, uint32_t addr, const char *what);
void rt_svc(Cpu *c, uint32_t imm);
uint32_t rt_strex(Cpu *c, uint32_t addr, uint64_t value, uint32_t size);
void rt_ldrex(Cpu *c, uint32_t addr, uint32_t size);
void rt_fence(void);

uint32_t fp_cmp32(float a, float b);
uint32_t fp_cmp64(double a, double b);
int32_t fp_s32(double x);
uint32_t fp_u32(double x);
float fp_fix_to_f32(uint32_t x, int sign, int fbits);
double fp_fix_to_f64(uint32_t x, int sign, int fbits);
uint32_t fp_f_to_fix(double x, int sign, int fbits);

#endif
