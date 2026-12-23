#include "rt.h"

#define H(name) void H_##name(Cpu *c)
#define NET_FD_BASE 512u
#define NET_MAX 256u
#define RING_SIZE (512u << 10)
#define MAX_HOSTS 1024u
#define FAKE_NET 0x0a000000u

enum { S_FREE, S_NEW, S_CONNECTING, S_CONNECTED, S_FAILED, S_CLOSED, S_BOUND };
enum { T_TCP = 1, T_UDP = 2 };
enum { U_FREE, U_OPEN, U_CLOSING };
enum { E_AGAIN = 11, E_BADF = 9, E_INVAL = 22, E_NOTSOCK = 88, E_INPROGRESS = 115, E_ISCONN = 106, E_NOTCONN = 107, E_CONNREFUSED = 111, E_CONNRESET = 104, E_AFNOSUPPORT = 97, E_TIMEDOUT = 110 };

typedef struct {
    uint32_t used;
    uint32_t type;
    uint32_t state;
    uint32_t err;
    uint32_t nonblock;
    uint32_t ring;
    uint32_t head;
    uint32_t tail;
    uint32_t local_port;
    uint32_t peer_ip;
    uint32_t peer_port;
    uint32_t eof;
    uint32_t gen;
} Sock;

typedef struct {
    uint32_t ip;
    uint32_t name;
} Host;

static Sock socks[NET_MAX];
static Host hosts[MAX_HOSTS];
static uint32_t host_count;
static uint32_t net_seq;
static uint32_t next_gen;
static uint32_t next_port = 40000;
static volatile uint32_t net_lock_word;

WASM_IMPORT(js_net) uint32_t js_net(uint32_t op, uint32_t sock, uint32_t a, uint32_t b, uint32_t c, uint32_t d);

static void nlock(void) { while (__atomic_exchange_n(&net_lock_word, 1, __ATOMIC_ACQUIRE)) { } }
static void nunlock(void) { __atomic_store_n(&net_lock_word, 0, __ATOMIC_RELEASE); }

static uint32_t bswap16(uint32_t v) { return ((v & 0xff) << 8) | ((v >> 8) & 0xff); }
static uint32_t bswap32(uint32_t v) { return (v >> 24) | ((v >> 8) & 0xff00u) | ((v << 8) & 0xff0000u) | (v << 24); }

static int is_net_fd(uint32_t fd) { return fd >= NET_FD_BASE && fd < NET_FD_BASE + NET_MAX && __atomic_load_n(&socks[fd - NET_FD_BASE].used, __ATOMIC_ACQUIRE) == U_OPEN; }

int rt_net_is(uint32_t fd) { return is_net_fd(fd); }

static Sock *sock_of(Cpu *c, uint32_t fd) {
    if (!is_net_fd(fd)) {
        rt_set_errno(c, fd >= NET_FD_BASE ? E_BADF : E_NOTSOCK);
        return 0;
    }
    return &socks[fd - NET_FD_BASE];
}

static uint32_t parse_ipv4(const char *s, uint32_t *out) {
    uint32_t v = 0, parts = 0, cur = 0, digits = 0;
    for (;; s++) {
        if (*s >= '0' && *s <= '9') {
            cur = cur * 10 + (uint32_t)(*s - '0');
            if (cur > 255 || ++digits > 3) return 0;
        } else if (*s == '.' || !*s) {
            if (!digits || parts == 4) return 0;
            v = (v << 8) | cur;
            parts++;
            cur = digits = 0;
            if (!*s) break;
        } else {
            return 0;
        }
    }
    if (parts != 4) return 0;
    *out = v;
    return 1;
}

static uint32_t host_ip(const char *name) {
    uint32_t ip;
    if (parse_ipv4(name, &ip)) return ip;
    nlock();
    for (uint32_t i = 0; i < host_count; i++) {
        if (!rt_strcmp(STR(hosts[i].name), name)) {
            nunlock();
            return hosts[i].ip;
        }
    }
    if (host_count >= MAX_HOSTS) {
        nunlock();
        return 0;
    }
    ip = FAKE_NET | (host_count + 1);
    hosts[host_count].ip = ip;
    hosts[host_count].name = rt_strdup(name);
    host_count++;
    nunlock();
    return ip;
}

static uint32_t host_name(uint32_t ip, char *buf) {
    for (uint32_t i = 0; i < host_count; i++) {
        if (hosts[i].ip == ip) {
            const char *n = STR(hosts[i].name);
            uint32_t len = rt_strlen(n);
            rt_memcpy(buf, n, len + 1);
            return len;
        }
    }
    return rt_snprintf(buf, 64, "%u.%u.%u.%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255);
}

static uint32_t ring_used(Sock *s) {
    return __atomic_load_n(&s->tail, __ATOMIC_ACQUIRE) - s->head;
}

static void ring_read(Sock *s, uint32_t dst, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) ST8(dst + i, LD8(s->ring + ((s->head + i) & (RING_SIZE - 1))));
    __atomic_store_n(&s->head, s->head + n, __ATOMIC_RELEASE);
}

static void ring_peek(Sock *s, uint32_t at, uint8_t *dst, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) dst[i] = (uint8_t)LD8(s->ring + ((s->head + at + i) & (RING_SIZE - 1)));
}

static int wait_until(int (*ready)(Sock *), Sock *s, int64_t timeout_ms) {
    double end = timeout_ms < 0 ? 0 : js_now_ms() + (double)timeout_ms;
    for (;;) {
        uint32_t seq = __atomic_load_n(&net_seq, __ATOMIC_ACQUIRE);
        if (ready(s)) return 1;
        int64_t left = -1;
        if (timeout_ms >= 0) {
            double l = end - js_now_ms();
            if (l <= 0) return 0;
            left = (int64_t)(l * 1e6);
        }
        rt_wait(&net_seq, seq, left);
    }
}

static int readable(Sock *s) { return ring_used(s) > 0 || s->state == S_FAILED || s->state == S_CLOSED || s->eof; }
static int connected_or_failed(Sock *s) { return s->state != S_CONNECTING; }

static void open_remote(Sock *s, uint32_t idx) {
    char name[256];
    host_name(s->peer_ip, name);
    s->state = s->type == T_TCP ? S_CONNECTING : S_CONNECTED;
    s->gen = __atomic_add_fetch(&next_gen, 1, __ATOMIC_RELAXED);
    js_net(1, idx, s->type, (uint32_t)(uintptr_t)name, s->peer_port, (uint32_t)(uintptr_t)s);
}

H(socket) {
    uint32_t domain = A0, type = A1 & 0xf;
    if (domain != 2) { rt_set_errno(c, E_AFNOSUPPORT); RET32(0xffffffffu); return; }
    nlock();
    for (uint32_t i = 0; i < NET_MAX; i++) {
        if (__atomic_load_n(&socks[i].used, __ATOMIC_ACQUIRE) == U_FREE) {
            Sock *s = &socks[i];
            uint32_t ring = s->ring;
            rt_memset(s, 0, sizeof *s);
            s->ring = ring;
            s->used = U_OPEN;
            s->type = type == 2 ? T_UDP : T_TCP;
            s->state = S_NEW;
            s->nonblock = (A1 & 04000u) ? 1 : 0;
            if (!s->ring) s->ring = rt_malloc(RING_SIZE);
            nunlock();
            RET32(NET_FD_BASE + i);
            return;
        }
    }
    nunlock();
    rt_set_errno(c, 24);
    RET32(0xffffffffu);
}

static void read_sockaddr(uint32_t sa, uint32_t *ip, uint32_t *port) {
    *port = bswap16(LD16(sa + 2));
    *ip = bswap32(LD32(sa + 4));
}

static void write_sockaddr(uint32_t sa, uint32_t lenp, uint32_t ip, uint32_t port) {
    if (!sa) return;
    uint32_t len = lenp ? LD32(lenp) : 16;
    uint8_t tmp[16];
    rt_memset(tmp, 0, 16);
    tmp[0] = 2;
    tmp[2] = (uint8_t)(port >> 8);
    tmp[3] = (uint8_t)port;
    tmp[4] = (uint8_t)(ip >> 24);
    tmp[5] = (uint8_t)(ip >> 16);
    tmp[6] = (uint8_t)(ip >> 8);
    tmp[7] = (uint8_t)ip;
    rt_memcpy(HP(sa), tmp, len < 16 ? len : 16);
    if (lenp) ST32(lenp, 16);
}

H(connect) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    if (s->state == S_CONNECTED) { rt_set_errno(c, E_ISCONN); RET32(0xffffffffu); return; }
    if (s->state == S_CONNECTING) { rt_set_errno(c, 114); RET32(0xffffffffu); return; }
    read_sockaddr(A1, &s->peer_ip, &s->peer_port);
    if (!s->local_port) s->local_port = __atomic_fetch_add(&next_port, 1, __ATOMIC_RELAXED);
    open_remote(s, A0 - NET_FD_BASE);
    if (s->type == T_UDP) { RET32(0); return; }
    if (s->nonblock) { rt_set_errno(c, E_INPROGRESS); RET32(0xffffffffu); return; }
    wait_until(connected_or_failed, s, -1);
    if (s->state != S_CONNECTED) { rt_set_errno(c, s->err ? s->err : E_CONNREFUSED); RET32(0xffffffffu); return; }
    RET32(0);
}

H(bind) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    uint32_t ip, port;
    read_sockaddr(A1, &ip, &port);
    s->local_port = port ? port : __atomic_fetch_add(&next_port, 1, __ATOMIC_RELAXED);
    if (s->state == S_NEW) s->state = S_BOUND;
    RET32(0);
}

H(listen) { rt_set_errno(c, 95); RET32(0xffffffffu); }
H(accept) { rt_set_errno(c, E_AGAIN); RET32(0xffffffffu); }

static int32_t sock_send(Cpu *c, Sock *s, uint32_t idx, uint32_t buf, uint32_t len, uint32_t to) {
    if (s->type == T_UDP) {
        if (to) {
            uint32_t ip, port;
            read_sockaddr(to, &ip, &port);
            if (s->state != S_CONNECTED || ip != s->peer_ip || port != s->peer_port) {
                if (s->state == S_CONNECTED) js_net(3, idx, s->gen, 0, 0, 0);
                s->peer_ip = ip;
                s->peer_port = port;
                if (!s->local_port) s->local_port = __atomic_fetch_add(&next_port, 1, __ATOMIC_RELAXED);
                open_remote(s, idx);
            }
        }
        if (s->state != S_CONNECTED) { rt_set_errno(c, E_NOTCONN); return -1; }
        js_net(2, idx, buf, len, s->gen, 0);
        return (int32_t)len;
    }
    if (s->state == S_CONNECTING) {
        if (s->nonblock) { rt_set_errno(c, E_AGAIN); return -1; }
        wait_until(connected_or_failed, s, -1);
    }
    if (s->state != S_CONNECTED) { rt_set_errno(c, s->state == S_CLOSED ? 32 : (s->err ? s->err : E_NOTCONN)); return -1; }
    js_net(2, idx, buf, len, s->gen, 0);
    return (int32_t)len;
}

static int32_t sock_recv(Cpu *c, Sock *s, uint32_t buf, uint32_t len, uint32_t flags, uint32_t from, uint32_t fromlen) {
    int nb = s->nonblock || (flags & 0x40u);
    if (!readable(s)) {
        if (nb) { rt_set_errno(c, E_AGAIN); return -1; }
        wait_until(readable, s, -1);
    }
    uint32_t avail = ring_used(s);
    if (!avail) {
        if (s->state == S_FAILED) { rt_set_errno(c, s->err ? s->err : E_CONNRESET); return -1; }
        return 0;
    }
    if (s->type == T_UDP) {
        uint8_t h[10];
        ring_peek(s, 0, h, 10);
        uint32_t dlen = (uint32_t)h[0] | ((uint32_t)h[1] << 8);
        uint32_t ip = ((uint32_t)h[2] << 24) | ((uint32_t)h[3] << 16) | ((uint32_t)h[4] << 8) | h[5];
        uint32_t port = ((uint32_t)h[6] << 8) | h[7];
        __atomic_store_n(&s->head, s->head + 10, __ATOMIC_RELEASE);
        uint32_t n = dlen < len ? dlen : len;
        ring_read(s, buf, n);
        if (dlen > n) __atomic_store_n(&s->head, s->head + (dlen - n), __ATOMIC_RELEASE);
        write_sockaddr(from, fromlen, ip, port);
        return (int32_t)n;
    }
    uint32_t n = avail < len ? avail : len;
    if (flags & 0x2u) {
        uint8_t tmp[256];
        uint32_t k = n < 256 ? n : 256;
        ring_peek(s, 0, tmp, k);
        rt_memcpy(HP(buf), tmp, k);
        return (int32_t)k;
    }
    ring_read(s, buf, n);
    if (from) write_sockaddr(from, fromlen, s->peer_ip, s->peer_port);
    return (int32_t)n;
}

H(send) { Sock *s = sock_of(c, A0); RET32(s ? (uint32_t)sock_send(c, s, A0 - NET_FD_BASE, A1, A2, 0) : 0xffffffffu); }
H(sendto) { Sock *s = sock_of(c, A0); RET32(s ? (uint32_t)sock_send(c, s, A0 - NET_FD_BASE, A1, A2, argw(c, 4)) : 0xffffffffu); }
H(recv) { Sock *s = sock_of(c, A0); RET32(s ? (uint32_t)sock_recv(c, s, A1, A2, A3, 0, 0) : 0xffffffffu); }
H(recvfrom) { Sock *s = sock_of(c, A0); RET32(s ? (uint32_t)sock_recv(c, s, A1, A2, A3, argw(c, 4), argw(c, 5)) : 0xffffffffu); }

H(recvmsg) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    uint32_t msg = A1;
    uint32_t iov = LD32(msg + 8), iovlen = LD32(msg + 12);
    if (!iovlen) { RET32(0); return; }
    int32_t r = sock_recv(c, s, LD32(iov), LD32(iov + 4), A2, LD32(msg), LD32(msg) ? msg + 4 : 0);
    ST32(msg + 20, 0);
    ST32(msg + 24, 0);
    RET32((uint32_t)r);
}

int32_t rt_net_read(Cpu *c, uint32_t fd, uint32_t buf, uint32_t len) { return sock_recv(c, &socks[fd - NET_FD_BASE], buf, len, 0, 0, 0); }
int32_t rt_net_write(Cpu *c, uint32_t fd, uint32_t buf, uint32_t len) { return sock_send(c, &socks[fd - NET_FD_BASE], fd - NET_FD_BASE, buf, len, 0); }

void rt_net_close(uint32_t fd) {
    Sock *s = &socks[fd - NET_FD_BASE];
    uint32_t gen = s->gen;
    __atomic_store_n(&s->used, gen ? U_CLOSING : U_FREE, __ATOMIC_RELEASE);
    if (gen) js_net(3, fd - NET_FD_BASE, gen, (uint32_t)(uintptr_t)s, 0, 0);
}

uint32_t rt_net_fcntl(uint32_t fd, uint32_t cmd, uint32_t arg) {
    Sock *s = &socks[fd - NET_FD_BASE];
    if (cmd == 3) return 2u | (s->nonblock ? 04000u : 0u);
    if (cmd == 4) s->nonblock = (arg & 04000u) ? 1 : 0;
    return 0;
}

uint32_t rt_net_ioctl(Cpu *c, uint32_t fd, uint32_t req, uint32_t arg) {
    Sock *s = &socks[fd - NET_FD_BASE];
    if (req == 0x5421u) { s->nonblock = LD32(arg) ? 1 : 0; return 0; }
    if (req == 0x541bu) { ST32(arg, ring_used(s)); return 0; }
    rt_set_errno(c, 25);
    return 0xffffffffu;
}

H(shutdown) { RET32(sock_of(c, A0) ? 0 : 0xffffffffu); }

H(setsockopt) { RET32(sock_of(c, A0) ? 0 : 0xffffffffu); }

H(getsockopt) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    uint32_t v = 0;
    if (A1 == 1 && A2 == 4) { v = s->state == S_FAILED ? (s->err ? s->err : E_CONNREFUSED) : 0; }
    else if (A1 == 1 && A2 == 3) v = s->type == T_UDP ? 2 : 1;
    else if (A1 == 1 && (A2 == 7 || A2 == 8)) v = RING_SIZE;
    if (argw(c, 4)) ST32(argw(c, 4), 4);
    ST32(A3, v);
    RET32(0);
}

H(getsockname) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    write_sockaddr(A1, A2, 0x7f000001u, s->local_port);
    RET32(0);
}

H(getpeername) {
    Sock *s = sock_of(c, A0);
    if (!s) { RET32(0xffffffffu); return; }
    if (s->state != S_CONNECTED) { rt_set_errno(c, E_NOTCONN); RET32(0xffffffffu); return; }
    write_sockaddr(A1, A2, s->peer_ip, s->peer_port);
    RET32(0);
}

static int fd_ready(uint32_t fd, int want_write) {
    if (!is_net_fd(fd)) return fd < NET_FD_BASE;
    Sock *s = &socks[fd - NET_FD_BASE];
    if (want_write) return s->state == S_CONNECTED || s->state == S_FAILED || s->state == S_CLOSED || (s->type == T_UDP && s->state != S_CONNECTING);
    return readable(s);
}

static int poll_scan(uint32_t fds, uint32_t n) {
    int count = 0;
    for (uint32_t i = 0; i < n; i++) {
        uint32_t p = fds + 8 * i;
        uint32_t fd = LD32(p);
        uint32_t ev = LD16(p + 4);
        uint32_t re = 0;
        if ((int32_t)fd < 0) { ST16(p + 6, 0); continue; }
        if (is_net_fd(fd)) {
            Sock *s = &socks[fd - NET_FD_BASE];
            if ((ev & 1u) && readable(s)) re |= 1u;
            if ((ev & 4u) && fd_ready(fd, 1)) re |= 4u;
            if (s->state == S_FAILED) re |= 8u;
            if (s->state == S_CLOSED || s->eof) re |= 0x10u;
        } else if (fd < NET_FD_BASE) {
            re = ev & 5u;
        } else {
            re = 0x20u;
        }
        ST16(p + 6, re);
        if (re) count++;
    }
    return count;
}

static uint32_t wait_fds_until(int (*scan)(void *), void *ctx, int64_t timeout_ms) {
    double end = timeout_ms < 0 ? 0 : js_now_ms() + (double)timeout_ms;
    for (;;) {
        uint32_t seq = __atomic_load_n(&net_seq, __ATOMIC_ACQUIRE);
        int n = scan(ctx);
        if (n) return (uint32_t)n;
        if (timeout_ms == 0) return 0;
        int64_t left = -1;
        if (timeout_ms > 0) {
            double l = end - js_now_ms();
            if (l <= 0) return 0;
            left = (int64_t)(l * 1e6);
        }
        rt_wait(&net_seq, seq, left);
    }
}

typedef struct { uint32_t fds, n; } PollCtx;
static int poll_cb(void *p) { PollCtx *x = (PollCtx *)p; return poll_scan(x->fds, x->n); }

H(poll) {
    PollCtx x = { A0, A1 };
    RET32(wait_fds_until(poll_cb, &x, (int32_t)A2));
}

typedef struct { uint32_t nfds, r, w, e; uint32_t in_r[32], in_w[32]; } SelCtx;

static int select_cb(void *p) {
    SelCtx *x = (SelCtx *)p;
    int count = 0;
    uint32_t words = (x->nfds + 31) / 32;
    for (uint32_t w = 0; w < words; w++) {
        uint32_t ro = 0, wo = 0;
        for (uint32_t b = 0; b < 32; b++) {
            uint32_t fd = w * 32 + b;
            if (fd >= x->nfds) break;
            if ((x->in_r[w] >> b) & 1u && fd_ready(fd, 0)) { ro |= 1u << b; count++; }
            if ((x->in_w[w] >> b) & 1u && fd_ready(fd, 1)) { wo |= 1u << b; count++; }
        }
        if (x->r) ST32(x->r + 4 * w, ro);
        if (x->w) ST32(x->w + 4 * w, wo);
    }
    return count;
}

H(select) {
    SelCtx x;
    x.nfds = A0 > 1024 ? 1024 : A0;
    x.r = A1;
    x.w = A2;
    x.e = A3;
    uint32_t words = (x.nfds + 31) / 32;
    for (uint32_t w = 0; w < words; w++) {
        x.in_r[w] = x.r ? LD32(x.r + 4 * w) : 0;
        x.in_w[w] = x.w ? LD32(x.w + 4 * w) : 0;
    }
    uint32_t tv = argw(c, 4);
    int64_t ms = tv ? (int64_t)LD32(tv) * 1000 + LD32(tv + 4) / 1000 : -1;
    uint32_t n = wait_fds_until(select_cb, &x, ms);
    if (!n) {
        for (uint32_t w = 0; w < words; w++) {
            if (x.r) ST32(x.r + 4 * w, 0);
            if (x.w) ST32(x.w + 4 * w, 0);
        }
    }
    if (x.e) for (uint32_t w = 0; w < words; w++) ST32(x.e + 4 * w, 0);
    RET32(n);
}

static uint32_t make_addrinfo(uint32_t ip, uint32_t port, uint32_t socktype, uint32_t canon) {
    uint32_t ai = rt_calloc(1, 32 + 16);
    uint32_t sa = ai + 32;
    ST32(ai + 4, 2);
    ST32(ai + 8, socktype ? socktype : 1);
    ST32(ai + 12, socktype == 2 ? 17 : 6);
    ST32(ai + 16, 16);
    ST32(ai + 20, canon);
    ST32(ai + 24, sa);
    write_sockaddr(sa, 0, ip, port);
    return ai;
}

H(getaddrinfo) {
    uint32_t node = A0, service = A1, hints = A2, res = A3;
    uint32_t ip = 0x7f000001u;
    if (node) ip = host_ip(STR(node));
    else if (hints && (LD32(hints) & 1u)) ip = 0;
    if (!ip && node) { RET32(0xfffffffeu); return; }
    uint32_t port = 0;
    if (service) {
        const char *sv = STR(service);
        if (!rt_strcmp(sv, "https")) port = 443;
        else if (!rt_strcmp(sv, "http")) port = 80;
        else for (; *sv >= '0' && *sv <= '9'; sv++) port = port * 10 + (uint32_t)(*sv - '0');
    }
    uint32_t st = hints ? LD32(hints + 8) : 0;
    ST32(res, make_addrinfo(ip, port, st, node ? rt_strdup(STR(node)) : 0));
    RET32(0);
}

H(freeaddrinfo) {
    uint32_t ai = A0;
    while (ai) {
        uint32_t next = LD32(ai + 28);
        if (LD32(ai + 20)) rt_free(LD32(ai + 20));
        rt_free(ai);
        ai = next;
    }
}

H(gethostbyname) {
    static uint32_t he, addr, list, aliases;
    uint32_t ip = host_ip(STR(A0));
    if (!ip) { RET32(0); return; }
    if (!he) {
        he = rt_calloc(1, 20);
        addr = rt_calloc(1, 4);
        list = rt_calloc(2, 4);
        aliases = rt_calloc(1, 4);
    }
    ST32(addr, bswap32(ip));
    ST32(list, addr);
    ST32(list + 4, 0);
    ST32(he, rt_strdup(STR(A0)));
    ST32(he + 4, aliases);
    ST32(he + 8, 2);
    ST32(he + 12, 4);
    ST32(he + 16, list);
    RET32(he);
}

H(getnameinfo) {
    uint32_t ip, port;
    read_sockaddr(A0, &ip, &port);
    char name[256];
    host_name(ip, name);
    uint32_t host = A2, hostlen = A3, serv = argw(c, 4), servlen = argw(c, 5);
    if (host && hostlen) {
        uint32_t n = rt_strlen(name);
        if (n >= hostlen) n = hostlen - 1;
        rt_memcpy(HP(host), name, n);
        ST8(host + n, 0);
    }
    if (serv && servlen) rt_snprintf((char *)HP(serv), servlen, "%u", port);
    RET32(0);
}

H(gethostname) {
    const char *n = "localhost";
    uint32_t len = rt_strlen(n);
    if (A1 <= len) { rt_set_errno(c, 36); RET32(0xffffffffu); return; }
    rt_memcpy(PTR(A0), n, len + 1);
    RET32(0);
}

H(getservbyname) { RET32(0); }
H(if_nametoindex) { RET32(1); }

H(inet_addr) {
    uint32_t ip;
    RET32(parse_ipv4(STR(A0), &ip) ? bswap32(ip) : 0xffffffffu);
}

H(inet_ntoa) {
    static uint32_t buf;
    if (!buf) buf = rt_malloc(16);
    uint32_t ip = bswap32(A0);
    rt_snprintf((char *)HP(buf), 16, "%u.%u.%u.%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255);
    RET32(buf);
}

H(inet_pton) {
    if (A0 != 2) { rt_set_errno(c, E_AFNOSUPPORT); RET32(0xffffffffu); return; }
    uint32_t ip;
    if (!parse_ipv4(STR(A1), &ip)) { RET32(0); return; }
    ST32(A2, bswap32(ip));
    RET32(1);
}

H(inet_ntop) {
    if (A0 != 2) { rt_set_errno(c, E_AFNOSUPPORT); RET32(0); return; }
    uint32_t ip = bswap32(LD32(A1));
    char tmp[16];
    uint32_t n = rt_snprintf(tmp, 16, "%u.%u.%u.%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255);
    if (n >= A3) { rt_set_errno(c, 28); RET32(0); return; }
    rt_memcpy(PTR(A2), tmp, n + 1);
    RET32(A2);
}

WASM_EXPORT(rt_net_seq) uint32_t rt_net_seq(void) { return (uint32_t)(uintptr_t)&net_seq; }
WASM_EXPORT(rt_net_ring_size) uint32_t rt_net_ring_size(void) { return RING_SIZE; }
WASM_EXPORT(rt_net_sock) uint32_t rt_net_sock(uint32_t idx) { return idx < NET_MAX ? (uint32_t)(uintptr_t)&socks[idx] : 0; }
