#include "rt.h"

typedef struct {
    FmtSink sink;
    void *ctx;
    uint32_t total;
} Out;

static void put(Out *o, const char *s, uint32_t n) {
    if (n) o->sink(o->ctx, s, n);
    o->total += n;
}

static void pad(Out *o, char ch, int n) {
    char buf[32];
    for (int i = 0; i < 32; i++) buf[i] = ch;
    while (n > 0) {
        int k = n > 32 ? 32 : n;
        put(o, buf, (uint32_t)k);
        n -= k;
    }
}

typedef struct {
    int left, plus, space, alt, zero, width, prec;
} Spec;

static void emit_field(Out *o, Spec *sp, const char *prefix, const char *body, int blen, int numeric) {
    int plen = (int)rt_strlen(prefix);
    int len = plen + blen;
    int fill = sp->width > len ? sp->width - len : 0;
    if (sp->left) {
        put(o, prefix, (uint32_t)plen);
        put(o, body, (uint32_t)blen);
        pad(o, ' ', fill);
    } else if (sp->zero && numeric) {
        put(o, prefix, (uint32_t)plen);
        pad(o, '0', fill);
        put(o, body, (uint32_t)blen);
    } else {
        pad(o, ' ', fill);
        put(o, prefix, (uint32_t)plen);
        put(o, body, (uint32_t)blen);
    }
}

static int utoa(uint64_t v, int base, int upper, char *end) {
    const char *dig = upper ? "0123456789ABCDEF" : "0123456789abcdef";
    int n = 0;
    do {
        *--end = dig[v % (uint64_t)base];
        v /= (uint64_t)base;
        n++;
    } while (v);
    return n;
}

static double p10(int k) {
    double r = 1, b = 10;
    int neg = k < 0;
    unsigned e = (unsigned)(neg ? -k : k);
    while (e) {
        if (e & 1) r *= b;
        b *= b;
        e >>= 1;
    }
    return neg ? 1 / r : r;
}

static int digits_fixed(double v, int prec, char *out) {
    int n = 0;
    if (prec > 18) prec = 18;
    double ip = __builtin_floor(v);
    double frac = v - ip;
    double scale = p10(prec);
    double fr = __builtin_floor(frac * scale + 0.5);
    if (fr >= scale) {
        fr -= scale;
        ip += 1;
    }
    char tmp[400];
    char *e = tmp + sizeof tmp;
    int k = 0;
    if (ip < 1e18) {
        k = utoa((uint64_t)ip, 10, 0, e);
    } else {
        double x = ip;
        int exp = 0;
        while (x >= 1e18) { x /= 10; exp++; }
        k = utoa((uint64_t)x, 10, 0, e - exp);
        for (int i = 0; i < exp; i++) e[-exp + i] = '0';
        k += exp;
    }
    __builtin_memcpy(out, e - k, (size_t)k);
    n = k;
    if (prec > 0) {
        out[n++] = '.';
        char f[24];
        char *fe = f + sizeof f;
        int fk = utoa((uint64_t)fr, 10, 0, fe);
        for (int i = fk; i < prec; i++) out[n++] = '0';
        __builtin_memcpy(out + n, fe - fk, (size_t)fk);
        n += fk;
    }
    return n;
}

static int exponent10(double v) {
    if (v == 0) return 0;
    int e = 0;
    while (v >= 10) {
        if (v >= 1e32) { v /= 1e32; e += 32; }
        else { v /= 10; e++; }
    }
    while (v < 1) {
        if (v < 1e-32) { v *= 1e32; e -= 32; }
        else { v *= 10; e--; }
    }
    return e;
}

static int digits_exp(double v, int prec, int upper, char *out) {
    int e = exponent10(v);
    double m = v / p10(e);
    double scale = p10(prec > 17 ? 17 : prec);
    double r = __builtin_floor(m * scale + 0.5) / scale;
    if (r >= 10) {
        r /= 10;
        e++;
    }
    int n = digits_fixed(r, prec, out);
    out[n++] = upper ? 'E' : 'e';
    out[n++] = e < 0 ? '-' : '+';
    int ae = e < 0 ? -e : e;
    char t[8];
    char *te = t + sizeof t;
    int k = utoa((uint64_t)ae, 10, 0, te);
    if (k < 2) out[n++] = '0';
    __builtin_memcpy(out + n, te - k, (size_t)k);
    return n + k;
}

static int strip_zeros(char *s, int n) {
    int dot = -1;
    for (int i = 0; i < n; i++) if (s[i] == '.') dot = i;
    if (dot < 0) return n;
    while (n > dot + 1 && s[n - 1] == '0') n--;
    if (n == dot + 1) n--;
    return n;
}

static void fmt_float(Out *o, Spec *sp, char conv, double v) {
    char body[512];
    const char *prefix = "";
    int neg = __builtin_signbit(v);
    if (neg) v = -v;
    if (neg) prefix = "-";
    else if (sp->plus) prefix = "+";
    else if (sp->space) prefix = " ";
    int upper = conv == 'F' || conv == 'E' || conv == 'G';
    if (v != v || v == __builtin_inf()) {
        const char *s = v != v ? (upper ? "NAN" : "nan") : (upper ? "INF" : "inf");
        emit_field(o, sp, prefix, s, 3, 0);
        return;
    }
    int prec = sp->prec < 0 ? 6 : sp->prec;
    int n;
    char lc = conv | 0x20;
    if (lc == 'f') {
        n = digits_fixed(v, prec, body);
    } else if (lc == 'e') {
        n = digits_exp(v, prec, upper, body);
    } else {
        int P = prec == 0 ? 1 : prec;
        char tmp[512];
        int x;
        int tn = digits_exp(v, P - 1, upper, tmp);
        x = 0;
        {
            int i = 0;
            while (i < tn && tmp[i] != 'e' && tmp[i] != 'E') i++;
            int sgn = tmp[i + 1] == '-' ? -1 : 1;
            for (int j = i + 2; j < tn; j++) x = x * 10 + (tmp[j] - '0');
            x *= sgn;
        }
        if (P > x && x >= -4) {
            n = digits_fixed(v, P - 1 - x, body);
            if (!sp->alt) n = strip_zeros(body, n);
        } else {
            if (!sp->alt) {
                int i = 0;
                while (i < tn && tmp[i] != 'e' && tmp[i] != 'E') i++;
                int m = strip_zeros(tmp, i);
                __builtin_memcpy(body, tmp, (size_t)m);
                __builtin_memcpy(body + m, tmp + i, (size_t)(tn - i));
                n = m + tn - i;
            } else {
                __builtin_memcpy(body, tmp, (size_t)tn);
                n = tn;
            }
        }
    }
    emit_field(o, sp, prefix, body, n, 1);
}

uint32_t rt_format(FmtSink sink, void *ctx, const char *fmt, ArgCur *args) {
    Out o = { sink, ctx, 0 };
    const char *p = fmt;
    while (*p) {
        const char *s = p;
        while (*p && *p != '%') p++;
        put(&o, s, (uint32_t)(p - s));
        if (!*p) break;
        p++;
        if (*p == '%') {
            put(&o, "%", 1);
            p++;
            continue;
        }
        Spec sp = { 0, 0, 0, 0, 0, 0, -1 };
        for (;; p++) {
            if (*p == '-') sp.left = 1;
            else if (*p == '+') sp.plus = 1;
            else if (*p == ' ') sp.space = 1;
            else if (*p == '#') sp.alt = 1;
            else if (*p == '0') sp.zero = 1;
            else break;
        }
        if (*p == '*') {
            int w = (int)cur_w(args);
            if (w < 0) { sp.left = 1; w = -w; }
            sp.width = w;
            p++;
        } else {
            while (*p >= '0' && *p <= '9') sp.width = sp.width * 10 + (*p++ - '0');
        }
        if (*p == '.') {
            p++;
            sp.prec = 0;
            if (*p == '*') {
                int pr = (int)cur_w(args);
                sp.prec = pr < 0 ? -1 : pr;
                p++;
            } else {
                while (*p >= '0' && *p <= '9') sp.prec = sp.prec * 10 + (*p++ - '0');
            }
        }
        int len = 0;
        for (;; p++) {
            if (*p == 'l') len++;
            else if (*p == 'h') len -= 1;
            else if (*p == 'j' || *p == 'q' || *p == 'L') len = 2;
            else if (*p == 'z' || *p == 't') len = 0;
            else break;
        }
        char conv = *p ? *p++ : 0;
        char buf[80];
        char *end = buf + sizeof buf;
        switch (conv) {
        case 'd':
        case 'i': {
            int64_t v;
            if (len >= 2) v = (int64_t)cur_d(args);
            else v = (int32_t)cur_w(args);
            if (len == -1) v = (int16_t)v;
            if (len <= -2) v = (int8_t)v;
            uint64_t u = v < 0 ? (uint64_t)(-(v + 1)) + 1 : (uint64_t)v;
            int k = (sp.prec == 0 && u == 0) ? 0 : utoa(u, 10, 0, end);
            int zeros = sp.prec > k ? sp.prec - k : 0;
            char body[100];
            for (int i = 0; i < zeros; i++) body[i] = '0';
            __builtin_memcpy(body + zeros, end - k, (size_t)k);
            if (sp.prec >= 0) sp.zero = 0;
            emit_field(&o, &sp, v < 0 ? "-" : sp.plus ? "+" : sp.space ? " " : "", body, zeros + k, 1);
            break;
        }
        case 'u':
        case 'x':
        case 'X':
        case 'o': {
            uint64_t u;
            if (len >= 2) u = cur_d(args);
            else u = cur_w(args);
            if (len == -1) u = (uint16_t)u;
            if (len <= -2) u = (uint8_t)u;
            int base = conv == 'o' ? 8 : conv == 'u' ? 10 : 16;
            int k = (sp.prec == 0 && u == 0) ? 0 : utoa(u, base, conv == 'X', end);
            int zeros = sp.prec > k ? sp.prec - k : 0;
            char body[100];
            for (int i = 0; i < zeros; i++) body[i] = '0';
            __builtin_memcpy(body + zeros, end - k, (size_t)k);
            const char *pre = "";
            if (sp.alt && u) pre = conv == 'x' ? "0x" : conv == 'X' ? "0X" : conv == 'o' ? "0" : "";
            if (sp.prec >= 0) sp.zero = 0;
            emit_field(&o, &sp, pre, body, zeros + k, 1);
            break;
        }
        case 'p': {
            uint32_t u = cur_w(args);
            int k = utoa(u, 16, 0, end);
            emit_field(&o, &sp, "0x", end - k, k, 1);
            break;
        }
        case 'c': {
            char ch = (char)cur_w(args);
            emit_field(&o, &sp, "", &ch, 1, 0);
            break;
        }
        case 's': {
            uint32_t a = cur_w(args);
            const char *str = a ? STR(a) : "(null)";
            int k = 0;
            while (str[k] && (sp.prec < 0 || k < sp.prec)) k++;
            emit_field(&o, &sp, "", str, k, 0);
            break;
        }
        case 'f':
        case 'F':
        case 'e':
        case 'E':
        case 'g':
        case 'G':
        case 'a':
        case 'A':
            fmt_float(&o, &sp, conv == 'a' ? 'g' : conv == 'A' ? 'G' : conv, as_double(cur_d(args)));
            break;
        case 'n': {
            uint32_t a = cur_w(args);
            if (a) ST32(a, o.total);
            break;
        }
        default:
            put(&o, "%", 1);
            if (conv) put(&o, &conv, 1);
            break;
        }
    }
    return o.total;
}
