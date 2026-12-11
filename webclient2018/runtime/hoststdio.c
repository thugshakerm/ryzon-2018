#include "rt.h"

#define H(name) void H_##name(Cpu *c)
int rt_file_fd(uint32_t f);
void rt_fd_write(Cpu *c, int fd, const char *s, uint32_t n);

static int fd_of(uint32_t f) { return rt_file_fd(f); }

typedef struct { Cpu *c; int fd; } FdCtx;

static void sink_fd(void *ctx, const char *s, uint32_t n) { rt_fd_write(((FdCtx *)ctx)->c, ((FdCtx *)ctx)->fd, s, n); }

static uint32_t vprint(Cpu *c, int fd, uint32_t fmt, ArgCur *a) {
    FdCtx ctx = { c, fd };
    if (fd < 0) return 0;
    return rt_format(sink_fd, &ctx, STR(fmt), a);
}

H(printf) { ArgCur a; cur_regs(&a, c, 1); RET32(vprint(c, 1, A0, &a)); }
H(fprintf) { ArgCur a; cur_regs(&a, c, 2); RET32(vprint(c, fd_of(A0), A1, &a)); }
H(vfprintf) { ArgCur a; cur_valist(&a, c, A2); RET32(vprint(c, fd_of(A0), A1, &a)); }

H(snprintf) {
    ArgCur a;
    cur_regs(&a, c, 3);
    RET32(rt_vsnprintf((char *)PTR(A0), A1, STR(A2), &a));
}

H(sprintf) {
    ArgCur a;
    cur_regs(&a, c, 2);
    RET32(rt_vsnprintf((char *)PTR(A0), 0x7fffffffu, STR(A1), &a));
}

H(vsnprintf) {
    ArgCur a;
    cur_valist(&a, c, A3);
    RET32(rt_vsnprintf((char *)PTR(A0), A1, STR(A2), &a));
}

H(vsprintf) {
    ArgCur a;
    cur_valist(&a, c, A2);
    RET32(rt_vsnprintf((char *)PTR(A0), 0x7fffffffu, STR(A1), &a));
}

H(puts) {
    js_write(1, STR(A0), rt_strlen(STR(A0)));
    js_write(1, "\n", 1);
    RET32(1);
}

H(putchar) { char ch = (char)A0; js_write(1, &ch, 1); RET32(A0 & 0xff); }
