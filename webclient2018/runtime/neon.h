#ifndef RBX18_NEON_H
#define RBX18_NEON_H
#include "cpu.h"

enum {
    NV_ADD, NV_SUB, NV_MUL, NV_MLA, NV_MLS, NV_AND, NV_ORR, NV_EOR, NV_BIC, NV_ORN, NV_BSL, NV_BIT, NV_BIF,
    NV_MAX, NV_MIN, NV_CEQ, NV_CGT, NV_CGE, NV_CLT, NV_CLE, NV_RHADD, NV_HADD, NV_HSUB, NV_QADD, NV_QSUB,
    NV_PADD, NV_PMAX, NV_PMIN, NV_ABD, NV_TST, NV_RECPS, NV_RSQRTS, NV_FMA, NV_FMS, NV_MULL, NV_MLAL, NV_MLSL,
    NV_ADDL, NV_SUBL, NV_ADDW, NV_SUBW, NV_ABA, NV_ABDL, NV_ABAL, NV_SHLR, NV_QSHLR, NV_RSHLR, NV_QRSHLR,
    NV_ABS, NV_NEG, NV_MVN, NV_MOVL, NV_MOVN, NV_REV16, NV_REV32, NV_REV64, NV_RECPE, NV_RSQRTE, NV_CNT, NV_CLZ,
    NV_ZIP, NV_UZP, NV_TRN, NV_SWP, NV_QMOVN, NV_QMOVUN, NV_PADDL, NV_PADAL, NV_QABS, NV_QNEG,
    NV_SHR, NV_SHL, NV_SRA, NV_RSHR, NV_RSRA, NV_SHRN, NV_RSHRN, NV_SHLL, NV_QSHRN, NV_QSHRUN, NV_QRSHRN,
    NV_QRSHRUN, NV_SLI, NV_SRI, NV_QSHL, NV_QSHLU
};

void nv3_slow(Cpu *c, int op, char et, int es, int d, int n, int m, int bytes, int scalar, int nbytes);
void nv2_slow(Cpu *c, int op, char et, int es, int d, int m, int dbytes, int mbytes);
void nvs_slow(Cpu *c, int op, char et, int es, int d, int m, int imm, int dbytes, int mbytes);
void nv_dup_r_slow(Cpu *c, int d, int bytes, int es, uint32_t v);
void nv_dup_r64_slow(Cpu *c, int d, int bytes, uint64_t v);
void nv_imm_slow(Cpu *c, int d, int bytes, int es, uint32_t v, int kind);
void nv_dup_slow(Cpu *c, int d, int bytes, int es, int src);
void nv_ext_slow(Cpu *c, int d, int n, int m, int bytes, int shift);
void nv_tbl(Cpu *c, int d, int tbl, int len, int m, int extend);
void nv_cvt_slow(Cpu *c, const char *kind, int d, int m, int bytes, int fbits);
void nv_ldst_slow(Cpu *c, uint32_t addr, int k, int es, const uint16_t *regs, int nregs, int mode, int lane, int store);
void nv_cmpz_slow(Cpu *c, int op, char et, int es, int d, int m, int bytes);

#define NVI static inline __attribute__((always_inline, unused))

typedef uint8_t nv_u8 __attribute__((vector_size(16)));
typedef int8_t nv_i8 __attribute__((vector_size(16)));
typedef uint16_t nv_u16 __attribute__((vector_size(16)));
typedef int16_t nv_i16 __attribute__((vector_size(16)));
typedef uint32_t nv_u32 __attribute__((vector_size(16)));
typedef int32_t nv_i32 __attribute__((vector_size(16)));
typedef uint64_t nv_u64 __attribute__((vector_size(16)));
typedef int64_t nv_i64 __attribute__((vector_size(16)));
typedef float nv_f32 __attribute__((vector_size(16)));
typedef uint8_t nv_u8h __attribute__((vector_size(8)));
typedef int8_t nv_i8h __attribute__((vector_size(8)));
typedef uint16_t nv_u16h __attribute__((vector_size(8)));
typedef int16_t nv_i16h __attribute__((vector_size(8)));
typedef uint32_t nv_u32h __attribute__((vector_size(8)));
typedef int32_t nv_i32h __attribute__((vector_size(8)));

NVI nv_u32 nv_get(const Cpu *c, int off, int bytes) {
    nv_u32 v = {0, 0, 0, 0};
    if (bytes == 16) __builtin_memcpy(&v, c->x.b + off, 16);
    else __builtin_memcpy(&v, c->x.b + off, 8);
    return v;
}

NVI void nv_set(Cpu *c, int off, int bytes, nv_u32 v) {
    if (bytes == 16) __builtin_memcpy(c->x.b + off, &v, 16);
    else __builtin_memcpy(c->x.b + off, &v, 8);
}

NVI nv_u32 nv_pick(nv_u32 mask, nv_u32 a, nv_u32 b) { return (a & mask) | (b & ~mask); }

#define NV_ARITH(T, expr) do { T x = (T)a, y = (T)b, z = (T)w; (void)x; (void)y; (void)z; r = (nv_u32)(expr); } while (0)
#define NV_BY_SIZE(expr) do { \
    if (es == 1) NV_ARITH(nv_u8, expr); \
    else if (es == 2) NV_ARITH(nv_u16, expr); \
    else if (es == 4) NV_ARITH(nv_u32, expr); \
    else NV_ARITH(nv_u64, expr); } while (0)
#define NV_BY_SIGN(expr) do { \
    if (es == 1) { if (et == 's') NV_ARITH(nv_i8, expr); else NV_ARITH(nv_u8, expr); } \
    else if (es == 2) { if (et == 's') NV_ARITH(nv_i16, expr); else NV_ARITH(nv_u16, expr); } \
    else { if (et == 's') NV_ARITH(nv_i32, expr); else NV_ARITH(nv_u32, expr); } } while (0)

NVI int nv3_fast(int op, char et, int es, int bytes, int scalar, int nbytes) {
    if (bytes != 8 && bytes != 16) return 0;
    if (nbytes && nbytes != bytes) return 0;
    if (scalar && es != 4) return 0;
    if (et == 'p') return 0;
    switch (op) {
    case NV_AND: case NV_ORR: case NV_EOR: case NV_BIC: case NV_ORN: case NV_BSL: case NV_BIT: case NV_BIF: return 1;
    case NV_ADD: case NV_SUB: return et != 'f' || es == 4;
    case NV_MUL: case NV_MLA: case NV_MLS: return et == 'f' ? es == 4 : es <= 4;
    case NV_MAX: case NV_MIN: case NV_CEQ: case NV_CGT: case NV_CGE: case NV_CLT: case NV_CLE: return et == 'f' ? es == 4 : es <= 4;
    case NV_TST: return et != 'f' && es <= 4;
    case NV_RECPS: case NV_RSQRTS: return et == 'f' && es == 4;
    default: return 0;
    }
}

NVI void nv3(Cpu *c, int op, char et, int es, int d, int n, int m, int bytes, int scalar, int nbytes) {
    if (!nv3_fast(op, et, es, bytes, scalar, nbytes)) {
        nv3_slow(c, op, et, es, d, n, m, bytes, scalar, nbytes);
        return;
    }
    nv_u32 a = nv_get(c, n, bytes), b, w = {0, 0, 0, 0}, r = {0, 0, 0, 0};
    if (scalar) {
        uint32_t e;
        __builtin_memcpy(&e, c->x.b + m, 4);
        b = (nv_u32){e, e, e, e};
    } else {
        b = nv_get(c, m, bytes);
    }
    if (op == NV_BSL || op == NV_BIT || op == NV_BIF || op == NV_MLA || op == NV_MLS) w = nv_get(c, d, bytes);
    if (op == NV_AND) r = a & b;
    else if (op == NV_ORR) r = a | b;
    else if (op == NV_EOR) r = a ^ b;
    else if (op == NV_BIC) r = a & ~b;
    else if (op == NV_ORN) r = a | ~b;
    else if (op == NV_BSL) r = nv_pick(w, a, b);
    else if (op == NV_BIT) r = nv_pick(b, a, w);
    else if (op == NV_BIF) r = nv_pick(b, w, a);
    else if (et == 'f') {
        nv_f32 x = (nv_f32)a, y = (nv_f32)b, z = (nv_f32)w;
        if (op == NV_ADD) r = (nv_u32)(x + y);
        else if (op == NV_SUB) r = (nv_u32)(x - y);
        else if (op == NV_MUL) r = (nv_u32)(x * y);
        else if (op == NV_MLA) r = (nv_u32)(z + x * y);
        else if (op == NV_MLS) r = (nv_u32)(z - x * y);
        else if (op == NV_MAX) r = nv_pick((nv_u32)(x > y), a, b);
        else if (op == NV_MIN) r = nv_pick((nv_u32)(x < y), a, b);
        else if (op == NV_CEQ) r = (nv_u32)(x == y);
        else if (op == NV_CGT) r = (nv_u32)(x > y);
        else if (op == NV_CGE) r = (nv_u32)(x >= y);
        else if (op == NV_CLT) r = (nv_u32)(x < y);
        else if (op == NV_CLE) r = (nv_u32)(x <= y);
        else if (op == NV_RECPS) r = (nv_u32)((nv_f32){2, 2, 2, 2} - x * y);
        else r = (nv_u32)(((nv_f32){3, 3, 3, 3} - x * y) * (nv_f32){0.5f, 0.5f, 0.5f, 0.5f});
    }
    else if (op == NV_ADD) NV_BY_SIZE(x + y);
    else if (op == NV_SUB) NV_BY_SIZE(x - y);
    else if (op == NV_MUL) NV_BY_SIZE(x * y);
    else if (op == NV_MLA) NV_BY_SIZE(z + x * y);
    else if (op == NV_MLS) NV_BY_SIZE(z - x * y);
    else if (op == NV_CEQ) NV_BY_SIZE(x == y);
    else if (op == NV_TST) { NV_BY_SIZE((x & y) == 0); r = ~r; }
    else if (op == NV_CGT) NV_BY_SIGN(x > y);
    else if (op == NV_CGE) NV_BY_SIGN(x >= y);
    else if (op == NV_CLT) NV_BY_SIGN(x < y);
    else if (op == NV_CLE) NV_BY_SIGN(x <= y);
    else {
        if (op == NV_MAX) NV_BY_SIGN(x > y);
        else NV_BY_SIGN(x < y);
        r = nv_pick(r, a, b);
    }
    nv_set(c, d, bytes, r);
}

#define NV_PAIR(H, x, y) H x, y; __builtin_memcpy(&x, c->x.b + d, sizeof x); __builtin_memcpy(&y, c->x.b + m, sizeof y)
#define NV_PUT2(p, q) do { __auto_type _p = (p); __auto_type _q = (q); __builtin_memcpy(c->x.b + d, &_p, sizeof _p); __builtin_memcpy(c->x.b + m, &_q, sizeof _q); } while (0)
#define NV_WIDEN(H, W) do { H x; __builtin_memcpy(&x, c->x.b + m, 8); W y = __builtin_convertvector(x, W); __builtin_memcpy(c->x.b + d, &y, 16); return; } while (0)
#define NV_NARROW(W, H) do { W x; __builtin_memcpy(&x, c->x.b + m, 16); H y = __builtin_convertvector(x, H); __builtin_memcpy(c->x.b + d, &y, 8); return; } while (0)

NVI void nv2(Cpu *c, int op, char et, int es, int d, int m, int dbytes, int mbytes) {
    if (op == NV_MOVL && dbytes == 16 && mbytes == 8) {
        if (es == 1) { if (et == 's') NV_WIDEN(nv_i8h, nv_i16); else NV_WIDEN(nv_u8h, nv_u16); }
        if (es == 2) { if (et == 's') NV_WIDEN(nv_i16h, nv_i32); else NV_WIDEN(nv_u16h, nv_u32); }
        if (es == 4) { if (et == 's') NV_WIDEN(nv_i32h, nv_i64); else NV_WIDEN(nv_u32h, nv_u64); }
    }
    if (op == NV_MOVN && dbytes == 8 && mbytes == 16) {
        if (es == 2) NV_NARROW(nv_u16, nv_u8h);
        if (es == 4) NV_NARROW(nv_u32, nv_u16h);
        if (es == 8) NV_NARROW(nv_u64, nv_u32h);
    }
    if (dbytes == mbytes && d != m) {
        if (op == NV_UZP && es == 1 && dbytes == 16) {
            NV_PAIR(nv_u8, x, y);
            NV_PUT2(__builtin_shufflevector(x, y, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30),
                    __builtin_shufflevector(x, y, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31));
            return;
        }
        if (op == NV_UZP && es == 1 && dbytes == 8) {
            NV_PAIR(nv_u8h, x, y);
            NV_PUT2(__builtin_shufflevector(x, y, 0, 2, 4, 6, 8, 10, 12, 14), __builtin_shufflevector(x, y, 1, 3, 5, 7, 9, 11, 13, 15));
            return;
        }
        if ((op == NV_ZIP || op == NV_TRN) && es == 4 && dbytes == 16) {
            NV_PAIR(nv_u32, x, y);
            if (op == NV_ZIP) NV_PUT2(__builtin_shufflevector(x, y, 0, 4, 1, 5), __builtin_shufflevector(x, y, 2, 6, 3, 7));
            else NV_PUT2(__builtin_shufflevector(x, y, 0, 4, 2, 6), __builtin_shufflevector(x, y, 1, 5, 3, 7));
            return;
        }
        if ((op == NV_ZIP || op == NV_TRN || op == NV_UZP) && es == 4 && dbytes == 8) {
            NV_PAIR(nv_u32h, x, y);
            NV_PUT2(__builtin_shufflevector(x, y, 0, 2), __builtin_shufflevector(x, y, 1, 3));
            return;
        }
    }
    if (dbytes == mbytes && (dbytes == 8 || dbytes == 16)) {
        nv_u32 a = nv_get(c, m, mbytes);
        if (op == NV_MVN) { nv_set(c, d, dbytes, ~a); return; }
        if (es == 4 && et == 'f' && op == NV_ABS) { nv_set(c, d, dbytes, a & (nv_u32){0x7fffffffu, 0x7fffffffu, 0x7fffffffu, 0x7fffffffu}); return; }
        if (es == 4 && et == 'f' && op == NV_NEG) { nv_set(c, d, dbytes, a ^ (nv_u32){0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u}); return; }
        if (es == 4 && et == 's' && op == NV_NEG) { nv_set(c, d, dbytes, (nv_u32){0, 0, 0, 0} - a); return; }
        if (es == 4 && et == 's' && op == NV_ABS) { nv_u32 s = (nv_u32)((nv_i32)a >> 31); nv_set(c, d, dbytes, (a ^ s) - s); return; }
    }
    nv2_slow(c, op, et, es, d, m, dbytes, mbytes);
}

NVI void nvs(Cpu *c, int op, char et, int es, int d, int m, int imm, int dbytes, int mbytes) {
    if ((op == NV_SHR || op == NV_SRA || op == NV_SHL) && dbytes == mbytes && (dbytes == 8 || dbytes == 16) && imm > 0 && imm < es * 8) {
        nv_u32 a = nv_get(c, m, mbytes), r;
        int sg = et == 's' && op != NV_SHL;
        if (op == NV_SHL) r = es == 1 ? (nv_u32)((nv_u8)a << (uint8_t)imm) : es == 2 ? (nv_u32)((nv_u16)a << (uint16_t)imm) : es == 4 ? a << (uint32_t)imm : (nv_u32)((nv_u64)a << (uint64_t)imm);
        else if (es == 1) r = sg ? (nv_u32)((nv_i8)a >> (int8_t)imm) : (nv_u32)((nv_u8)a >> (uint8_t)imm);
        else if (es == 2) r = sg ? (nv_u32)((nv_i16)a >> (int16_t)imm) : (nv_u32)((nv_u16)a >> (uint16_t)imm);
        else if (es == 4) r = sg ? (nv_u32)((nv_i32)a >> (int32_t)imm) : a >> (uint32_t)imm;
        else r = sg ? (nv_u32)((nv_i64)a >> (int64_t)imm) : (nv_u32)((nv_u64)a >> (uint64_t)imm);
        if (op == NV_SRA) {
            nv_u32 w = nv_get(c, d, dbytes);
            r = es == 1 ? (nv_u32)((nv_u8)w + (nv_u8)r) : es == 2 ? (nv_u32)((nv_u16)w + (nv_u16)r) : es == 4 ? w + r : (nv_u32)((nv_u64)w + (nv_u64)r);
        }
        nv_set(c, d, dbytes, r);
        return;
    }
    nvs_slow(c, op, et, es, d, m, imm, dbytes, mbytes);
}

NVI void nv_dup_r(Cpu *c, int d, int bytes, int es, uint32_t v) {
    if ((bytes != 8 && bytes != 16) || es > 4) {
        nv_dup_r_slow(c, d, bytes, es, v);
        return;
    }
    uint32_t e = es == 1 ? (v & 0xffu) * 0x01010101u : es == 2 ? (v & 0xffffu) * 0x00010001u : v;
    nv_set(c, d, bytes, (nv_u32){e, e, e, e});
}

NVI void nv_dup_r64(Cpu *c, int d, int bytes, uint64_t v) {
    if (bytes == 8 || bytes == 16) nv_set(c, d, bytes, (nv_u32)(nv_u64){v, v});
    else nv_dup_r64_slow(c, d, bytes, v);
}

NVI void nv_dup(Cpu *c, int d, int bytes, int es, int src) {
    if (es != 4) {
        nv_dup_slow(c, d, bytes, es, src);
        return;
    }
    uint32_t e;
    __builtin_memcpy(&e, c->x.b + src, 4);
    nv_dup_r(c, d, bytes, 4, e);
}

NVI void nv_ext(Cpu *c, int d, int n, int m, int bytes, int shift) {
    if (bytes == 16 && shift == 8) {
        uint64_t lo, hi;
        __builtin_memcpy(&lo, c->x.b + n + 8, 8);
        __builtin_memcpy(&hi, c->x.b + m, 8);
        nv_set(c, d, 16, (nv_u32)(nv_u64){lo, hi});
        return;
    }
    nv_ext_slow(c, d, n, m, bytes, shift);
}

NVI void nv_imm(Cpu *c, int d, int bytes, int es, uint32_t v, int kind) {
    if (es == 4 && (bytes == 8 || bytes == 16)) {
        nv_u32 a = nv_get(c, d, bytes), k = {v, v, v, v};
        nv_set(c, d, bytes, kind == 0 ? a | k : kind == 1 ? a & ~k : ~k);
        return;
    }
    nv_imm_slow(c, d, bytes, es, v, kind);
}

NVI void nv_cvt(Cpu *c, const char *kind, int d, int m, int bytes, int fbits) {
    if (fbits == 0 && kind[0] == 'f' && (bytes == 8 || bytes == 16)) {
        nv_u32 a = nv_get(c, m, bytes);
        nv_set(c, d, bytes, kind[3] == 's' ? (nv_u32)__builtin_convertvector((nv_i32)a, nv_f32) : (nv_u32)__builtin_convertvector(a, nv_f32));
        return;
    }
    nv_cvt_slow(c, kind, d, m, bytes, fbits);
}

NVI void nv_cmpz(Cpu *c, int op, char et, int es, int d, int m, int bytes) {
    if (es == 4 && (bytes == 8 || bytes == 16)) {
        nv_u32 a = nv_get(c, m, bytes), r;
        if (et == 'f') {
            nv_f32 x = (nv_f32)a, o = {0, 0, 0, 0};
            r = (nv_u32)(op == NV_CEQ ? x == o : op == NV_CGT ? x > o : op == NV_CGE ? x >= o : op == NV_CLT ? x < o : x <= o);
        } else {
            nv_i32 x = (nv_i32)a, o = {0, 0, 0, 0};
            r = (nv_u32)(op == NV_CEQ ? x == o : op == NV_CGT ? x > o : op == NV_CGE ? x >= o : op == NV_CLT ? x < o : x <= o);
        }
        nv_set(c, d, bytes, r);
        return;
    }
    nv_cmpz_slow(c, op, et, es, d, m, bytes);
}

NVI void nv_ldst(Cpu *c, uint32_t addr, int k, int es, const uint16_t *regs, int nregs, int mode, int lane, int store) {
    if (mode == 0 && k == 1 && nregs == 2 && regs[1] == regs[0] + 8) {
        nv_u32 v;
        if (store) { __builtin_memcpy(&v, c->x.b + regs[0], 16); __builtin_memcpy(HP(addr), &v, 16); }
        else { __builtin_memcpy(&v, HP(addr), 16); __builtin_memcpy(c->x.b + regs[0], &v, 16); }
        return;
    }
    if (mode == 0 && k == 1 && nregs == 1) {
        if (store) ST64(addr, c->x.d[regs[0] >> 3]);
        else c->x.d[regs[0] >> 3] = LD64(addr);
        return;
    }
    if (mode == 1 && k == 1 && es == 4) {
        int i = (regs[0] >> 2) + lane;
        if (store) ST32(addr, c->x.s[i]);
        else c->x.s[i] = LD32(addr);
        return;
    }
    if (mode == 2 && k == 1 && es == 4 && nregs <= 2) {
        uint32_t v = LD32(addr);
        for (int r = 0; r < nregs; r++) nv_dup_r(c, regs[r], 8, 4, v);
        return;
    }
    nv_ldst_slow(c, addr, k, es, regs, nregs, mode, lane, store);
}

#endif
