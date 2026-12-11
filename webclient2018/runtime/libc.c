#include "rt.h"

void *memcpy(void *d, const void *s, size_t n) {
    uint8_t *dp = d;
    const uint8_t *sp = s;
    while (n >= 4 && (((uintptr_t)dp | (uintptr_t)sp) & 3) == 0) {
        *(uint32_t *)dp = *(const uint32_t *)sp;
        dp += 4;
        sp += 4;
        n -= 4;
    }
    while (n--) *dp++ = *sp++;
    return d;
}

void *memmove(void *d, const void *s, size_t n) {
    uint8_t *dp = d;
    const uint8_t *sp = s;
    if (dp == sp || n == 0) return d;
    if (dp < sp || dp >= sp + n) return memcpy(d, s, n);
    while (n--) dp[n] = sp[n];
    return d;
}

void *memset(void *d, int v, size_t n) {
    uint8_t *dp = d;
    uint32_t w = (uint8_t)v * 0x01010101u;
    while (n && ((uintptr_t)dp & 3)) { *dp++ = (uint8_t)v; n--; }
    while (n >= 4) { *(uint32_t *)dp = w; dp += 4; n -= 4; }
    while (n--) *dp++ = (uint8_t)v;
    return d;
}

int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *x = a, *y = b;
    for (size_t i = 0; i < n; i++)
        if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}

size_t strlen(const char *s) {
    const char *p = s;
    while (*p) p++;
    return (size_t)(p - s);
}

char *strchr(const char *s, int ch) {
    for (;; s++) {
        if (*s == (char)ch) return (char *)s;
        if (!*s) return 0;
    }
}

void *rt_memcpy(void *d, const void *s, uint32_t n) { return memcpy(d, s, n); }
void *rt_memmove(void *d, const void *s, uint32_t n) { return memmove(d, s, n); }
void *rt_memset(void *d, int v, uint32_t n) { return memset(d, v, n); }
int rt_memcmp(const void *a, const void *b, uint32_t n) { return memcmp(a, b, n); }
uint32_t rt_strlen(const char *s) { return (uint32_t)strlen(s); }

int rt_strcmp(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return (unsigned char)*a - (unsigned char)*b;
}

int rt_strncmp(const char *a, const char *b, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) {
        if (a[i] != b[i] || !a[i]) return (unsigned char)a[i] - (unsigned char)b[i];
    }
    return 0;
}

double fma(double x, double y, double z) { return x * y + z; }
float fmaf(float x, float y, float z) { return (float)((double)x * (double)y + (double)z); }

float fmaxf(float a, float b) { return a != a ? b : b != b ? a : a > b ? a : b; }
float fminf(float a, float b) { return a != a ? b : b != b ? a : a < b ? a : b; }
