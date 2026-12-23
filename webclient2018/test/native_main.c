#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include "../runtime/cpu.h"
#include "../runtime/neon.h"

uint8_t *rt_membase;

typedef struct { uint32_t addr; GuestFn fn; } Entry;
extern const Entry test_fns[];
extern const uint32_t test_count;

static int trapped;

void rt_call(Cpu *c, uint32_t addr) { (void)c; (void)addr; trapped = 1; }
void rt_trap(Cpu *c, uint32_t addr, const char *what) { (void)c; (void)addr; (void)what; trapped = 2; }
void rt_svc(Cpu *c, uint32_t imm) { (void)c; (void)imm; trapped = 3; }
void rt_fence(void) {}
void rt_setjmp(Cpu *c, uint32_t ret) { (void)c; (void)ret; trapped = 4; }

void rt_ldrex(Cpu *c, uint32_t addr, uint32_t size) {
    uint64_t v = 0;
    memcpy(&v, HP(addr), size);
    c->ex_addr = addr;
    c->ex_size = size;
    c->ex_val = v;
    c->ex_live = 1;
}

uint32_t rt_strex(Cpu *c, uint32_t addr, uint64_t value, uint32_t size) {
    if (!c->ex_live || c->ex_addr != addr) return 1;
    memcpy(HP(addr), &value, size);
    c->ex_live = 0;
    return 0;
}

uint32_t fp_cmp32(float a, float b) { if (a != a || b != b) return 3; if (a == b) return 6; return a < b ? 8 : 2; }
uint32_t fp_cmp64(double a, double b) { if (a != a || b != b) return 3; if (a == b) return 6; return a < b ? 8 : 2; }
int32_t fp_s32(double x) { if (x != x) return 0; if (x >= 2147483647.0) return 2147483647; if (x <= -2147483648.0) return (int32_t)0x80000000u; return (int32_t)x; }
uint32_t fp_u32(double x) { if (x != x || x <= 0) return 0; if (x >= 4294967295.0) return 0xffffffffu; return (uint32_t)x; }
static double p2(int k) { double r = 1; while (k-- > 0) r *= 2; return r; }
float fp_fix_to_f32(uint32_t x, int s, int f) { return (float)((s ? (double)(int32_t)x : (double)x) / p2(f)); }
double fp_fix_to_f64(uint32_t x, int s, int f) { return (s ? (double)(int32_t)x : (double)x) / p2(f); }
uint32_t fp_f_to_fix(double x, int s, int f) { double v = x * p2(f); return s ? (uint32_t)fp_s32(v) : fp_u32(v); }

#ifdef RBX18_TRACE
void trace_hook(uint32_t a, uint32_t r0, uint32_t r1, uint32_t r2, uint32_t r3, uint32_t r4, uint32_t r5, uint32_t n, uint32_t z, uint32_t c, uint32_t v) {
    fprintf(stderr, "%07x r0=%08x r1=%08x r2=%08x r3=%08x r4=%08x r5=%08x nzcv=%u%u%u%u\n", a, r0, r1, r2, r3, r4, r5, n, z, c, v);
}
#endif

int main(int argc, char **argv) {
    rt_membase = mmap(0, 1ull << 32, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (rt_membase == MAP_FAILED) return 1;
    FILE *img = fopen(argv[1], "rb");
    fseek(img, 0, SEEK_END);
    long n = ftell(img);
    fseek(img, 0, SEEK_SET);
    if (fread(rt_membase + 0x01000000u, 1, (size_t)n, img) != (size_t)n) return 1;
    fclose(img);
    uint32_t hdr[4];
    while (fread(hdr, 4, 4, stdin) == 4) {
        uint32_t fn = hdr[0], region = hdr[1], rlen = hdr[2];
        Cpu c;
        memset(&c, 0, sizeof c);
        if (fread(c.r, 4, 16, stdin) != 16) return 1;
        if (fread(c.x.b, 1, 256, stdin) != 256) return 1;
        if (fread(rt_membase + region, 1, rlen, stdin) != rlen) return 1;
#ifdef RBX18_FLAGS
        c.n = hdr[3] >> 3 & 1;
        c.z = hdr[3] >> 2 & 1;
        c.c = hdr[3] >> 1 & 1;
        c.v = hdr[3] & 1;
#endif
        GuestFn f = 0;
        for (uint32_t i = 0; i < test_count; i++) if (test_fns[i].addr == fn) f = test_fns[i].fn;
        trapped = 0;
        if (f) f(&c); else trapped = 9;
        uint32_t st = (uint32_t)trapped;
#ifdef RBX18_FLAGS
        st |= (c.n & 1) << 11 | (c.z & 1) << 10 | (c.c & 1) << 9 | (c.v & 1) << 8 | c.fpscr >> 28 << 12;
#endif
        fwrite(&st, 4, 1, stdout);
        fwrite(c.r, 4, 16, stdout);
        fwrite(c.x.b, 1, 256, stdout);
        fwrite(rt_membase + region, 1, rlen, stdout);
        fflush(stdout);
    }
    return 0;
}

_Noreturn void rt_fatal(const char *fmt, ...) { fprintf(stderr, "fatal: %s\n", fmt); abort(); }
