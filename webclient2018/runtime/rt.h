#ifndef RBX18_RT_H
#define RBX18_RT_H
#include <stdarg.h>
#include "cpu.h"
#include "table.h"

#define RT_BASE 0x01000000u
#define RT_IMPORT_BASE 0x00001000u
#define RT_IMPORT_STRIDE 8u

#define A0 (c->r[0])
#define A1 (c->r[1])
#define A2 (c->r[2])
#define A3 (c->r[3])
#define RET32(x) (c->r[0] = (uint32_t)(x))
#define RET64(x) do { uint64_t _v = (uint64_t)(x); c->r[0] = (uint32_t)_v; c->r[1] = (uint32_t)(_v >> 32); } while (0)
#define STR(a) ((const char *)HP(a))
#define PTR(a) HP(a)

typedef struct { Cpu *c; uint32_t idx; uint32_t ap; int mode; } ArgCur;

static inline uint32_t argw(Cpu *c, uint32_t i) { return i < 4 ? c->r[i] : LD32(c->r[13] + 4 * (i - 4)); }
static inline uint64_t argd_at(Cpu *c, uint32_t i) { return (uint64_t)argw(c, i) | ((uint64_t)argw(c, i + 1) << 32); }
static inline double as_double(uint64_t v) { double d; __builtin_memcpy(&d, &v, 8); return d; }
static inline uint64_t from_double(double d) { uint64_t v; __builtin_memcpy(&v, &d, 8); return v; }
static inline float as_float(uint32_t v) { float f; __builtin_memcpy(&f, &v, 4); return f; }
static inline uint32_t from_float(float f) { uint32_t v; __builtin_memcpy(&v, &f, 4); return v; }

void cur_regs(ArgCur *a, Cpu *c, uint32_t first);
void cur_valist(ArgCur *a, Cpu *c, uint32_t ap);
uint32_t cur_w(ArgCur *a);
uint64_t cur_d(ArgCur *a);

typedef void (*FmtSink)(void *ctx, const char *s, uint32_t n);
uint32_t rt_format(FmtSink sink, void *ctx, const char *fmt, ArgCur *args);
uint32_t rt_vsnprintf(char *buf, uint32_t size, const char *fmt, ArgCur *args);
uint32_t rt_snprintf(char *buf, uint32_t size, const char *fmt, ...);
void rt_log(const char *fmt, ...);
_Noreturn void rt_fatal(const char *fmt, ...);
void rt_unimpl(Cpu *c, const char *name);

uint32_t rt_malloc(uint32_t n);
uint32_t rt_calloc(uint32_t n, uint32_t m);
uint32_t rt_realloc(uint32_t p, uint32_t n);
uint32_t rt_memalign(uint32_t align, uint32_t n);
void rt_free(uint32_t p);
uint32_t rt_usable(uint32_t p);
uint32_t rt_strdup(const char *s);
void rt_heap_init(uint32_t start);

uint32_t rt_strlen(const char *s);
int rt_strcmp(const char *a, const char *b);
int rt_strncmp(const char *a, const char *b, uint32_t n);
void *rt_memset(void *d, int v, uint32_t n);
void *rt_memcpy(void *d, const void *s, uint32_t n);
void *rt_memmove(void *d, const void *s, uint32_t n);
int rt_memcmp(const void *a, const void *b, uint32_t n);

uint32_t *rt_errno_slot(Cpu *c);
void rt_set_errno(Cpu *c, uint32_t e);

Cpu *rt_cpu_new(uint32_t stack_size);
void rt_invoke(Cpu *c, uint32_t addr, int nargs, const uint32_t *args);
uint32_t rt_guest_call(Cpu *c, uint32_t addr, int nargs, ...);
uint32_t rt_guest_calla(Cpu *c, uint32_t addr, int nargs, const uint32_t *args);
void rt_jni_init(void);
int rt_wait(uint32_t *addr, uint32_t expected, int64_t timeout_ns);
uint32_t rt_wake(uint32_t *addr, uint32_t count);
uint32_t rt_futex(Cpu *c, uint32_t addr, uint32_t op, uint32_t val, uint32_t ts);

#define RT_HOSTFN_BASE 0x00f00000u
#define RT_HOSTFN_STRIDE 8u
#define RT_HOSTFN_MAX 4096u
extern uint32_t rt_hostfn_arg;
uint32_t rt_hostfn(GuestFn fn, uint32_t arg);

extern uint32_t rt_data_end;

#if defined(__wasm__)
#define WASM_IMPORT(name) __attribute__((import_module("env"), import_name(#name)))
#define WASM_EXPORT(name) __attribute__((export_name(#name)))
#else
#define WASM_IMPORT(name)
#define WASM_EXPORT(name)
#endif

WASM_IMPORT(js_write) void js_write(int fd, const char *p, uint32_t n);
WASM_IMPORT(js_abort) _Noreturn void js_abort(void);
WASM_IMPORT(js_now_ms) double js_now_ms(void);
WASM_IMPORT(js_wall_ms) double js_wall_ms(void);
WASM_IMPORT(js_math1) double js_math1(int op, double a);
WASM_IMPORT(js_math2) double js_math2(int op, double a, double b);
WASM_IMPORT(js_trace) void js_trace(int kind, uint32_t a, uint32_t b);

enum { M_SIN, M_COS, M_TAN, M_ASIN, M_ACOS, M_ATAN, M_EXP, M_LOG, M_LOG10, M_SINH, M_COSH, M_TANH, M_EXP2, M_LOG2, M_CBRT };
enum { M_POW, M_ATAN2, M_FMOD };

#endif
