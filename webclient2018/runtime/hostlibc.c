#include "rt.h"

#define H(name) void H_##name(Cpu *c)

static int lower(int ch) { return ch >= 'A' && ch <= 'Z' ? ch + 32 : ch; }
static int upper(int ch) { return ch >= 'a' && ch <= 'z' ? ch - 32 : ch; }
static int isspace_(int ch) { return ch == ' ' || (ch >= '\t' && ch <= '\r'); }
static int isdigit_(int ch) { return ch >= '0' && ch <= '9'; }
static int isalpha_(int ch) { return (ch | 32) >= 'a' && (ch | 32) <= 'z'; }

H(__aeabi_memcpy) { rt_memcpy(PTR(A0), PTR(A1), A2); }
H(__aeabi_memcpy4) { rt_memcpy(PTR(A0), PTR(A1), A2); }
H(__aeabi_memcpy8) { rt_memcpy(PTR(A0), PTR(A1), A2); }
H(__aeabi_memmove) { rt_memmove(PTR(A0), PTR(A1), A2); }
H(__aeabi_memmove4) { rt_memmove(PTR(A0), PTR(A1), A2); }
H(__aeabi_memmove8) { rt_memmove(PTR(A0), PTR(A1), A2); }
H(__aeabi_memset) { rt_memset(PTR(A0), (int)A2, A1); }
H(__aeabi_memset4) { rt_memset(PTR(A0), (int)A2, A1); }
H(__aeabi_memset8) { rt_memset(PTR(A0), (int)A2, A1); }
H(__aeabi_memclr) { rt_memset(PTR(A0), 0, A1); }
H(__aeabi_memclr4) { rt_memset(PTR(A0), 0, A1); }
H(__aeabi_memclr8) { rt_memset(PTR(A0), 0, A1); }
H(memcpy) { rt_memcpy(PTR(A0), PTR(A1), A2); }
H(memmove) { rt_memmove(PTR(A0), PTR(A1), A2); }
H(memset) { rt_memset(PTR(A0), (int)A1, A2); }
H(memcmp) { RET32(rt_memcmp(PTR(A0), PTR(A1), A2)); }

H(memchr) {
    uint32_t p = A0, n = A2;
    uint8_t ch = (uint8_t)A1;
    for (uint32_t i = 0; i < n; i++)
        if (LD8(p + i) == ch) { RET32(p + i); return; }
    RET32(0);
}

H(memrchr) {
    uint32_t p = A0, n = A2;
    uint8_t ch = (uint8_t)A1;
    while (n--)
        if (LD8(p + n) == ch) { RET32(p + n); return; }
    RET32(0);
}

H(memmem) {
    uint32_t h = A0, hl = A1, nd = A2, nl = A3;
    if (!nl) { RET32(h); return; }
    for (uint32_t i = 0; i + nl <= hl; i++)
        if (!rt_memcmp(PTR(h + i), PTR(nd), nl)) { RET32(h + i); return; }
    RET32(0);
}

H(strlen) { RET32(rt_strlen(STR(A0))); }
H(strcmp) { RET32(rt_strcmp(STR(A0), STR(A1))); }
H(strncmp) { RET32(rt_strncmp(STR(A0), STR(A1), A2)); }
H(strcoll) { RET32(rt_strcmp(STR(A0), STR(A1))); }

H(strcasecmp) {
    const char *a = STR(A0), *b = STR(A1);
    while (*a && lower(*a) == lower(*b)) { a++; b++; }
    RET32(lower((unsigned char)*a) - lower((unsigned char)*b));
}

H(strncasecmp) {
    const char *a = STR(A0), *b = STR(A1);
    uint32_t n = A2;
    int r = 0;
    for (uint32_t i = 0; i < n; i++) {
        r = lower((unsigned char)a[i]) - lower((unsigned char)b[i]);
        if (r || !a[i]) break;
    }
    RET32(r);
}

H(strcpy) { rt_memcpy(PTR(A0), STR(A1), rt_strlen(STR(A1)) + 1); }

H(strncpy) {
    uint32_t d = A0, s = A1, n = A2, i = 0;
    for (; i < n && LD8(s + i); i++) ST8(d + i, LD8(s + i));
    for (; i < n; i++) ST8(d + i, 0);
}

H(strcat) {
    uint32_t d = A0 + rt_strlen(STR(A0));
    rt_memcpy(PTR(d), STR(A1), rt_strlen(STR(A1)) + 1);
}

H(strncat) {
    uint32_t d = A0 + rt_strlen(STR(A0)), s = A1, n = A2, i = 0;
    for (; i < n && LD8(s + i); i++) ST8(d + i, LD8(s + i));
    ST8(d + i, 0);
}

H(strchr) {
    uint32_t p = A0;
    uint8_t ch = (uint8_t)A1;
    for (;; p++) {
        uint8_t x = (uint8_t)LD8(p);
        if (x == ch) { RET32(p); return; }
        if (!x) { RET32(0); return; }
    }
}

H(strrchr) {
    uint32_t p = A0, r = 0;
    uint8_t ch = (uint8_t)A1;
    for (;; p++) {
        uint8_t x = (uint8_t)LD8(p);
        if (x == ch) r = p;
        if (!x) break;
    }
    RET32(r);
}

H(strstr) {
    const char *h = STR(A0), *n = STR(A1);
    uint32_t nl = rt_strlen(n), hl = rt_strlen(h);
    if (!nl) { RET32(A0); return; }
    for (uint32_t i = 0; i + nl <= hl; i++)
        if (!rt_memcmp(h + i, n, nl)) { RET32(A0 + i); return; }
    RET32(0);
}

static int in_set(const char *set, char ch) {
    for (; *set; set++) if (*set == ch) return 1;
    return 0;
}

H(strspn) {
    const char *s = STR(A0), *set = STR(A1);
    uint32_t i = 0;
    while (s[i] && in_set(set, s[i])) i++;
    RET32(i);
}

H(strcspn) {
    const char *s = STR(A0), *set = STR(A1);
    uint32_t i = 0;
    while (s[i] && !in_set(set, s[i])) i++;
    RET32(i);
}

H(strpbrk) {
    const char *s = STR(A0), *set = STR(A1);
    for (uint32_t i = 0; s[i]; i++)
        if (in_set(set, s[i])) { RET32(A0 + i); return; }
    RET32(0);
}

static uint32_t strtok_save;

static uint32_t tok(uint32_t s, uint32_t delim, uint32_t *save) {
    if (!s) s = *save;
    if (!s) return 0;
    const char *d = STR(delim);
    while (LD8(s) && in_set(d, (char)LD8(s))) s++;
    if (!LD8(s)) { *save = 0; return 0; }
    uint32_t start = s;
    while (LD8(s) && !in_set(d, (char)LD8(s))) s++;
    if (LD8(s)) { ST8(s, 0); *save = s + 1; } else *save = 0;
    return start;
}

H(strtok) { RET32(tok(A0, A1, &strtok_save)); }

H(strtok_r) {
    uint32_t save = LD32(A2);
    uint32_t r = tok(A0, A1, &save);
    ST32(A2, save);
    RET32(r);
}

H(strdup) { RET32(rt_strdup(STR(A0))); }

H(strxfrm) {
    uint32_t n = rt_strlen(STR(A1));
    if (n < A2) rt_memcpy(PTR(A0), STR(A1), n + 1);
    RET32(n);
}

static const char *errstr(uint32_t e) {
    switch (e) {
    case 0: return "Success";
    case 1: return "Operation not permitted";
    case 2: return "No such file or directory";
    case 4: return "Interrupted system call";
    case 5: return "I/O error";
    case 9: return "Bad file descriptor";
    case 11: return "Try again";
    case 12: return "Out of memory";
    case 13: return "Permission denied";
    case 17: return "File exists";
    case 22: return "Invalid argument";
    case 110: return "Connection timed out";
    case 111: return "Connection refused";
    case 115: return "Operation now in progress";
    default: return "Unknown error";
    }
}

static uint32_t strerror_buf;

H(strerror) {
    if (!strerror_buf) strerror_buf = rt_malloc(64);
    const char *s = errstr(A0);
    rt_memcpy(PTR(strerror_buf), s, rt_strlen(s) + 1);
    RET32(strerror_buf);
}

H(strerror_r) {
    const char *s = errstr(A0);
    uint32_t n = rt_strlen(s);
    if (A2) {
        if (n >= A2) n = A2 - 1;
        rt_memcpy(PTR(A1), s, n);
        ST8(A1 + n, 0);
    }
    RET32(0);
}

H(malloc) { RET32(rt_malloc(A0)); }
H(free) { rt_free(A0); }
H(calloc) { RET32(rt_calloc(A0, A1)); }
H(realloc) { RET32(rt_realloc(A0, A1)); }
H(memalign) { RET32(rt_memalign(A0, A1)); }
H(malloc_usable_size) { RET32(rt_usable(A0)); }

H(isalnum) { RET32(isalpha_((int)A0) || isdigit_((int)A0)); }
H(isspace) { RET32(isspace_((int)A0)); }
H(isupper) { RET32(A0 >= 'A' && A0 <= 'Z'); }
H(isxdigit) { RET32(isdigit_((int)A0) || ((A0 | 32) >= 'a' && (A0 | 32) <= 'f')); }
H(tolower) { RET32(lower((int)A0)); }
H(toupper) { RET32(upper((int)A0)); }
H(towlower) { RET32(A0 < 128 ? (uint32_t)lower((int)A0) : A0); }
H(towupper) { RET32(A0 < 128 ? (uint32_t)upper((int)A0) : A0); }

static uint64_t parse_u(const char *s, const char **end, int base, int *neg, int *any) {
    while (isspace_(*s)) s++;
    *neg = 0;
    if (*s == '-' || *s == '+') { *neg = *s == '-'; s++; }
    if ((base == 0 || base == 16) && s[0] == '0' && (s[1] | 32) == 'x' &&
        (isdigit_(s[2]) || ((s[2] | 32) >= 'a' && (s[2] | 32) <= 'f'))) {
        s += 2;
        base = 16;
    } else if (base == 0) {
        base = s[0] == '0' ? 8 : 10;
    }
    uint64_t v = 0;
    *any = 0;
    for (;; s++) {
        int d;
        if (isdigit_(*s)) d = *s - '0';
        else if (isalpha_(*s)) d = (*s | 32) - 'a' + 10;
        else break;
        if (d >= base) break;
        v = v * (uint64_t)base + (uint64_t)d;
        *any = 1;
    }
    *end = s;
    return v;
}

static void strto(Cpu *c, int is64, int is_signed) {
    const char *s = STR(A0), *end;
    int neg, any;
    uint64_t v = parse_u(s, &end, (int)A2, &neg, &any);
    if (A1) ST32(A1, any ? A0 + (uint32_t)(end - s) : A0);
    if (is_signed) {
        int64_t r = neg ? -(int64_t)v : (int64_t)v;
        if (!is64) {
            if (r > 2147483647) r = 2147483647;
            if (r < -2147483647 - 1) r = -2147483647 - 1;
            RET32((uint32_t)(int32_t)r);
        } else {
            RET64((uint64_t)r);
        }
    } else {
        uint64_t r = neg ? (uint64_t)(-(int64_t)v) : v;
        if (!is64) RET32(v > 0xffffffffu ? 0xffffffffu : (uint32_t)r);
        else RET64(r);
    }
}

H(strtol) { strto(c, 0, 1); }
H(strtoul) { strto(c, 0, 0); }
H(strtoll) { strto(c, 1, 1); }
H(strtoull) { strto(c, 1, 0); }

H(atoi) {
    const char *e;
    int neg, any;
    uint64_t v = parse_u(STR(A0), &e, 10, &neg, &any);
    RET32(neg ? -(int32_t)v : (int32_t)v);
}

H(atol) { H_atoi(c); }

H(atoll) {
    const char *e;
    int neg, any;
    uint64_t v = parse_u(STR(A0), &e, 10, &neg, &any);
    RET64(neg ? -(int64_t)v : (int64_t)v);
}

double rt_strtod(const char *s, const char **endp) {
    const char *p = s;
    while (isspace_(*p)) p++;
    int neg = 0;
    if (*p == '-' || *p == '+') { neg = *p == '-'; p++; }
    if ((p[0] | 32) == 'i' && (p[1] | 32) == 'n' && (p[2] | 32) == 'f') {
        p += 3;
        if ((p[0] | 32) == 'i') p += 5;
        *endp = p;
        return neg ? -__builtin_inf() : __builtin_inf();
    }
    if ((p[0] | 32) == 'n' && (p[1] | 32) == 'a' && (p[2] | 32) == 'n') {
        *endp = p + 3;
        return __builtin_nan("");
    }
    if (p[0] == '0' && (p[1] | 32) == 'x') {
        const char *e;
        int n2, any;
        uint64_t v = parse_u(p, &e, 16, &n2, &any);
        *endp = e;
        return neg ? -(double)v : (double)v;
    }
    uint64_t mant = 0;
    int exp10 = 0, digits = 0, any = 0;
    while (isdigit_(*p)) {
        if (digits < 19) { mant = mant * 10 + (uint64_t)(*p - '0'); digits += mant != 0; }
        else exp10++;
        p++;
        any = 1;
    }
    if (*p == '.') {
        p++;
        while (isdigit_(*p)) {
            if (digits < 19) { mant = mant * 10 + (uint64_t)(*p - '0'); digits += mant != 0; exp10--; }
            p++;
            any = 1;
        }
    }
    if (!any) {
        *endp = s;
        return 0;
    }
    if ((*p | 32) == 'e') {
        const char *q = p + 1;
        int eneg = 0;
        if (*q == '-' || *q == '+') { eneg = *q == '-'; q++; }
        if (isdigit_(*q)) {
            int e = 0;
            while (isdigit_(*q)) { if (e < 10000) e = e * 10 + (*q - '0'); q++; }
            exp10 += eneg ? -e : e;
            p = q;
        }
    }
    *endp = p;
    double v = (double)mant;
    if (exp10 > 0) {
        double m = 10;
        int e = exp10;
        while (e) { if (e & 1) v *= m; m *= m; e >>= 1; }
    } else if (exp10 < 0) {
        double m = 10, d = 1;
        int e = -exp10;
        if (e > 300) { v /= 1e300; e -= 300; }
        while (e) { if (e & 1) d *= m; m *= m; e >>= 1; }
        v /= d;
    }
    return neg ? -v : v;
}

H(strtod) {
    const char *e;
    double v = rt_strtod(STR(A0), &e);
    if (A1) ST32(A1, A0 + (uint32_t)(e - STR(A0)));
    RET64(from_double(v));
}

static uint64_t rand_state = 0x1234ABCD330EULL;

H(srand48) { rand_state = ((uint64_t)A0 << 16) | 0x330E; }

H(lrand48) {
    rand_state = (rand_state * 0x5DEECE66DULL + 0xB) & 0xffffffffffffULL;
    RET32((uint32_t)(rand_state >> 17));
}

static void sort_swap(uint32_t a, uint32_t b, uint32_t sz) {
    for (uint32_t i = 0; i < sz; i++) {
        uint8_t t = (uint8_t)LD8(a + i);
        ST8(a + i, LD8(b + i));
        ST8(b + i, t);
    }
}

H(qsort) {
    uint32_t base = A0, n = A1, sz = A2, cmp = A3;
    for (uint32_t i = 1; i < n; i++) {
        for (uint32_t j = i; j > 0; j--) {
            uint32_t a = base + (j - 1) * sz, b = base + j * sz;
            if ((int32_t)rt_guest_call(c, cmp, 2, a, b) <= 0) break;
            sort_swap(a, b, sz);
        }
    }
}

H(bsearch) {
    uint32_t key = A0, base = A1, n = A2, sz = A3, cmp = argw(c, 4);
    uint32_t lo = 0, hi = n;
    while (lo < hi) {
        uint32_t mid = (lo + hi) / 2;
        int32_t r = (int32_t)rt_guest_call(c, cmp, 2, key, base + mid * sz);
        if (r == 0) { RET32(base + mid * sz); return; }
        if (r < 0) hi = mid; else lo = mid + 1;
    }
    RET32(0);
}

H(abort) { rt_trap(c, c->r[14], "abort()"); }
H(exit) { rt_log("exit(%d)\n", (int32_t)A0); js_abort(); }
H(_exit) { rt_log("_exit(%d)\n", (int32_t)A0); js_abort(); }
H(__stack_chk_fail) { rt_trap(c, c->r[14], "stack smashing detected"); }
H(raise) { rt_log("raise(%d)\n", (int32_t)A0); rt_trap(c, c->r[14], "raise"); }

H(getenv) { RET32(0); }

static uint32_t locale_c;

H(setlocale) {
    if (!locale_c) locale_c = rt_strdup("C");
    RET32(locale_c);
}

H(__errno) { RET32((uint32_t)(uintptr_t)rt_errno_slot(c) ); }

typedef struct { uint32_t fn, arg, dso; } AtExit;
static AtExit atexits[4096];
static uint32_t n_atexit;

H(__cxa_atexit) {
    if (n_atexit < 4096) {
        atexits[n_atexit].fn = A0;
        atexits[n_atexit].arg = A1;
        atexits[n_atexit].dso = A2;
        n_atexit++;
    }
    RET32(0);
}

H(__cxa_finalize) { RET32(0); }

H(__google_potentially_blocking_region_begin) {}
H(__google_potentially_blocking_region_end) {}

H(__gnu_Unwind_Find_exidx) {
    extern uint32_t rt_exidx_addr, rt_exidx_count;
    ST32(A1, rt_exidx_count);
    RET32(rt_exidx_addr);
}

H(sysconf) {
    switch (A0) {
    case 0x27: RET32(4096); break;
    case 0x60:
    case 0x61: RET32(4); break;
    default: RET32(0xffffffffu); break;
    }
}

H(getpid) { RET32(4242); }
H(gettid) { RET32(c->tid); }
H(getuid) { RET32(10123); }
H(geteuid) { RET32(10123); }
H(getgid) { RET32(10123); }
H(getegid) { RET32(10123); }

H(clock_gettime) {
    double ms = A0 == 0 ? js_wall_ms() : js_now_ms();
    uint64_t ns = (uint64_t)(ms * 1e6);
    ST32(A1, (uint32_t)(ns / 1000000000ull));
    ST32(A1 + 4, (uint32_t)(ns % 1000000000ull));
    RET32(0);
}

H(gettimeofday) {
    uint64_t us = (uint64_t)(js_wall_ms() * 1000.0);
    if (A0) {
        ST32(A0, (uint32_t)(us / 1000000u));
        ST32(A0 + 4, (uint32_t)(us % 1000000u));
    }
    RET32(0);
}

H(time) {
    uint32_t t = (uint32_t)(js_wall_ms() / 1000.0);
    if (A0) ST32(A0, t);
    RET32(t);
}

H(clock) { RET32((uint32_t)(js_now_ms() * 1000.0)); }

H(difftime) {
    double d = (double)(int32_t)A0 - (double)(int32_t)A1;
    RET64(from_double(d));
}

static void tm_from(uint32_t t, uint32_t out) {
    int64_t days = (int64_t)(int32_t)t / 86400, rem = (int64_t)(int32_t)t % 86400;
    if (rem < 0) { rem += 86400; days--; }
    int sec = (int)(rem % 60), min = (int)(rem / 60 % 60), hour = (int)(rem / 3600);
    int wday = (int)((days + 4) % 7);
    if (wday < 0) wday += 7;
    int64_t z = days + 719468, era = (z >= 0 ? z : z - 146096) / 146097;
    int64_t doe = z - era * 146097, yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    int64_t y = yoe + era * 400, doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
    int d = (int)(doy - (153 * mp + 2) / 5 + 1), m = (int)(mp < 10 ? mp + 3 : mp - 9);
    if (m <= 2) y++;
    static const int cum[] = { 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334 };
    int leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    int yday = cum[m - 1] + d - 1 + (leap && m > 2);
    uint32_t v[11] = { (uint32_t)sec, (uint32_t)min, (uint32_t)hour, (uint32_t)d, (uint32_t)(m - 1), (uint32_t)(y - 1900), (uint32_t)wday, (uint32_t)yday, 0, 0, 0 };
    for (int i = 0; i < 11; i++) ST32(out + 4 * (uint32_t)i, v[i]);
}

static uint32_t tm_buf;

H(gmtime_r) { tm_from(LD32(A0), A1); RET32(A1); }
H(localtime_r) { tm_from(LD32(A0), A1); RET32(A1); }

H(gmtime) {
    if (!tm_buf) tm_buf = rt_calloc(1, 64);
    tm_from(LD32(A0), tm_buf);
    RET32(tm_buf);
}

H(localtime) { H_gmtime(c); }

H(strftime) {
    uint32_t out = A0, max = A1;
    const char *f = STR(A2);
    uint32_t tm = A3, n = 0;
    char tmp[64];
    for (; *f && n + 1 < max; f++) {
        if (*f != '%') { ST8(out + n++, (uint8_t)*f); continue; }
        f++;
        uint32_t k = 0;
        switch (*f) {
        case 'Y': k = rt_snprintf(tmp, sizeof tmp, "%d", (int32_t)LD32(tm + 20) + 1900); break;
        case 'm': k = rt_snprintf(tmp, sizeof tmp, "%02d", (int32_t)LD32(tm + 16) + 1); break;
        case 'd': k = rt_snprintf(tmp, sizeof tmp, "%02d", (int32_t)LD32(tm + 12)); break;
        case 'H': k = rt_snprintf(tmp, sizeof tmp, "%02d", (int32_t)LD32(tm + 8)); break;
        case 'M': k = rt_snprintf(tmp, sizeof tmp, "%02d", (int32_t)LD32(tm + 4)); break;
        case 'S': k = rt_snprintf(tmp, sizeof tmp, "%02d", (int32_t)LD32(tm)); break;
        case '%': tmp[0] = '%'; k = 1; break;
        default: k = 0; break;
        }
        for (uint32_t i = 0; i < k && n + 1 < max; i++) ST8(out + n++, (uint8_t)tmp[i]);
    }
    if (max) ST8(out + n, 0);
    RET32(n);
}

H(sched_get_priority_max) { RET32(99); }
H(sched_setscheduler) { RET32(0); }

H(uname) {
    static const char *f[] = { "Linux", "ryzon", "4.4.0", "#1", "armv7l", "" };
    for (int i = 0; i < 6; i++) {
        uint32_t d = A0 + 65 * (uint32_t)i;
        rt_memset(PTR(d), 0, 65);
        rt_memcpy(PTR(d), f[i], rt_strlen(f[i]));
    }
    RET32(0);
}

H(__android_log_write) {
    rt_log("[%s] %s\n", STR(A1), STR(A2));
    RET32(1);
}

H(__android_log_print) {
    char buf[2048];
    ArgCur a;
    cur_regs(&a, c, 3);
    rt_vsnprintf(buf, sizeof buf, STR(A2), &a);
    rt_log("[%s] %s\n", STR(A1), buf);
    RET32(1);
}
