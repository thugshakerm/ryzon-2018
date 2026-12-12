#include "rt.h"

#define H(name) void H_##name(Cpu *c)
#define MAX_NODES 32768u
#define MAX_FDS 1024u
#define HASH_SIZE 65536u
#define FILE_SIZE 84u
#define FILE_MAGIC 0x454c4946u
#define DIR_MAGIC 0x52494444u
#define PATH_MAX_LEN 1024u

enum { N_FREE, N_FILE, N_DIR, N_RAND };
enum { E_NOENT = 2, E_BADF = 9, E_ACCES = 13, E_EXIST = 17, E_NOTDIR = 20, E_ISDIR = 21, E_INVAL = 22, E_MFILE = 24, E_NOTEMPTY = 39, E_SPIPE = 29, E_NOSYS = 38 };

typedef struct {
    uint32_t kind;
    uint32_t path;
    uint32_t hash_next;
    uint32_t lhash_next;
    uint32_t data, size, cap;
    uint32_t lazy;
    uint32_t mtime;
} Node;

typedef struct {
    uint32_t node;
    uint32_t pos;
    uint32_t flags;
} Fd;

static Node nodes[MAX_NODES];
static uint32_t node_count = 1;
static uint32_t buckets[HASH_SIZE];
static uint32_t lbuckets[HASH_SIZE];
static Fd fds[MAX_FDS];
static volatile uint32_t vfs_lock_word;
static char cwd[PATH_MAX_LEN] = "/";
extern uint32_t rt_sF;

int rt_net_is(uint32_t fd);
int32_t rt_net_read(Cpu *c, uint32_t fd, uint32_t buf, uint32_t len);
int32_t rt_net_write(Cpu *c, uint32_t fd, uint32_t buf, uint32_t len);
void rt_net_close(uint32_t fd);
uint32_t rt_net_fcntl(uint32_t fd, uint32_t cmd, uint32_t arg);
uint32_t rt_net_ioctl(Cpu *c, uint32_t fd, uint32_t req, uint32_t arg);

WASM_IMPORT(js_fs_load) uint32_t js_fs_load(const char *path, uint32_t dest, uint32_t size);
WASM_IMPORT(js_random) void js_random(uint32_t dest, uint32_t len);

static void vlock(void) {
    while (__atomic_exchange_n(&vfs_lock_word, 1, __ATOMIC_ACQUIRE)) {
    }
}

static void vunlock(void) { __atomic_store_n(&vfs_lock_word, 0, __ATOMIC_RELEASE); }

static uint32_t hash(const char *s) {
    uint32_t h = 2166136261u;
    while (*s) h = (h ^ (uint8_t)*s++) * 16777619u;
    return h & (HASH_SIZE - 1);
}

static uint8_t lower(uint8_t ch) { return ch >= 'A' && ch <= 'Z' ? (uint8_t)(ch + 32) : ch; }

static uint32_t lhash(const char *s) {
    uint32_t h = 2166136261u;
    while (*s) h = (h ^ lower((uint8_t)*s++)) * 16777619u;
    return h & (HASH_SIZE - 1);
}

static int same_ci(const char *a, const char *b) {
    while (*a && lower((uint8_t)*a) == lower((uint8_t)*b)) a++, b++;
    return !*a && !*b;
}

static void normalize(const char *in, char *out) {
    char tmp[PATH_MAX_LEN];
    uint32_t n = 0;
    if (in[0] != '/') {
        for (const char *p = cwd; *p && n < PATH_MAX_LEN - 2; p++) tmp[n++] = *p;
        tmp[n++] = '/';
    }
    for (const char *p = in; *p && n < PATH_MAX_LEN - 1; p++) tmp[n++] = *p;
    tmp[n] = 0;
    uint32_t o = 0;
    uint32_t marks[128];
    uint32_t depth = 0;
    out[o++] = '/';
    const char *p = tmp;
    while (*p) {
        while (*p == '/') p++;
        if (!*p) break;
        const char *s = p;
        while (*p && *p != '/') p++;
        uint32_t len = (uint32_t)(p - s);
        if (len == 1 && s[0] == '.') continue;
        if (len == 2 && s[0] == '.' && s[1] == '.') {
            if (depth) o = marks[--depth];
            continue;
        }
        if (depth < 128) marks[depth++] = o;
        if (o > 1) out[o++] = '/';
        for (uint32_t i = 0; i < len && o < PATH_MAX_LEN - 1; i++) out[o++] = s[i];
    }
    if (depth && o > 1 && out[o - 1] == '/') o--;
    out[o] = 0;
    if (depth == 0) out[1] = 0;
}

static uint32_t lookup(const char *path) {
    for (uint32_t i = buckets[hash(path)]; i; i = nodes[i].hash_next)
        if (nodes[i].kind != N_FREE && !rt_strcmp(STR(nodes[i].path), path)) return i;
    return 0;
}

static uint32_t lookup_ci(const char *path) {
    for (uint32_t i = lbuckets[lhash(path)]; i; i = nodes[i].lhash_next)
        if (nodes[i].kind != N_FREE && same_ci(STR(nodes[i].path), path)) return i;
    return 0;
}

static void parent_of(const char *path, char *out) {
    uint32_t n = rt_strlen(path);
    while (n > 1 && path[n - 1] != '/') n--;
    if (n > 1) n--;
    rt_memcpy(out, path, n);
    out[n] = 0;
}

static uint32_t create(const char *path, uint32_t kind) {
    uint32_t i = lookup(path);
    if (i) return i;
    if (rt_strcmp(path, "/")) {
        char parent[PATH_MAX_LEN];
        parent_of(path, parent);
        if (!lookup(parent)) create(parent, N_DIR);
    }
    if (node_count >= MAX_NODES) rt_fatal("vfs: out of nodes\n");
    i = node_count++;
    Node *n = &nodes[i];
    n->kind = kind;
    n->path = rt_strdup(path);
    n->data = n->size = n->cap = n->lazy = 0;
    n->mtime = (uint32_t)(js_wall_ms() / 1000.0);
    uint32_t h = hash(path);
    n->hash_next = buckets[h];
    buckets[h] = i;
    uint32_t lh = lhash(path);
    n->lhash_next = lbuckets[lh];
    lbuckets[lh] = i;
    return i;
}

static int has_children(const char *path) {
    uint32_t n = rt_strlen(path);
    for (uint32_t i = 1; i < node_count; i++) {
        if (nodes[i].kind == N_FREE) continue;
        const char *p = STR(nodes[i].path);
        if (!rt_strncmp(p, path, n) && p[n] == '/' && p[n + 1]) return 1;
        if (n == 1 && p[0] == '/' && p[1]) return 1;
    }
    return 0;
}

static void ensure_loaded(Node *n) {
    if (!n->lazy) return;
    uint32_t size = n->size;
    uint32_t p = rt_malloc(size ? size : 1);
    if (!js_fs_load(STR(n->path), p, size)) rt_log("vfs: could not load %s\n", STR(n->path));
    n->data = p;
    n->cap = size;
    n->lazy = 0;
}

static void reserve(Node *n, uint32_t size) {
    ensure_loaded(n);
    if (size <= n->cap) return;
    uint32_t cap = n->cap ? n->cap : 256;
    while (cap < size) cap *= 2;
    n->data = rt_realloc(n->data, cap);
    rt_memset(HP(n->data + n->cap), 0, cap - n->cap);
    n->cap = cap;
}

WASM_EXPORT(rt_vfs_add) void rt_vfs_add(uint32_t path, uint32_t size, uint32_t is_dir) {
    char norm[PATH_MAX_LEN];
    normalize(STR(path), norm);
    vlock();
    uint32_t i = create(norm, is_dir ? N_DIR : N_FILE);
    if (!is_dir) {
        nodes[i].size = size;
        nodes[i].lazy = 1;
    }
    vunlock();
}

static uint32_t resolve(Cpu *c, uint32_t path, char *norm) {
    if (!path) {
        rt_set_errno(c, E_INVAL);
        return 0;
    }
    normalize(STR(path), norm);
    uint32_t i = lookup(norm);
    if (!i) {
        i = lookup_ci(norm);
        if (i) rt_memcpy(norm, STR(nodes[i].path), rt_strlen(STR(nodes[i].path)) + 1);
    }
    return i;
}

static uint32_t fd_alloc(uint32_t node, uint32_t flags) {
    for (uint32_t i = 3; i < 512; i++) {
        if (!fds[i].node) {
            fds[i].node = node;
            fds[i].pos = 0;
            fds[i].flags = flags;
            return i;
        }
    }
    return 0;
}

static Fd *fd_get(uint32_t fd) { return fd > 2 && fd < MAX_FDS && fds[fd].node ? &fds[fd] : 0; }

static int32_t vfs_open(Cpu *c, uint32_t path, uint32_t flags) {
    char norm[PATH_MAX_LEN];
    vlock();
    uint32_t i = resolve(c, path, norm);
    uint32_t acc = flags & 3u;
    if (!i && (!rt_strcmp(norm, "/dev/urandom") || !rt_strcmp(norm, "/dev/random"))) i = create(norm, N_RAND);
    if (!i) {
        if (!(flags & 0100u)) {
            vunlock();
            rt_set_errno(c, E_NOENT);
            return -1;
        }
        char parent[PATH_MAX_LEN];
        parent_of(norm, parent);
        uint32_t pi = lookup(parent);
        if (!pi || nodes[pi].kind != N_DIR) {
            vunlock();
            rt_set_errno(c, pi ? E_NOTDIR : E_NOENT);
            return -1;
        }
        i = create(norm, N_FILE);
    } else if ((flags & 0100u) && (flags & 0200u)) {
        vunlock();
        rt_set_errno(c, E_EXIST);
        return -1;
    }
    Node *n = &nodes[i];
    if (n->kind == N_DIR && acc != 0) {
        vunlock();
        rt_set_errno(c, E_ISDIR);
        return -1;
    }
    if ((flags & 01000u) && n->kind == N_FILE) {
        ensure_loaded(n);
        n->size = 0;
    }
    uint32_t fd = fd_alloc(i, flags);
    vunlock();
    if (!fd) {
        rt_set_errno(c, E_MFILE);
        return -1;
    }
    return (int32_t)fd;
}

static int32_t vfs_read(Cpu *c, uint32_t fd, uint32_t buf, uint32_t len) {
    if (fd == 0) return 0;
    Fd *f = fd_get(fd);
    if (!f) {
        rt_set_errno(c, E_BADF);
        return -1;
    }
    vlock();
    Node *n = &nodes[f->node];
    if (n->kind == N_DIR) {
        vunlock();
        rt_set_errno(c, E_ISDIR);
        return -1;
    }
    if (n->kind == N_RAND) {
        vunlock();
        js_random(buf, len);
        return (int32_t)len;
    }
    ensure_loaded(n);
    uint32_t avail = f->pos < n->size ? n->size - f->pos : 0;
    if (len > avail) len = avail;
    rt_memcpy(HP(buf), HP(n->data + f->pos), len);
    f->pos += len;
    vunlock();
    return (int32_t)len;
}

static int32_t vfs_write(Cpu *c, uint32_t fd, const void *src, uint32_t len) {
    if (fd == 1 || fd == 2) {
        js_write((int)fd, (const char *)src, len);
        return (int32_t)len;
    }
    Fd *f = fd_get(fd);
    if (!f || (f->flags & 3u) == 0) {
        rt_set_errno(c, E_BADF);
        return -1;
    }
    vlock();
    Node *n = &nodes[f->node];
    ensure_loaded(n);
    if (f->flags & 02000u) f->pos = n->size;
    reserve(n, f->pos + len);
    rt_memcpy(HP(n->data + f->pos), src, len);
    f->pos += len;
    if (f->pos > n->size) n->size = f->pos;
    n->mtime = (uint32_t)(js_wall_ms() / 1000.0);
    vunlock();
    return (int32_t)len;
}

static int64_t vfs_seek(Cpu *c, uint32_t fd, int64_t off, uint32_t whence) {
    Fd *f = fd_get(fd);
    if (!f) {
        rt_set_errno(c, fd <= 2 ? E_SPIPE : E_BADF);
        return -1;
    }
    Node *n = &nodes[f->node];
    int64_t base = whence == 0 ? 0 : whence == 1 ? (int64_t)f->pos : (int64_t)n->size;
    int64_t p = base + off;
    if (p < 0) {
        rt_set_errno(c, E_INVAL);
        return -1;
    }
    f->pos = (uint32_t)p;
    return p;
}

static void fill_stat(uint32_t st, uint32_t i) {
    Node *n = &nodes[i];
    rt_memset(HP(st), 0, 104);
    ST32(st + 12, i);
    ST32(st + 16, n->kind == N_DIR ? 0040755u : 0100644u);
    ST32(st + 20, 1);
    ST32(st + 24, 10123);
    ST32(st + 28, 10123);
    ST64(st + 48, n->kind == N_DIR ? 4096 : n->size);
    ST32(st + 56, 4096);
    ST64(st + 64, ((uint64_t)n->size + 511) / 512);
    ST32(st + 72, n->mtime);
    ST32(st + 80, n->mtime);
    ST32(st + 88, n->mtime);
    ST64(st + 96, i);
}

static int fd_of(uint32_t f) {
    if (!f) return -1;
    if (f == rt_sF) return 0;
    if (f == rt_sF + FILE_SIZE) return 1;
    if (f == rt_sF + 2 * FILE_SIZE) return 2;
    if (LD32(f) == FILE_MAGIC) return (int)LD32(f + 4);
    return -1;
}

static uint32_t mode_flags(const char *m) {
    uint32_t f = 0;
    int plus = 0;
    for (const char *p = m + 1; *p; p++) if (*p == '+') plus = 1;
    if (m[0] == 'r') f = plus ? 2u : 0u;
    else if (m[0] == 'w') f = (plus ? 2u : 1u) | 0100u | 01000u;
    else if (m[0] == 'a') f = (plus ? 2u : 1u) | 0100u | 02000u;
    return f;
}

static uint32_t file_new(int fd) {
    uint32_t f = rt_calloc(1, FILE_SIZE);
    ST32(f, FILE_MAGIC);
    ST32(f + 4, (uint32_t)fd);
    ST16(f + 12, 0x10u);
    ST16(f + 14, (uint32_t)fd);
    return f;
}

H(open) { int32_t r = vfs_open(c, A0, A1); RET32((uint32_t)r); }
H(close) {
    if (rt_net_is(A0)) { rt_net_close(A0); RET32(0); return; }
    Fd *f = fd_get(A0);
    if (!f) { RET32(A0 <= 2 ? 0 : (rt_set_errno(c, E_BADF), 0xffffffffu)); return; }
    f->node = 0;
    RET32(0);
}
H(read) { RET32((uint32_t)(rt_net_is(A0) ? rt_net_read(c, A0, A1, A2) : vfs_read(c, A0, A1, A2))); }
H(write) { RET32((uint32_t)(rt_net_is(A0) ? rt_net_write(c, A0, A1, A2) : vfs_write(c, A0, PTR(A1), A2))); }
H(writev) {
    uint32_t total = 0;
    for (uint32_t i = 0; i < A2; i++) {
        int32_t r = rt_net_is(A0) ? rt_net_write(c, A0, LD32(A1 + 8 * i), LD32(A1 + 8 * i + 4)) : vfs_write(c, A0, PTR(LD32(A1 + 8 * i)), LD32(A1 + 8 * i + 4));
        if (r < 0) { RET32(0xffffffffu); return; }
        total += (uint32_t)r;
    }
    RET32(total);
}
H(lseek) { RET32((uint32_t)vfs_seek(c, A0, (int32_t)A1, A2)); }

H(ftruncate) {
    Fd *f = fd_get(A0);
    if (!f) { rt_set_errno(c, E_BADF); RET32(0xffffffffu); return; }
    vlock();
    Node *n = &nodes[f->node];
    reserve(n, A1);
    n->size = A1;
    vunlock();
    RET32(0);
}

H(truncate) {
    char norm[PATH_MAX_LEN];
    uint32_t i = resolve(c, A0, norm);
    if (!i) { rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    vlock();
    reserve(&nodes[i], A1);
    nodes[i].size = A1;
    vunlock();
    RET32(0);
}

H(stat) {
    char norm[PATH_MAX_LEN];
    uint32_t i = resolve(c, A0, norm);
    if (!i) { rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    fill_stat(A1, i);
    RET32(0);
}

H(lstat) { H_stat(c); }

H(fstat) {
    if (A0 <= 2 || rt_net_is(A0)) {
        rt_memset(PTR(A1), 0, 104);
        ST32(A1 + 16, rt_net_is(A0) ? 0140777u : 0020620u);
        RET32(0);
        return;
    }
    Fd *f = fd_get(A0);
    if (!f) { rt_set_errno(c, E_BADF); RET32(0xffffffffu); return; }
    fill_stat(A1, f->node);
    RET32(0);
}

H(access) {
    char norm[PATH_MAX_LEN];
    if (!resolve(c, A0, norm)) { rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    RET32(0);
}

H(mkdir) {
    char norm[PATH_MAX_LEN];
    vlock();
    uint32_t i = resolve(c, A0, norm);
    if (i) { vunlock(); rt_set_errno(c, E_EXIST); RET32(0xffffffffu); return; }
    create(norm, N_DIR);
    vunlock();
    RET32(0);
}

static void unlink_node(uint32_t i) {
    Node *n = &nodes[i];
    uint32_t h = hash(STR(n->path));
    uint32_t *link = &buckets[h];
    while (*link && *link != i) link = &nodes[*link].hash_next;
    if (*link) *link = n->hash_next;
    link = &lbuckets[lhash(STR(n->path))];
    while (*link && *link != i) link = &nodes[*link].lhash_next;
    if (*link) *link = n->lhash_next;
    n->kind = N_FREE;
}

H(unlink) {
    char norm[PATH_MAX_LEN];
    vlock();
    uint32_t i = resolve(c, A0, norm);
    if (!i) { vunlock(); rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    if (nodes[i].kind == N_DIR) { vunlock(); rt_set_errno(c, E_ISDIR); RET32(0xffffffffu); return; }
    unlink_node(i);
    vunlock();
    RET32(0);
}

H(rmdir) {
    char norm[PATH_MAX_LEN];
    vlock();
    uint32_t i = resolve(c, A0, norm);
    if (!i) { vunlock(); rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    if (nodes[i].kind != N_DIR) { vunlock(); rt_set_errno(c, E_NOTDIR); RET32(0xffffffffu); return; }
    if (has_children(norm)) { vunlock(); rt_set_errno(c, E_NOTEMPTY); RET32(0xffffffffu); return; }
    unlink_node(i);
    vunlock();
    RET32(0);
}

H(remove) {
    char norm[PATH_MAX_LEN];
    uint32_t i = resolve(c, A0, norm);
    if (i && nodes[i].kind == N_DIR) H_rmdir(c);
    else H_unlink(c);
}

H(rename) {
    char from[PATH_MAX_LEN], to[PATH_MAX_LEN];
    vlock();
    uint32_t i = resolve(c, A0, from);
    if (!i) { vunlock(); rt_set_errno(c, E_NOENT); RET32(0xffffffffu); return; }
    normalize(STR(A1), to);
    uint32_t j = lookup(to);
    if (j) unlink_node(j);
    Node saved = nodes[i];
    unlink_node(i);
    uint32_t k = create(to, saved.kind);
    nodes[k].data = saved.data;
    nodes[k].size = saved.size;
    nodes[k].cap = saved.cap;
    nodes[k].lazy = saved.lazy;
    if (saved.lazy) nodes[k].path = rt_strdup(to);
    for (uint32_t f = 3; f < MAX_FDS; f++) if (fds[f].node == i) fds[f].node = k;
    vunlock();
    RET32(0);
}

H(chmod) { RET32(0); }
H(utime) { RET32(0); }
H(symlink) { rt_set_errno(c, E_NOSYS); RET32(0xffffffffu); }
H(link) { rt_set_errno(c, E_NOSYS); RET32(0xffffffffu); }
H(readlink) { rt_set_errno(c, E_INVAL); RET32(0xffffffffu); }

H(statfs) {
    rt_memset(PTR(A1), 0, 84);
    ST32(A1 + 4, 4096);
    ST64(A1 + 8, 1u << 20);
    ST64(A1 + 16, 1u << 19);
    ST64(A1 + 24, 1u << 19);
    RET32(0);
}

H(chdir) {
    char norm[PATH_MAX_LEN];
    uint32_t i = resolve(c, A0, norm);
    if (!i || nodes[i].kind != N_DIR) { rt_set_errno(c, i ? E_NOTDIR : E_NOENT); RET32(0xffffffffu); return; }
    rt_memcpy(cwd, norm, rt_strlen(norm) + 1);
    RET32(0);
}

H(getcwd) {
    uint32_t n = rt_strlen(cwd);
    if (A1 < n + 1) { rt_set_errno(c, 34); RET32(0); return; }
    rt_memcpy(PTR(A0), cwd, n + 1);
    RET32(A0);
}

H(fcntl) {
    uint32_t cmd = A1;
    if (rt_net_is(A0)) { RET32(rt_net_fcntl(A0, cmd, A2)); return; }
    if (cmd == 3) { Fd *f = fd_get(A0); RET32(f ? f->flags & 03u : 2u); return; }
    RET32(0);
}

H(ioctl) {
    if (rt_net_is(A0)) { RET32(rt_net_ioctl(c, A0, A1, A2)); return; }
    rt_set_errno(c, 25);
    RET32(0xffffffffu);
}

H(opendir) {
    char norm[PATH_MAX_LEN];
    uint32_t i = resolve(c, A0, norm);
    if (!i || nodes[i].kind != N_DIR) { rt_set_errno(c, i ? E_NOTDIR : E_NOENT); RET32(0); return; }
    uint32_t d = rt_calloc(1, 16 + 280);
    ST32(d, DIR_MAGIC);
    ST32(d + 4, i);
    ST32(d + 8, 1);
    RET32(d);
}

H(readdir) {
    uint32_t d = A0;
    if (!d || LD32(d) != DIR_MAGIC) { rt_set_errno(c, E_BADF); RET32(0); return; }
    const char *dir = STR(nodes[LD32(d + 4)].path);
    uint32_t dl = rt_strlen(dir);
    uint32_t at = LD32(d + 8);
    uint32_t ent = d + 16;
    vlock();
    for (; at < node_count; at++) {
        Node *n = &nodes[at];
        if (n->kind == N_FREE) continue;
        const char *p = STR(n->path);
        const char *rest;
        if (dl == 1) {
            if (p[0] != '/' || !p[1]) continue;
            rest = p + 1;
        } else {
            if (rt_strncmp(p, dir, dl) || p[dl] != '/' || !p[dl + 1]) continue;
            rest = p + dl + 1;
        }
        int nested = 0;
        for (const char *q = rest; *q; q++) if (*q == '/') nested = 1;
        if (nested) continue;
        uint32_t len = rt_strlen(rest);
        if (len > 255) len = 255;
        rt_memset(PTR(ent), 0, 280);
        ST64(ent, at);
        ST64(ent + 8, at + 1);
        ST16(ent + 16, 280);
        ST8(ent + 18, n->kind == N_DIR ? 4 : 8);
        rt_memcpy(PTR(ent + 19), rest, len);
        ST32(d + 8, at + 1);
        vunlock();
        RET32(ent);
        return;
    }
    ST32(d + 8, at);
    vunlock();
    RET32(0);
}

H(closedir) { if (A0) rt_free(A0); RET32(0); }

H(fopen) {
    int32_t fd = vfs_open(c, A0, mode_flags(STR(A1)));
    if (fd < 0) { RET32(0); return; }
    RET32(file_new(fd));
}

H(freopen) {
    int32_t fd = vfs_open(c, A0, mode_flags(STR(A1)));
    if (fd < 0) { RET32(0); return; }
    ST32(A2, FILE_MAGIC);
    ST32(A2 + 4, (uint32_t)fd);
    ST32(A2 + 8, 0);
    ST32(A2 + 16, 0);
    ST16(A2 + 12, 0x10u);
    ST16(A2 + 14, (uint32_t)fd);
    RET32(A2);
}

H(fdopen) { RET32(file_new((int)A0)); }

H(fclose) {
    int fd = fd_of(A0);
    if (fd > 2) {
        Fd *f = fd_get((uint32_t)fd);
        if (f) f->node = 0;
        ST32(A0, 0);
        rt_free(A0);
    }
    RET32(0);
}

int32_t file_getc(Cpu *c, uint32_t f) {
    int fd = fd_of(f);
    if (fd < 0) return -1;
    if (fd > 2 && LD32(f + 16)) {
        uint32_t v = LD32(f + 16) - 1;
        ST32(f + 16, 0);
        return (int32_t)v;
    }
    uint8_t ch;
    uint32_t tmp = rt_malloc(1);
    int32_t r = vfs_read(c, (uint32_t)fd, tmp, 1);
    ch = (uint8_t)LD8(tmp);
    rt_free(tmp);
    if (r <= 0) {
        if (fd > 2) ST32(f + 8, LD32(f + 8) | 1u);
        return -1;
    }
    return ch;
}

H(fread) {
    int fd = fd_of(A3);
    uint32_t total = A1 * A2;
    if (fd < 0 || !total) { RET32(0); return; }
    uint32_t got = 0;
    if (fd > 2 && LD32(A3 + 16)) {
        ST8(A0, LD32(A3 + 16) - 1);
        ST32(A3 + 16, 0);
        got = 1;
    }
    int32_t r = vfs_read(c, (uint32_t)fd, A0 + got, total - got);
    if (r > 0) got += (uint32_t)r;
    if (got < total && fd > 2) ST32(A3 + 8, LD32(A3 + 8) | 1u);
    RET32(got / A1);
}

H(fwrite) {
    int fd = fd_of(A3);
    if (fd < 0 || !A1) { RET32(0); return; }
    int32_t r = vfs_write(c, (uint32_t)fd, PTR(A0), A1 * A2);
    RET32(r < 0 ? 0 : (uint32_t)r / A1);
}

H(fputs) {
    int fd = fd_of(A1);
    int32_t r = fd < 0 ? -1 : vfs_write(c, (uint32_t)fd, STR(A0), rt_strlen(STR(A0)));
    RET32(r < 0 ? 0xffffffffu : 1u);
}

H(putc) {
    char ch = (char)A0;
    int fd = fd_of(A1);
    int32_t r = fd < 0 ? -1 : vfs_write(c, (uint32_t)fd, &ch, 1);
    RET32(r < 0 ? 0xffffffffu : (A0 & 0xffu));
}

H(fputc) { H_putc(c); }
H(getc) { RET32((uint32_t)file_getc(c, A0)); }
H(fgetc) { H_getc(c); }

H(ungetc) {
    if (A0 == 0xffffffffu || fd_of(A1) <= 2) { RET32(0xffffffffu); return; }
    ST32(A1 + 16, (A0 & 0xffu) + 1);
    ST32(A1 + 8, LD32(A1 + 8) & ~1u);
    RET32(A0 & 0xffu);
}

H(fgets) {
    uint32_t buf = A0, n = A1, f = A2;
    if (!n) { RET32(0); return; }
    uint32_t i = 0;
    while (i + 1 < n) {
        int32_t ch = file_getc(c, f);
        if (ch < 0) break;
        ST8(buf + i++, (uint32_t)ch);
        if (ch == '\n') break;
    }
    ST8(buf + i, 0);
    RET32(i ? buf : 0);
}

H(fseek) {
    int fd = fd_of(A0);
    if (fd <= 2) { RET32(0xffffffffu); return; }
    ST32(A0 + 16, 0);
    ST32(A0 + 8, LD32(A0 + 8) & ~1u);
    RET32(vfs_seek(c, (uint32_t)fd, (int32_t)A1, A2) < 0 ? 0xffffffffu : 0u);
}

H(ftell) {
    int fd = fd_of(A0);
    Fd *f = fd > 2 ? fd_get((uint32_t)fd) : 0;
    if (!f) { RET32(0xffffffffu); return; }
    RET32(f->pos - (LD32(A0 + 16) ? 1u : 0u));
}

H(feof) { int fd = fd_of(A0); RET32(fd > 2 ? LD32(A0 + 8) & 1u : 0u); }
H(ferror) { RET32(0); }
H(clearerr) { if (fd_of(A0) > 2) ST32(A0 + 8, 0); }
H(fflush) { RET32(0); }
H(setvbuf) { RET32(0); }
H(fileno) { RET32((uint32_t)fd_of(A0)); }

int rt_file_fd(uint32_t f) { return fd_of(f); }

void rt_fd_write(Cpu *c, int fd, const char *s, uint32_t n) {
    if (fd >= 0) vfs_write(c, (uint32_t)fd, s, n);
}

H(mmap) {
    uint32_t len = A1, flags = A3, fd = argw(c, 4), off = argw(c, 5);
    uint32_t p = rt_memalign(4096, len);
    if (!p) { rt_set_errno(c, 12); RET32(0xffffffffu); return; }
    rt_memset(PTR(p), 0, len);
    if (!(flags & 0x20u)) {
        Fd *f = fd_get(fd);
        if (!f) { rt_free(p); rt_set_errno(c, E_BADF); RET32(0xffffffffu); return; }
        vlock();
        Node *n = &nodes[f->node];
        ensure_loaded(n);
        uint32_t avail = off < n->size ? n->size - off : 0;
        rt_memcpy(PTR(p), HP(n->data + off), len < avail ? len : avail);
        vunlock();
    }
    RET32(p);
}

H(munmap) { if (A0) rt_free(A0); RET32(0); }
