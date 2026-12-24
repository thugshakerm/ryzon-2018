#include "rt.h"
#include "neon.h"

static uint8_t *R8(Cpu *c, int off) { return c->x.b + off; }

static int64_t get(const uint8_t *p, int es, int sgn) {
    switch (es) {
    case 1: return sgn ? (int64_t)*(const int8_t *)p : (int64_t)*p;
    case 2: { uint16_t v; __builtin_memcpy(&v, p, 2); return sgn ? (int64_t)(int16_t)v : (int64_t)v; }
    case 4: { uint32_t v; __builtin_memcpy(&v, p, 4); return sgn ? (int64_t)(int32_t)v : (int64_t)v; }
    default: { uint64_t v; __builtin_memcpy(&v, p, 8); return (int64_t)v; }
    }
}

static void put(uint8_t *p, int es, int64_t v) {
    switch (es) {
    case 1: *p = (uint8_t)v; break;
    case 2: { uint16_t x = (uint16_t)v; __builtin_memcpy(p, &x, 2); break; }
    case 4: { uint32_t x = (uint32_t)v; __builtin_memcpy(p, &x, 4); break; }
    default: { uint64_t x = (uint64_t)v; __builtin_memcpy(p, &x, 8); break; }
    }
}

static float getf(const uint8_t *p) { float f; __builtin_memcpy(&f, p, 4); return f; }
static void putf(uint8_t *p, float f) { __builtin_memcpy(p, &f, 4); }

static int64_t sat(int64_t v, int es, int sgn) {
    int bits = es * 8;
    if (bits >= 64) return v;
    if (sgn) {
        int64_t mx = ((int64_t)1 << (bits - 1)) - 1, mn = -mx - 1;
        return v > mx ? mx : v < mn ? mn : v;
    }
    int64_t mx = ((int64_t)1 << bits) - 1;
    return v > mx ? mx : v < 0 ? 0 : v;
}

static int64_t umax(int es) { return es == 8 ? -1 : (int64_t)((1ull << (es * 8)) - 1); }

static int64_t smax(int es) { return (int64_t)(~0ull >> (65 - es * 8)); }

static int64_t satu(uint64_t v, int es) { return v > (uint64_t)umax(es) ? umax(es) : (int64_t)v; }

static int64_t shr(int64_t x, int k, int sgn, int rnd) {
    if (k <= 0) return x;
    if (k >= 64) {
        if (sgn) return rnd ? 0 : x < 0 ? -1 : 0;
        return rnd && k == 64 ? (int64_t)((uint64_t)x >> 63) : 0;
    }
    int64_t r = sgn ? x >> k : (int64_t)((uint64_t)x >> k);
    if (rnd) r = (int64_t)((uint64_t)r + (((uint64_t)x >> (k - 1)) & 1));
    return r;
}

static int64_t qshl(int64_t x, int s, int es, int sgn) {
    int bits = es * 8;
    if (x == 0) return 0;
    if (!sgn) {
        if (s >= bits || (s && (uint64_t)x >> (bits - s))) return umax(es);
        return (int64_t)((uint64_t)x << s);
    }
    int64_t mx = smax(es);
    if (s >= bits || (x > 0 ? x > mx >> s : x < (-mx - 1) >> s)) return x > 0 ? mx : -mx - 1;
    return (int64_t)((uint64_t)x << s);
}

static int64_t qaddsub(int64_t x, int64_t y, int es, int sgn, int sub) {
    if (es < 8) return sat(sub ? x - y : x + y, es, sgn);
    if (sgn) {
        int64_t r;
        if (sub ? __builtin_sub_overflow(x, y, &r) : __builtin_add_overflow(x, y, &r)) return x < 0 ? -smax(8) - 1 : smax(8);
        return r;
    }
    uint64_t a = (uint64_t)x, b = (uint64_t)y;
    if (sub) return a < b ? 0 : (int64_t)(a - b);
    return a + b < a ? -1 : (int64_t)(a + b);
}

static uint32_t polymul(uint32_t x, uint32_t y) {
    uint32_t r = 0;
    for (int i = 0; i < 8; i++) if (y >> i & 1) r ^= x << i;
    return r;
}

static uint32_t recip_step(double a) {
    double r = 512.0 / ((double)(int)(a * 512.0) + 0.5);
    return (uint32_t)(256.0 * r + 0.5);
}

static uint32_t rsqrt_step(double a) {
    double q = a < 0.5 ? ((double)(int)(a * 512.0) + 0.5) / 512.0 : ((double)(int)(a * 256.0) + 0.5) / 256.0;
    return (uint32_t)(256.0 / __builtin_sqrt(q) + 0.5);
}

static uint32_t recpe32(uint32_t x) {
    uint32_t sign = x & 0x80000000u, exp = (x >> 23) & 0xff, man = x & 0x7fffff;
    if (exp == 255) return man ? 0x7fc00000u : sign;
    if (exp == 0) return sign | 0x7f800000u;
    if (exp >= 253) return sign;
    uint32_t s = recip_step((double)(0x800000u | man) / 16777216.0);
    return sign | (253 - exp) << 23 | (s & 0xff) << 15;
}

static uint32_t rsqrte32(uint32_t x) {
    uint32_t exp = (x >> 23) & 0xff, man = x & 0x7fffff;
    if (exp == 255 && man) return 0x7fc00000u;
    if (exp == 0) return (x & 0x80000000u) | 0x7f800000u;
    if (x >> 31) return 0x7fc00000u;
    if (exp == 255) return 0;
    uint32_t s = rsqrt_step((double)(0x800000u | man) / (exp & 1 ? 33554432.0 : 16777216.0));
    return ((380 - exp) / 2) << 23 | (s & 0xff) << 15;
}

void nv3_slow(Cpu *c, int op, char et, int es, int d, int n, int m, int bytes, int scalar, int nbytes) {
    uint8_t a[16], b[16], dst[16], out[32];
    int nb = nbytes ? nbytes : bytes;
    __builtin_memcpy(a, R8(c, n), (size_t)nb);
    if (scalar) {
        for (int i = 0; i < 16; i += es) __builtin_memcpy(b + i, R8(c, m), (size_t)es);
    } else {
        int mb = (op == NV_ADDW || op == NV_SUBW) ? bytes / 2 : nb;
        __builtin_memcpy(b, R8(c, m), (size_t)mb);
    }
    __builtin_memcpy(dst, R8(c, d), (size_t)(bytes > 16 ? 16 : bytes));
    int sgn = et == 's';
    int fl = et == 'f';
    int lanes = nb / es;
    switch (op) {
    case NV_AND: for (int i = 0; i < bytes; i++) out[i] = a[i] & b[i]; break;
    case NV_ORR: for (int i = 0; i < bytes; i++) out[i] = a[i] | b[i]; break;
    case NV_EOR: for (int i = 0; i < bytes; i++) out[i] = a[i] ^ b[i]; break;
    case NV_BIC: for (int i = 0; i < bytes; i++) out[i] = a[i] & ~b[i]; break;
    case NV_ORN: for (int i = 0; i < bytes; i++) out[i] = a[i] | ~b[i]; break;
    case NV_BSL: for (int i = 0; i < bytes; i++) out[i] = (dst[i] & a[i]) | (~dst[i] & b[i]); break;
    case NV_BIT: for (int i = 0; i < bytes; i++) out[i] = (b[i] & a[i]) | (~b[i] & dst[i]); break;
    case NV_BIF: for (int i = 0; i < bytes; i++) out[i] = (~b[i] & a[i]) | (b[i] & dst[i]); break;
    case NV_PADD:
    case NV_PMAX:
    case NV_PMIN: {
        int half = lanes / 2;
        for (int i = 0; i < lanes; i++) {
            const uint8_t *src = i < half ? a : b;
            int j = (i % half) * 2;
            if (fl) {
                float x = getf(src + j * 4), y = getf(src + j * 4 + 4);
                putf(out + i * 4, op == NV_PADD ? x + y : op == NV_PMAX ? (x > y ? x : y) : (x < y ? x : y));
            } else {
                int64_t x = get(src + j * es, es, sgn), y = get(src + (j + 1) * es, es, sgn);
                put(out + i * es, es, op == NV_PADD ? x + y : op == NV_PMAX ? (x > y ? x : y) : (x < y ? x : y));
            }
        }
        break;
    }
    case NV_MULL:
    case NV_MLAL:
    case NV_MLSL:
    case NV_ADDL:
    case NV_SUBL:
    case NV_ABDL:
    case NV_ABAL:
    case NV_ADDW:
    case NV_SUBW: {
        int wl = (op == NV_ADDW || op == NV_SUBW) ? bytes / (2 * es) : nb / es;
        int wide = op == NV_ADDW || op == NV_SUBW;
        for (int i = 0; i < wl; i++) {
            int64_t x = wide ? get(a + i * es * 2, es * 2, sgn) : get(a + i * es, es, sgn);
            int64_t y = get(b + i * es, es, sgn);
            int64_t acc = get(dst + i * es * 2, es * 2, sgn);
            int64_t r;
            switch (op) {
            case NV_MULL: r = et == 'p' ? (int64_t)polymul((uint32_t)x, (uint32_t)y) : x * y; break;
            case NV_MLAL: r = acc + x * y; break;
            case NV_MLSL: r = acc - x * y; break;
            case NV_ADDL: case NV_ADDW: r = x + y; break;
            case NV_SUBL: case NV_SUBW: r = x - y; break;
            case NV_ABDL: r = x > y ? x - y : y - x; break;
            default: r = acc + (x > y ? x - y : y - x); break;
            }
            put(out + i * es * 2, es * 2, r);
        }
        __builtin_memcpy(R8(c, d), out, (size_t)(wl * es * 2));
        return;
    }
    default:
        for (int i = 0; i < lanes; i++) {
            if (fl) {
                float x = getf(a + i * 4), y = getf(b + i * 4), z = getf(dst + i * 4);
                float r;
                uint32_t mask = 0;
                int is_mask = 0;
                switch (op) {
                case NV_ADD: r = x + y; break;
                case NV_SUB: r = x - y; break;
                case NV_MUL: r = x * y; break;
                case NV_MLA: r = z + x * y; break;
                case NV_MLS: r = z - x * y; break;
                case NV_FMA: r = __builtin_fmaf(x, y, z); break;
                case NV_FMS: r = __builtin_fmaf(-x, y, z); break;
                case NV_MAX: r = x > y ? x : y; break;
                case NV_MIN: r = x < y ? x : y; break;
                case NV_ABD: r = __builtin_fabsf(x - y); break;
                case NV_RECPS: r = 2.0f - x * y; break;
                case NV_RSQRTS: r = (3.0f - x * y) / 2.0f; break;
                case NV_CEQ: is_mask = 1; mask = x == y; break;
                case NV_CGT: is_mask = 1; mask = x > y; break;
                case NV_CGE: is_mask = 1; mask = x >= y; break;
                case NV_CLT: is_mask = 1; mask = x < y; break;
                case NV_CLE: is_mask = 1; mask = x <= y; break;
                default: rt_fatal("nv3 float op %d\n", op);
                }
                if (is_mask) put(out + i * 4, 4, mask ? 0xffffffff : 0);
                else putf(out + i * 4, r);
            } else {
                int64_t x = get(a + i * es, es, sgn), y = get(b + i * es, es, sgn), z = get(dst + i * es, es, sgn);
                int64_t r;
                switch (op) {
                case NV_ADD: r = x + y; break;
                case NV_SUB: r = x - y; break;
                case NV_MUL: r = et == 'p' ? (int64_t)polymul((uint32_t)x, (uint32_t)y) : x * y; break;
                case NV_MLA: r = z + x * y; break;
                case NV_MLS: r = z - x * y; break;
                case NV_MAX: r = x > y ? x : y; break;
                case NV_MIN: r = x < y ? x : y; break;
                case NV_CEQ: r = x == y ? -1 : 0; break;
                case NV_CGT: r = x > y ? -1 : 0; break;
                case NV_CGE: r = x >= y ? -1 : 0; break;
                case NV_CLT: r = x < y ? -1 : 0; break;
                case NV_CLE: r = x <= y ? -1 : 0; break;
                case NV_TST: r = (x & y) ? -1 : 0; break;
                case NV_RHADD: r = (x + y + 1) >> 1; break;
                case NV_HADD: r = (x + y) >> 1; break;
                case NV_HSUB: r = (x - y) >> 1; break;
                case NV_QADD: r = qaddsub(x, y, es, sgn, 0); break;
                case NV_QSUB: r = qaddsub(x, y, es, sgn, 1); break;
                case NV_ABD: r = x > y ? x - y : y - x; break;
                case NV_ABA: r = z + (x > y ? x - y : y - x); break;
                case NV_SHLR:
                case NV_RSHLR:
                case NV_QSHLR:
                case NV_QRSHLR: {
                    int s = (int)(int8_t)get(b + i * es, es, 0);
                    int rnd = op == NV_RSHLR || op == NV_QRSHLR;
                    int q = op == NV_QSHLR || op == NV_QRSHLR;
                    if (s < 0) r = shr(x, -s, sgn, rnd);
                    else if (q) r = qshl(x, s, es, sgn);
                    else r = s >= 64 ? 0 : (int64_t)((uint64_t)x << s);
                    break;
                }
                default: rt_fatal("nv3 int op %d\n", op);
                }
                put(out + i * es, es, r);
            }
        }
        break;
    }
    __builtin_memcpy(R8(c, d), out, (size_t)bytes);
}

void nv2_slow(Cpu *c, int op, char et, int es, int d, int m, int dbytes, int mbytes) {
    uint8_t a[16], out[16], dd[16];
    __builtin_memcpy(a, R8(c, m), (size_t)mbytes);
    __builtin_memcpy(dd, R8(c, d), (size_t)dbytes);
    int sgn = et == 's';
    int fl = et == 'f';
    switch (op) {
    case NV_MVN: for (int i = 0; i < dbytes; i++) out[i] = ~a[i]; break;
    case NV_SWP:
        __builtin_memcpy(R8(c, d), a, (size_t)mbytes);
        __builtin_memcpy(R8(c, m), dd, (size_t)dbytes);
        return;
    case NV_MOVL:
        for (int i = 0; i < mbytes / es; i++) put(out + i * es * 2, es * 2, get(a + i * es, es, sgn));
        break;
    case NV_MOVN:
    case NV_QMOVN:
    case NV_QMOVUN: {
        int ne = es / 2;
        for (int i = 0; i < dbytes / ne; i++) {
            int64_t v = get(a + i * es, es, sgn || op == NV_QMOVUN);
            if (op == NV_QMOVN) v = sgn ? sat(v, ne, 1) : satu((uint64_t)v, ne);
            if (op == NV_QMOVUN) v = sat(v, ne, 0);
            put(out + i * ne, ne, v);
        }
        break;
    }
    case NV_REV16:
    case NV_REV32:
    case NV_REV64: {
        int grp = op == NV_REV16 ? 2 : op == NV_REV32 ? 4 : 8;
        for (int g = 0; g < dbytes; g += grp)
            for (int i = 0; i < grp; i += es)
                __builtin_memcpy(out + g + i, a + g + grp - es - i, (size_t)es);
        break;
    }
    case NV_ZIP:
    case NV_UZP:
    case NV_TRN: {
        uint8_t x[16], y[16];
        __builtin_memcpy(x, dd, (size_t)dbytes);
        __builtin_memcpy(y, a, (size_t)mbytes);
        int lanes = dbytes / es;
        uint8_t cat[32], r[32];
        __builtin_memcpy(cat, x, (size_t)dbytes);
        __builtin_memcpy(cat + dbytes, y, (size_t)dbytes);
        for (int i = 0; i < lanes; i++) {
            if (op == NV_ZIP) {
                __builtin_memcpy(r + 2 * i * es, x + i * es, (size_t)es);
                __builtin_memcpy(r + (2 * i + 1) * es, y + i * es, (size_t)es);
            } else if (op == NV_UZP) {
                __builtin_memcpy(r + i * es, cat + 2 * i * es, (size_t)es);
                __builtin_memcpy(r + (lanes + i) * es, cat + (2 * i + 1) * es, (size_t)es);
            } else {
                int base = (i & ~1);
                if (i & 1) {
                    __builtin_memcpy(r + i * es, y + (base) * es, (size_t)es);
                    __builtin_memcpy(r + dbytes + base * es, x + (i) * es, (size_t)es);
                } else {
                    __builtin_memcpy(r + i * es, x + i * es, (size_t)es);
                    __builtin_memcpy(r + dbytes + (i + 1) * es, y + (i + 1) * es, (size_t)es);
                }
            }
        }
        __builtin_memcpy(R8(c, d), r, (size_t)dbytes);
        __builtin_memcpy(R8(c, m), r + dbytes, (size_t)dbytes);
        return;
    }
    case NV_PADDL:
    case NV_PADAL:
        for (int i = 0; i < mbytes / (2 * es); i++) {
            int64_t v = get(a + 2 * i * es, es, sgn) + get(a + (2 * i + 1) * es, es, sgn);
            if (op == NV_PADAL) v += get(dd + i * es * 2, es * 2, sgn);
            put(out + i * es * 2, es * 2, v);
        }
        break;
    default:
        for (int i = 0; i < dbytes / es; i++) {
            if (fl) {
                float x = getf(a + i * 4), r;
                switch (op) {
                case NV_ABS: r = __builtin_fabsf(x); break;
                case NV_NEG: r = -x; break;
                case NV_RECPE: put(out + i * 4, 4, recpe32((uint32_t)get(a + i * 4, 4, 0))); continue;
                case NV_RSQRTE: put(out + i * 4, 4, rsqrte32((uint32_t)get(a + i * 4, 4, 0))); continue;
                default: rt_fatal("nv2 float op %d\n", op);
                }
                putf(out + i * 4, r);
            } else {
                int64_t x = get(a + i * es, es, 1), r;
                switch (op) {
                case NV_ABS: r = x < 0 ? -x : x; break;
                case NV_NEG: r = -x; break;
                case NV_QABS: r = sat(x < 0 ? -x : x, es, 1); break;
                case NV_QNEG: r = sat(-x, es, 1); break;
                case NV_CNT: { uint64_t u = (uint64_t)get(a + i * es, es, 0); r = __builtin_popcountll(u); break; }
                case NV_CLZ: { uint64_t u = (uint64_t)get(a + i * es, es, 0); r = u ? __builtin_clzll(u) - (64 - es * 8) : es * 8; break; }
                case NV_RECPE: { uint32_t u = (uint32_t)x; r = u >> 31 ? (int64_t)recip_step((double)u / 4294967296.0) << 23 : 0xffffffff; break; }
                case NV_RSQRTE: { uint32_t u = (uint32_t)x; r = u >> 30 ? (int64_t)rsqrt_step((double)u / 4294967296.0) << 23 : 0xffffffff; break; }
                default: rt_fatal("nv2 int op %d\n", op);
                }
                put(out + i * es, es, r);
            }
        }
        break;
    }
    __builtin_memcpy(R8(c, d), out, (size_t)dbytes);
}

void nvs_slow(Cpu *c, int op, char et, int es, int d, int m, int imm, int dbytes, int mbytes) {
    uint8_t a[16], out[16], dd[16];
    __builtin_memcpy(a, R8(c, m), (size_t)mbytes);
    __builtin_memcpy(dd, R8(c, d), (size_t)dbytes);
    int sgn = et == 's';
    int bits = es * 8;
    if (op == NV_SHLL) {
        for (int i = 0; i < mbytes / es; i++) put(out + i * es * 2, es * 2, get(a + i * es, es, sgn) << imm);
        __builtin_memcpy(R8(c, d), out, (size_t)dbytes);
        return;
    }
    if (op == NV_SHRN || op == NV_RSHRN || op == NV_QSHRN || op == NV_QSHRUN || op == NV_QRSHRN || op == NV_QRSHRUN) {
        int ne = es / 2;
        int rnd = op == NV_RSHRN || op == NV_QRSHRN || op == NV_QRSHRUN;
        int un = op == NV_QSHRUN || op == NV_QRSHRUN;
        for (int i = 0; i < dbytes / ne; i++) {
            int64_t v = shr(get(a + i * es, es, sgn || un), imm, sgn || un, rnd);
            if (op == NV_QSHRN || op == NV_QRSHRN) v = sgn ? sat(v, ne, 1) : satu((uint64_t)v, ne);
            if (un) v = sat(v, ne, 0);
            put(out + i * ne, ne, v);
        }
        __builtin_memcpy(R8(c, d), out, (size_t)dbytes);
        return;
    }
    for (int i = 0; i < dbytes / es; i++) {
        int64_t x = get(a + i * es, es, sgn), z = get(dd + i * es, es, sgn), r;
        uint64_t ux = (uint64_t)get(a + i * es, es, 0), uz = (uint64_t)get(dd + i * es, es, 0);
        uint64_t mask = bits == 64 ? ~0ull : ((1ull << bits) - 1);
        switch (op) {
        case NV_SHR: r = shr(x, imm, sgn, 0); break;
        case NV_RSHR: r = shr(x, imm, sgn, 1); break;
        case NV_SRA: r = z + shr(x, imm, sgn, 0); break;
        case NV_RSRA: r = z + shr(x, imm, sgn, 1); break;
        case NV_SHL: r = imm >= 64 ? 0 : (int64_t)(ux << imm); break;
        case NV_QSHL: r = qshl(x, imm, es, sgn); break;
        case NV_QSHLU: r = x < 0 ? 0 : qshl(x, imm, es, 0); break;
        case NV_SLI: { uint64_t mk = (mask << imm) & mask; r = (int64_t)((uz & ~mk) | ((ux << imm) & mk)); break; }
        case NV_SRI: { uint64_t mk = imm >= bits ? 0 : (mask >> imm); r = (int64_t)((uz & ~mk) | ((ux >> imm) & mk)); break; }
        default: rt_fatal("nvs op %d\n", op);
        }
        put(out + i * es, es, r);
    }
    __builtin_memcpy(R8(c, d), out, (size_t)dbytes);
}

void nv_dup_r_slow(Cpu *c, int d, int bytes, int es, uint32_t v) {
    for (int i = 0; i < bytes; i += es) put(R8(c, d + i), es, v);
}

void nv_dup_r64_slow(Cpu *c, int d, int bytes, uint64_t v) {
    for (int i = 0; i < bytes; i += 8) put(R8(c, d + i), 8, (int64_t)v);
}

void nv_imm_slow(Cpu *c, int d, int bytes, int es, uint32_t v, int kind) {
    for (int i = 0; i < bytes; i += es) {
        uint64_t x = (uint64_t)get(R8(c, d + i), es, 0);
        if (kind == 0) x |= v;
        else if (kind == 1) x &= ~(uint64_t)v;
        else x = ~(uint64_t)v;
        put(R8(c, d + i), es, (int64_t)x);
    }
}

void nv_dup_slow(Cpu *c, int d, int bytes, int es, int src) {
    uint8_t e[8];
    __builtin_memcpy(e, R8(c, src), (size_t)es);
    for (int i = 0; i < bytes; i += es) __builtin_memcpy(R8(c, d + i), e, (size_t)es);
}

void nv_ext_slow(Cpu *c, int d, int n, int m, int bytes, int shift) {
    uint8_t cat[32];
    __builtin_memcpy(cat, R8(c, n), (size_t)bytes);
    __builtin_memcpy(cat + bytes, R8(c, m), (size_t)bytes);
    __builtin_memcpy(R8(c, d), cat + shift, (size_t)bytes);
}

void nv_tbl(Cpu *c, int d, int tbl, int len, int m, int extend) {
    uint8_t t[32], idx[8], out[8];
    __builtin_memcpy(t, R8(c, tbl), (size_t)(8 * len));
    __builtin_memcpy(idx, R8(c, m), 8);
    __builtin_memcpy(out, R8(c, d), 8);
    for (int i = 0; i < 8; i++) {
        if (idx[i] < 8 * len) out[i] = t[idx[i]];
        else if (!extend) out[i] = 0;
    }
    __builtin_memcpy(R8(c, d), out, 8);
}

void nv_cvt_slow(Cpu *c, const char *kind, int d, int m, int bytes, int fbits) {
    double scale = 1;
    for (int i = 0; i < fbits; i++) scale *= 2;
    for (int i = 0; i < bytes; i += 4) {
        uint8_t *src = R8(c, m + i), *dst = R8(c, d + i);
        if (kind[0] == 'f') {
            int sgn = kind[3] == 's';
            int64_t v = get(src, 4, sgn);
            putf(dst, (float)((double)v / scale));
        } else {
            double f = (double)getf(src) * scale;
            uint32_t r = kind[0] == 's' ? (uint32_t)fp_s32(f) : fp_u32(f);
            put(dst, 4, r);
        }
    }
}

void nv_ldst_slow(Cpu *c, uint32_t addr, int k, int es, const uint16_t *regs, int nregs, int mode, int lane, int store) {
    if (mode == 0) {
        if (k == 1) {
            for (int r = 0; r < nregs; r++) {
                if (store) __builtin_memcpy(HP(addr + 8u * (uint32_t)r), R8(c, regs[r]), 8);
                else __builtin_memcpy(R8(c, regs[r]), HP(addr + 8u * (uint32_t)r), 8);
            }
            return;
        }
        int per = 8 / es;
        int groups = nregs / k;
        for (int g = 0; g < groups; g++) {
            for (int e = 0; e < per; e++) {
                for (int s = 0; s < k; s++) {
                    int reg = regs[g + s * groups];
                    uint32_t a = addr + (uint32_t)(((g * per + e) * k + s) * es);
                    if (store) __builtin_memcpy(HP(a), R8(c, reg + e * es), (size_t)es);
                    else __builtin_memcpy(R8(c, reg + e * es), HP(a), (size_t)es);
                }
            }
        }
        return;
    }
    for (int s = 0; s < k; s++) {
        uint32_t a = addr + (uint32_t)(s * es);
        if (mode == 1) {
            int reg = regs[s];
            if (store) __builtin_memcpy(HP(a), R8(c, reg + lane * es), (size_t)es);
            else __builtin_memcpy(R8(c, reg + lane * es), HP(a), (size_t)es);
        } else {
            for (int r = s; r < nregs; r += k)
                for (int e = 0; e < 8; e += es) __builtin_memcpy(R8(c, regs[r] + e), HP(a), (size_t)es);
        }
    }
}

void nv_cmpz_slow(Cpu *c, int op, char et, int es, int d, int m, int bytes) {
    uint8_t out[16];
    const uint8_t *src = R8(c, m);
    for (int i = 0; i < bytes; i += es) {
        int r;
        if (et == 'f') {
            float x = getf(src + i);
            r = op == NV_CEQ ? x == 0.0f : op == NV_CGT ? x > 0.0f : op == NV_CGE ? x >= 0.0f : op == NV_CLT ? x < 0.0f : x <= 0.0f;
        } else {
            int64_t x = get(src + i, es, 1);
            r = op == NV_CEQ ? x == 0 : op == NV_CGT ? x > 0 : op == NV_CGE ? x >= 0 : op == NV_CLT ? x < 0 : x <= 0;
        }
        for (int k = 0; k < es; k++) out[i + k] = r ? 0xffu : 0u;
    }
    __builtin_memcpy(R8(c, d), out, (size_t)bytes);
}
