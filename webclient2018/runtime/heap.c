#include "rt.h"

#define NCLASS 21
#define MIN_SHIFT 4
#define PAGE 65536u
#define HDR 8u
#define MAGIC 0x52b18000u

static uint32_t heap_top;
static uint32_t heap_end;
static uint32_t free_heads[NCLASS];
static uint32_t big_free;
static volatile uint32_t heap_lock;

static void lock(void) {
    while (__atomic_exchange_n(&heap_lock, 1, __ATOMIC_ACQUIRE)) {
    }
}

static void unlock(void) { __atomic_store_n(&heap_lock, 0, __ATOMIC_RELEASE); }

static uint32_t grow_to(uint32_t need) {
#if defined(__wasm__)
    uint32_t have = (uint32_t)__builtin_wasm_memory_size(0) * PAGE;
    if (need > have) {
        uint32_t pages = (need - have + PAGE - 1) / PAGE;
        if (__builtin_wasm_memory_grow(0, pages) == (size_t)-1) return 0;
    }
#endif
    return 1;
}

void rt_heap_init(uint32_t start) {
    heap_top = (start + PAGE - 1) & ~(PAGE - 1);
    heap_end = heap_top;
}

static uint32_t bump(uint32_t n) {
    n = (n + 15) & ~15u;
    if (heap_top + n < heap_top) return 0;
    if (heap_top + n > heap_end) {
        uint32_t ne = (heap_top + n + PAGE * 16 - 1) & ~(PAGE * 16 - 1);
        if (!grow_to(ne)) return 0;
        heap_end = ne;
    }
    uint32_t p = heap_top;
    heap_top += n;
    return p;
}

static int class_of(uint32_t n) {
    uint32_t need = n + HDR;
    int k = 0;
    while ((1u << (k + MIN_SHIFT)) < need) k++;
    return k;
}

static void set_hdr(uint32_t block, uint32_t user, uint32_t size_or_class, uint32_t is_big) {
    ST32(user - 8, size_or_class | (is_big ? 0x80000000u : 0));
    ST32(user - 4, MAGIC | (user - block));
}

uint32_t rt_malloc(uint32_t n) {
    if (n == 0) n = 1;
    lock();
    int k = class_of(n);
    uint32_t block;
    if (k < NCLASS) {
        block = free_heads[k];
        if (block) {
            free_heads[k] = LD32(block);
        } else {
            block = bump(1u << (k + MIN_SHIFT));
        }
        if (!block) { unlock(); return 0; }
        set_hdr(block, block + HDR, (uint32_t)k, 0);
        unlock();
        return block + HDR;
    }
    uint32_t total = (n + HDR + PAGE - 1) & ~(PAGE - 1);
    uint32_t prev = 0, cur = big_free;
    block = 0;
    while (cur) {
        uint32_t sz = LD32(cur + 4);
        if (sz >= total && sz - total < PAGE * 16) {
            uint32_t next = LD32(cur);
            if (prev) ST32(prev, next); else big_free = next;
            block = cur;
            total = sz;
            break;
        }
        prev = cur;
        cur = LD32(cur);
    }
    if (!block) block = bump(total);
    if (!block) { unlock(); return 0; }
    ST32(block + 4, total);
    set_hdr(block, block + 16, total, 1);
    unlock();
    return block + 16;
}

static uint32_t block_of(uint32_t p, uint32_t *size, int *big, int *k) {
    uint32_t w0 = LD32(p - 8), w1 = LD32(p - 4);
    if ((w1 & 0xffff8000u) != MAGIC) rt_fatal("heap: bad free 0x%08x\n", p);
    uint32_t block = p - (w1 & 0x7fffu);
    if (w0 & 0x80000000u) {
        *big = 1;
        *size = w0 & 0x7fffffffu;
        *k = -1;
    } else {
        *big = 0;
        *k = (int)w0;
        *size = 1u << (w0 + MIN_SHIFT);
    }
    return block;
}

void rt_free(uint32_t p) {
    if (!p) return;
    uint32_t size;
    int big, k;
    uint32_t block = block_of(p, &size, &big, &k);
    lock();
    ST32(p - 4, 0);
    if (big) {
        ST32(block + 4, size);
        ST32(block, big_free);
        big_free = block;
    } else {
        ST32(block, free_heads[k]);
        free_heads[k] = block;
    }
    unlock();
}

uint32_t rt_usable(uint32_t p) {
    if (!p) return 0;
    uint32_t size;
    int big, k;
    uint32_t block = block_of(p, &size, &big, &k);
    return block + size - p;
}

uint32_t rt_calloc(uint32_t n, uint32_t m) {
    uint64_t t = (uint64_t)n * m;
    if (t > 0x7fffffffu) return 0;
    uint32_t p = rt_malloc((uint32_t)t);
    if (p) rt_memset(HP(p), 0, (uint32_t)t);
    return p;
}

uint32_t rt_realloc(uint32_t p, uint32_t n) {
    if (!p) return rt_malloc(n);
    if (!n) { rt_free(p); return 0; }
    uint32_t have = rt_usable(p);
    if (n <= have) return p;
    uint32_t q = rt_malloc(n);
    if (!q) return 0;
    rt_memcpy(HP(q), HP(p), have);
    rt_free(p);
    return q;
}

uint32_t rt_memalign(uint32_t align, uint32_t n) {
    if (align <= 8) return rt_malloc(n);
    if (align & (align - 1)) return 0;
    uint32_t raw = rt_malloc(n + align + 16);
    if (!raw) return 0;
    uint32_t user = (raw + 16 + align - 1) & ~(align - 1);
    if (user == raw) return raw;
    uint32_t size;
    int big, k;
    uint32_t block = block_of(raw, &size, &big, &k);
    if (user - block > 0x7fffu) rt_fatal("memalign: alignment %u too large\n", align);
    ST32(raw - 4, 0);
    set_hdr(block, user, big ? size : (uint32_t)k, (uint32_t)big);
    return user;
}

uint32_t rt_strdup(const char *s) {
    uint32_t n = rt_strlen(s) + 1;
    uint32_t p = rt_malloc(n);
    if (p) rt_memcpy(HP(p), s, n);
    return p;
}
