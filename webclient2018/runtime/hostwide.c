#include "rt.h"

#define H(name) void H_##name(Cpu *c)
#define WEOF 0xffffffffu

int32_t file_getc(Cpu *c, uint32_t f);
void H_ungetc(Cpu *c);
void H_putc(Cpu *c);
void H_strftime(Cpu *c);
double rt_strtod(const char *s, const char **end);

H(wctob) { RET32(A0 < 128 ? A0 : 0xffffffffu); }
H(btowc) { RET32(A0 < 128 ? A0 : WEOF); }

static uint32_t utf8_encode(uint32_t wc, uint8_t *o) {
    if (wc < 0x80) { o[0] = (uint8_t)wc; return 1; }
    if (wc < 0x800) { o[0] = 0xc0 | (wc >> 6); o[1] = 0x80 | (wc & 63); return 2; }
    if (wc < 0x10000) { o[0] = 0xe0 | (wc >> 12); o[1] = 0x80 | ((wc >> 6) & 63); o[2] = 0x80 | (wc & 63); return 3; }
    if (wc < 0x110000) { o[0] = 0xf0 | (wc >> 18); o[1] = 0x80 | ((wc >> 12) & 63); o[2] = 0x80 | ((wc >> 6) & 63); o[3] = 0x80 | (wc & 63); return 4; }
    return 0;
}

H(mbrtowc) {
    uint32_t pwc = A0, s = A1, n = A2;
    if (!s) { RET32(0); return; }
    if (!n) { RET32(0xfffffffeu); return; }
    uint32_t b = LD8(s), len, wc;
    if (b < 0x80) { len = 1; wc = b; }
    else if ((b & 0xe0) == 0xc0) { len = 2; wc = b & 0x1f; }
    else if ((b & 0xf0) == 0xe0) { len = 3; wc = b & 0x0f; }
    else if ((b & 0xf8) == 0xf0) { len = 4; wc = b & 0x07; }
    else { RET32(0xffffffffu); return; }
    if (n < len) { RET32(0xfffffffeu); return; }
    for (uint32_t i = 1; i < len; i++) {
        uint32_t x = LD8(s + i);
        if ((x & 0xc0) != 0x80) { RET32(0xffffffffu); return; }
        wc = (wc << 6) | (x & 63);
    }
    if (pwc) ST32(pwc, wc);
    RET32(wc ? len : 0);
}

H(wcrtomb) {
    uint32_t s = A0, wc = A1;
    if (!s) { RET32(1); return; }
    uint8_t o[4];
    uint32_t n = utf8_encode(wc, o);
    if (!n) { RET32(0xffffffffu); return; }
    for (uint32_t i = 0; i < n; i++) ST8(s + i, o[i]);
    RET32(n);
}

H(wcslen) { uint32_t p = A0, n = 0; while (LD32(p + 4 * n)) n++; RET32(n); }

H(wmemchr) {
    uint32_t p = A0, n = A2;
    for (uint32_t i = 0; i < n; i++) if (LD32(p + 4 * i) == A1) { RET32(p + 4 * i); return; }
    RET32(0);
}

H(wmemcmp) {
    for (uint32_t i = 0; i < A2; i++) {
        int32_t a = (int32_t)LD32(A0 + 4 * i), b = (int32_t)LD32(A1 + 4 * i);
        if (a != b) { RET32(a < b ? -1 : 1); return; }
    }
    RET32(0);
}

H(wmemcpy) { rt_memcpy(PTR(A0), PTR(A1), A2 * 4); }
H(wmemmove) { rt_memmove(PTR(A0), PTR(A1), A2 * 4); }
H(wmemset) { for (uint32_t i = 0; i < A2; i++) ST32(A0 + 4 * i, A1); }

H(wcscoll) {
    uint32_t a = A0, b = A1;
    for (;; a += 4, b += 4) {
        int32_t x = (int32_t)LD32(a), y = (int32_t)LD32(b);
        if (x != y) { RET32(x < y ? -1 : 1); return; }
        if (!x) { RET32(0); return; }
    }
}

H(wcsxfrm) {
    uint32_t d = A0, s = A1, n = A2, len = 0;
    while (LD32(s + 4 * len)) len++;
    if (len < n) for (uint32_t i = 0; i <= len; i++) ST32(d + 4 * i, LD32(s + 4 * i));
    RET32(len);
}

static const char *const classes[] = { "alnum", "alpha", "blank", "cntrl", "digit", "graph", "lower", "print", "punct", "space", "upper", "xdigit" };

H(wctype) {
    const char *n = STR(A0);
    for (uint32_t i = 0; i < 12; i++) if (!rt_strcmp(n, classes[i])) { RET32(i + 1); return; }
    RET32(0);
}

static int in_class(uint32_t w, uint32_t t) {
    int al = (w | 32) >= 'a' && (w | 32) <= 'z', dg = w >= '0' && w <= '9';
    int up = w >= 'A' && w <= 'Z', lo = w >= 'a' && w <= 'z';
    int sp = w == ' ' || (w >= 9 && w <= 13), ct = w < 32 || w == 127;
    int pr = w >= 32 && w != 127, gr = w > 32 && w != 127;
    if (w >= 128) { al = 1; pr = gr = 1; }
    switch (t) {
        case 1: return al || dg;
        case 2: return al;
        case 3: return w == ' ' || w == '\t';
        case 4: return ct;
        case 5: return dg;
        case 6: return gr;
        case 7: return lo;
        case 8: return pr;
        case 9: return gr && !al && !dg;
        case 10: return sp;
        case 11: return up;
        case 12: return dg || ((w | 32) >= 'a' && (w | 32) <= 'f');
    }
    return 0;
}

H(iswctype) { RET32(in_class(A0, A1)); }

H(getwc) {
    int32_t ch = file_getc(c, A0);
    RET32(ch < 0 ? WEOF : (uint32_t)ch);
}

H(putwc) {
    uint32_t wc = A0, f = A1;
    uint8_t o[4];
    uint32_t n = utf8_encode(wc, o);
    for (uint32_t i = 0; i < n; i++) { c->r[0] = o[i]; c->r[1] = f; H_putc(c); }
    RET32(n ? wc : WEOF);
}

H(ungetwc) {
    uint32_t wc = A0;
    if (wc >= 128) { RET32(WEOF); return; }
    H_ungetc(c);
    RET32(c->r[0] == 0xffffffffu ? WEOF : wc);
}

H(wcsftime) {
    uint32_t out = A0, max = A1, fmt = A2, tm = A3, flen = 0;
    while (LD32(fmt + 4 * flen)) flen++;
    uint32_t nf = rt_malloc(flen + 1), nb = rt_malloc(max * 4 + 4);
    for (uint32_t i = 0; i < flen; i++) { uint32_t w = LD32(fmt + 4 * i); ST8(nf + i, w < 128 ? w : '?'); }
    ST8(nf + flen, 0);
    c->r[0] = nb; c->r[1] = max * 4 + 4; c->r[2] = nf; c->r[3] = tm;
    H_strftime(c);
    uint32_t n = c->r[0];
    if (n >= max) n = 0;
    else { for (uint32_t i = 0; i < n; i++) ST32(out + 4 * i, LD8(nb + i)); ST32(out + 4 * n, 0); }
    rt_free(nf); rt_free(nb);
    RET32(n);
}

static uint32_t base_buf;

H(basename) {
    const char *p = STR(A0);
    if (!base_buf) base_buf = rt_malloc(1024);
    if (!A0 || !*p) { rt_memcpy(PTR(base_buf), ".", 2); RET32(base_buf); return; }
    uint32_t n = rt_strlen(p);
    while (n > 1 && p[n - 1] == '/') n--;
    uint32_t s = n;
    while (s > 0 && p[s - 1] != '/') s--;
    uint32_t len = n - s;
    if (!len) { s = 0; len = 1; }
    if (len > 1023) len = 1023;
    rt_memcpy(PTR(base_buf), p + s, len);
    ST8(base_buf + len, 0);
    RET32(base_buf);
}

static uint32_t pw;

H(getpwuid) {
    if (!pw) {
        pw = rt_calloc(1, 24);
        ST32(pw, rt_strdup("app"));
        ST32(pw + 4, rt_strdup(""));
        ST32(pw + 16, rt_strdup("/data/data/com.roblox.client"));
        ST32(pw + 20, rt_strdup("/system/bin/sh"));
    }
    ST32(pw + 8, A0);
    ST32(pw + 12, A0);
    RET32(pw);
}

typedef struct {
    Cpu *c;
    uint32_t str;
    uint32_t file;
    int32_t back;
    uint32_t count;
} Src;

static int32_t src_get(Src *s) {
    int32_t ch;
    if (s->back >= 0) { ch = s->back; s->back = -1; }
    else if (s->file) ch = file_getc(s->c, s->file);
    else { ch = (int32_t)LD8(s->str); if (ch) s->str++; else ch = -1; }
    if (ch >= 0) s->count++;
    return ch;
}

static void src_unget(Src *s, int32_t ch) {
    if (ch < 0) return;
    s->back = ch;
    s->count--;
}

static int is_space(int32_t ch) { return ch == ' ' || (ch >= 9 && ch <= 13); }

static int digit_val(int32_t ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if ((ch | 32) >= 'a' && (ch | 32) <= 'z') return (ch | 32) - 'a' + 10;
    return 99;
}

static void store_int(uint32_t p, int len, uint64_t v) {
    if (len == 1) ST8(p, (uint32_t)v);
    else if (len == 2) ST16(p, (uint32_t)v);
    else if (len == 8) { ST32(p, (uint32_t)v); ST32(p + 4, (uint32_t)(v >> 32)); }
    else ST32(p, (uint32_t)v);
}

static int32_t scan(Src *s, const char *f, ArgCur *a) {
    int32_t assigned = 0;
    int32_t ch;
    while (*f) {
        if (is_space((unsigned char)*f)) {
            while (is_space((unsigned char)*f)) f++;
            while (is_space(ch = src_get(s)));
            src_unget(s, ch);
            continue;
        }
        if (*f != '%' || f[1] == '%') {
            if (*f == '%') f++;
            ch = src_get(s);
            if (ch != (unsigned char)*f) { src_unget(s, ch); return ch < 0 && !assigned ? -1 : assigned; }
            f++;
            continue;
        }
        f++;
        int skip = 0, width = 0, len = 4;
        if (*f == '*') { skip = 1; f++; }
        while (*f >= '0' && *f <= '9') width = width * 10 + (*f++ - '0');
        if (*f == 'h') { len = 2; f++; if (*f == 'h') { len = 1; f++; } }
        else if (*f == 'l') { f++; if (*f == 'l') { len = 8; f++; } else len = 5; }
        else if (*f == 'L' || *f == 'q' || *f == 'j') { len = 8; f++; }
        else if (*f == 'z' || *f == 't') f++;
        char conv = *f++;
        if (!conv) break;
        if (conv == 'n') { if (!skip) store_int(cur_w(a), len == 5 ? 4 : len, s->count); continue; }
        if (conv != 'c' && conv != '[') {
            while (is_space(ch = src_get(s)));
            src_unget(s, ch);
        }
        if (!width) width = conv == 'c' ? 1 : 0x7fffffff;
        if (conv == 'c') {
            uint32_t p = skip ? 0 : cur_w(a);
            for (int i = 0; i < width; i++) {
                ch = src_get(s);
                if (ch < 0) return assigned ? assigned : -1;
                if (p) ST8(p + i, (uint32_t)ch);
            }
            if (!skip) assigned++;
            continue;
        }
        if (conv == 's' || conv == '[') {
            char set[256] = {0};
            int invert = 0;
            if (conv == '[') {
                if (*f == '^') { invert = 1; f++; }
                if (*f == ']') { set[']'] = 1; f++; }
                while (*f && *f != ']') {
                    if (f[1] == '-' && f[2] && f[2] != ']') {
                        for (int x = (unsigned char)f[0]; x <= (unsigned char)f[2]; x++) set[x] = 1;
                        f += 3;
                    } else set[(unsigned char)*f++] = 1;
                }
                if (*f == ']') f++;
            }
            uint32_t p = skip ? 0 : cur_w(a);
            int n = 0;
            while (n < width) {
                ch = src_get(s);
                if (ch < 0) break;
                int ok = conv == 's' ? !is_space(ch) : (set[ch & 255] ^ invert);
                if (!ok) { src_unget(s, ch); break; }
                if (p) ST8(p + n, (uint32_t)ch);
                n++;
            }
            if (!n) return ch < 0 && !assigned ? -1 : assigned;
            if (p) { ST8(p + n, 0); assigned++; }
            continue;
        }
        char buf[128];
        int n = 0;
        if (width > 127) width = 127;
        if (conv == 'f' || conv == 'e' || conv == 'g' || conv == 'a' || conv == 'E' || conv == 'G' || conv == 'F') {
            int seen_e = 0;
            while (n < width) {
                ch = src_get(s);
                int ok = (ch >= '0' && ch <= '9') || ch == '.' ||
                         ((ch == '-' || ch == '+') && (n == 0 || buf[n - 1] == 'e' || buf[n - 1] == 'E')) ||
                         ((ch == 'e' || ch == 'E') && n && !seen_e) ||
                         (ch >= 0 && ((ch | 32) == 'i' || (ch | 32) == 'n' || (ch | 32) == 'f' || (ch | 32) == 'a'));
                if (!ok) { src_unget(s, ch); break; }
                if (ch == 'e' || ch == 'E') seen_e = 1;
                buf[n++] = (char)ch;
            }
            buf[n] = 0;
            if (!n) return ch < 0 && !assigned ? -1 : assigned;
            const char *e;
            double v = rt_strtod(buf, &e);
            if (e == buf) return assigned;
            if (!skip) {
                uint32_t p = cur_w(a);
                if (len == 5 || len == 8) { uint64_t b = from_double(v); ST32(p, (uint32_t)b); ST32(p + 4, (uint32_t)(b >> 32)); }
                else { float fv = (float)v; uint32_t b; __builtin_memcpy(&b, &fv, 4); ST32(p, b); }
                assigned++;
            }
            continue;
        }
        int base = conv == 'x' || conv == 'X' || conv == 'p' ? 16 : conv == 'o' ? 8 : conv == 'i' ? 0 : 10;
        int neg = 0, any = 0;
        uint64_t v = 0;
        ch = src_get(s);
        if ((ch == '-' || ch == '+') && width > 0) { neg = ch == '-'; width--; ch = src_get(s); }
        if (base == 0 || base == 16) {
            if (ch == '0' && width > 0) {
                any = 1; width--;
                ch = src_get(s);
                if ((ch | 32) == 'x' && width > 0) { base = 16; width--; ch = src_get(s); any = 0; }
                else if (base == 0) base = 8;
            } else if (base == 0) base = 10;
        }
        while (width > 0 && ch >= 0 && digit_val(ch) < base) {
            v = v * (uint64_t)base + (uint64_t)digit_val(ch);
            any = 1; width--;
            ch = src_get(s);
        }
        src_unget(s, ch);
        if (!any) return ch < 0 && !assigned ? -1 : assigned;
        if (neg) v = (uint64_t)(-(int64_t)v);
        if (!skip) { store_int(cur_w(a), len == 5 ? 4 : len, v); assigned++; }
    }
    return assigned;
}

H(sscanf) {
    Src s = { c, A0, 0, -1, 0 };
    ArgCur a;
    cur_regs(&a, c, 2);
    RET32((uint32_t)scan(&s, STR(A1), &a));
}

H(fscanf) {
    uint32_t f = A0;
    Src s = { c, 0, f, -1, 0 };
    ArgCur a;
    cur_regs(&a, c, 2);
    int32_t r = scan(&s, STR(A1), &a);
    if (s.back >= 0) { c->r[0] = (uint32_t)s.back; c->r[1] = f; H_ungetc(c); }
    RET32((uint32_t)r);
}
