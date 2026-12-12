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

void nv3(Cpu *c, int op, char et, int es, int d, int n, int m, int bytes, int scalar, int nbytes);
void nv2(Cpu *c, int op, char et, int es, int d, int m, int dbytes, int mbytes);
void nvs(Cpu *c, int op, char et, int es, int d, int m, int imm, int dbytes, int mbytes);
void nv_dup_r(Cpu *c, int d, int bytes, int es, uint32_t v);
void nv_dup_r64(Cpu *c, int d, int bytes, uint64_t v);
void nv_imm(Cpu *c, int d, int bytes, int es, uint32_t v, int kind);
void nv_dup(Cpu *c, int d, int bytes, int es, int src);
void nv_ext(Cpu *c, int d, int n, int m, int bytes, int shift);
void nv_tbl(Cpu *c, int d, int tbl, int len, int m, int extend);
void nv_cvt(Cpu *c, const char *kind, int d, int m, int bytes, int fbits);
void nv_ldst(Cpu *c, uint32_t addr, int k, int es, const uint16_t *regs, int nregs, int mode, int lane, int store);
void nv_cmpz(Cpu *c, int op, char et, int es, int d, int m, int bytes);

#endif
