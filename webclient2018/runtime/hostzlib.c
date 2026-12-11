#include "rt.h"
#include "zlib.h"

#define H(name) void H_##name(Cpu *c)

static voidpf zalloc_host(voidpf opaque, uInt items, uInt size) {
    (void)opaque;
    return HP(rt_calloc(items, size));
}

static void zfree_host(voidpf opaque, voidpf p) {
    (void)opaque;
    rt_free((uint32_t)(uintptr_t)p);
}

static z_streamp stream(uint32_t a) {
    z_streamp s = (z_streamp)HP(a);
    s->zalloc = zalloc_host;
    s->zfree = zfree_host;
    s->opaque = 0;
    return s;
}

H(zlibVersion) {
    static uint32_t v;
    if (!v) v = rt_strdup(ZLIB_VERSION);
    RET32(v);
}

H(zError) {
    static uint32_t msgs[10];
    int code = (int)A0;
    int i = 2 - code;
    if (i < 0 || i > 9) i = 9;
    if (!msgs[i]) msgs[i] = rt_strdup(zError(code));
    RET32(msgs[i]);
}

H(inflateInit_) { RET32(inflateInit_(stream(A0), ZLIB_VERSION, (int)sizeof(z_stream))); }
H(inflateInit2_) { RET32(inflateInit2_(stream(A0), (int)A1, ZLIB_VERSION, (int)sizeof(z_stream))); }
H(inflate) { RET32(inflate((z_streamp)HP(A0), (int)A1)); }
H(inflateEnd) { RET32(inflateEnd((z_streamp)HP(A0))); }
H(inflateReset) { RET32(inflateReset((z_streamp)HP(A0))); }
H(deflateInit_) { RET32(deflateInit_(stream(A0), (int)A1, ZLIB_VERSION, (int)sizeof(z_stream))); }
H(deflateInit2_) { RET32(deflateInit2_(stream(A0), (int)A1, (int)A2, (int)A3, (int)argw(c, 4), (int)argw(c, 5), ZLIB_VERSION, (int)sizeof(z_stream))); }
H(deflate) { RET32(deflate((z_streamp)HP(A0), (int)A1)); }
H(deflateEnd) { RET32(deflateEnd((z_streamp)HP(A0))); }
H(deflateReset) { RET32(deflateReset((z_streamp)HP(A0))); }
H(crc32) { RET32(crc32(A0, A1 ? (const Bytef *)HP(A1) : Z_NULL, A2)); }
H(adler32) { RET32(adler32(A0, A1 ? (const Bytef *)HP(A1) : Z_NULL, A2)); }

H(compress2) {
    z_stream s;
    rt_memset(&s, 0, sizeof s);
    s.zalloc = zalloc_host;
    s.zfree = zfree_host;
    int r = deflateInit(&s, (int)argw(c, 4));
    if (r != Z_OK) { RET32((uint32_t)r); return; }
    s.next_in = (Bytef *)HP(A2);
    s.avail_in = A3;
    s.next_out = (Bytef *)HP(A0);
    s.avail_out = LD32(A1);
    r = deflate(&s, Z_FINISH);
    ST32(A1, s.total_out);
    deflateEnd(&s);
    RET32((uint32_t)(r == Z_STREAM_END ? Z_OK : r == Z_OK ? Z_BUF_ERROR : r));
}

H(uncompress) {
    z_stream s;
    rt_memset(&s, 0, sizeof s);
    s.zalloc = zalloc_host;
    s.zfree = zfree_host;
    int r = inflateInit(&s);
    if (r != Z_OK) { RET32((uint32_t)r); return; }
    s.next_in = (Bytef *)HP(A2);
    s.avail_in = A3;
    s.next_out = (Bytef *)HP(A0);
    s.avail_out = LD32(A1);
    r = inflate(&s, Z_FINISH);
    ST32(A1, s.total_out);
    inflateEnd(&s);
    if (r == Z_STREAM_END) r = Z_OK;
    else if (r == Z_NEED_DICT || (r == Z_BUF_ERROR && s.avail_out)) r = Z_DATA_ERROR;
    else if (r == Z_OK) r = Z_BUF_ERROR;
    RET32((uint32_t)r);
}
