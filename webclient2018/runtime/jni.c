#include "rt.h"

enum { K_FREE, K_CLASS, K_METHOD, K_FIELD, K_STRING, K_ARRAY, K_OBJECT };

typedef struct {
    uint8_t kind;
    uint8_t is_static;
    uint8_t elem;
    uint32_t a, b, c;
} Obj;

#define JNI_MAX 65536u
#define JNI_TAG 0x7a000000u
#define JNI_ENV_SLOTS 233u
#define JNI_VM_SLOTS 8u

static Obj objs[JNI_MAX];
static uint32_t obj_count = 1;
static uint32_t jni_env, jni_vm;

WASM_IMPORT(js_jni_call) void js_jni_call(uint32_t cls, uint32_t name, uint32_t sig, uint32_t self, uint32_t args, uint32_t nargs, uint32_t ret);
WASM_IMPORT(js_jni_field) void js_jni_field(uint32_t cls, uint32_t name, uint32_t sig, uint32_t self, uint32_t set, uint32_t val);

static uint32_t handle(uint32_t i) { return JNI_TAG | (i << 2); }

static Obj *deref(uint32_t h) {
    if ((h & 0xff000000u) != JNI_TAG) return 0;
    uint32_t i = (h & 0x00ffffffu) >> 2;
    if (!i || i >= obj_count) return 0;
    return &objs[i];
}

static uint32_t alloc_obj(uint8_t kind, uint32_t a, uint32_t b, uint32_t c) {
    if (obj_count >= JNI_MAX) rt_fatal("out of JNI handles\n");
    Obj *o = &objs[obj_count];
    o->kind = kind;
    o->is_static = 0;
    o->elem = 0;
    o->a = a;
    o->b = b;
    o->c = c;
    return handle(obj_count++);
}

static uint32_t find_class(const char *name) {
    for (uint32_t i = 1; i < obj_count; i++)
        if (objs[i].kind == K_CLASS && !rt_strcmp(STR(objs[i].a), name)) return handle(i);
    return alloc_obj(K_CLASS, rt_strdup(name), 0, 0);
}

static uint32_t find_member(uint8_t kind, uint32_t cls, const char *name, const char *sig, uint8_t st) {
    for (uint32_t i = 1; i < obj_count; i++) {
        Obj *o = &objs[i];
        if (o->kind == kind && o->a == cls && o->is_static == st && !rt_strcmp(STR(o->b), name) && !rt_strcmp(STR(o->c), sig)) return handle(i);
    }
    uint32_t h = alloc_obj(kind, cls, rt_strdup(name), rt_strdup(sig));
    deref(h)->is_static = st;
    return h;
}

static uint32_t new_string(const char *s, uint32_t n) {
    uint32_t p = rt_malloc(n + 1);
    rt_memcpy(HP(p), s, n);
    ST8(p + n, 0);
    return alloc_obj(K_STRING, p, n, 0);
}

static uint32_t new_array(uint8_t elem, uint32_t len, uint32_t size) {
    uint32_t p = rt_calloc(len ? len : 1, size);
    uint32_t h = alloc_obj(K_ARRAY, p, len, size);
    deref(h)->elem = elem;
    return h;
}

static uint32_t class_of(uint32_t h) {
    Obj *o = deref(h);
    if (!o) return 0;
    if (o->kind == K_OBJECT) return o->a;
    if (o->kind == K_STRING) return find_class("java/lang/String");
    if (o->kind == K_CLASS) return find_class("java/lang/Class");
    return find_class("java/lang/Object");
}

static uint32_t sig_params(const char *sig, char *out) {
    uint32_t n = 0;
    const char *p = sig + 1;
    while (*p && *p != ')') {
        char t = *p;
        while (*p == '[') p++;
        if (*p == 'L') {
            while (*p && *p != ';') p++;
        }
        if (*p) p++;
        out[n++] = t == '[' ? 'L' : t;
        if (n >= 32) break;
    }
    return n;
}

static char sig_ret(const char *sig) {
    const char *p = sig;
    while (*p && *p != ')') p++;
    if (!*p) return 'V';
    return p[1] == '[' ? 'L' : p[1];
}

static uint32_t read_args(const char *sig, ArgCur *cur, uint32_t jvalues, uint64_t *out) {
    char t[32];
    uint32_t n = sig_params(sig, t);
    for (uint32_t i = 0; i < n; i++) {
        if (jvalues) {
            out[i] = LD64(jvalues + 8 * i);
            if (t[i] != 'J' && t[i] != 'D') out[i] &= 0xffffffffu;
            continue;
        }
        if (t[i] == 'J' || t[i] == 'D') out[i] = cur_d(cur);
        else if (t[i] == 'F') out[i] = from_float((float)as_double(cur_d(cur)));
        else out[i] = cur_w(cur);
    }
    return n;
}

static void invoke(Cpu *c, uint32_t self, uint32_t mid, ArgCur *cur, uint32_t jvalues, uint32_t ctor) {
    Obj *m = deref(mid);
    if (!m || m->kind != K_METHOD) {
        rt_log("JNI call with a bad method id %08x\n", mid);
        RET64(0);
        return;
    }
    Obj *k = deref(m->a);
    uint64_t args[32];
    uint32_t n = read_args(STR(m->c), cur, jvalues, args);
    uint64_t ret = 0;
    if (ctor) self = alloc_obj(K_OBJECT, m->a, 0, 0);
    js_jni_call(k ? k->a : 0, m->b, m->c, self, (uint32_t)(uintptr_t)args, n, (uint32_t)(uintptr_t)&ret);
    if (ctor) {
        RET32(self);
        return;
    }
    char r = sig_ret(STR(m->c));
    if (r == 'J' || r == 'D') RET64(ret);
    else RET32((uint32_t)ret);
}

static void call_family(Cpu *c, uint32_t idx, uint32_t base, uint32_t first, int has_obj) {
    uint32_t k = idx - base;
    uint32_t form = k % 3;
    uint32_t self = has_obj ? A1 : 0;
    uint32_t mid = argw(c, first - 1);
    ArgCur cur;
    if (form == 0) {
        cur_regs(&cur, c, first);
        invoke(c, self, mid, &cur, 0, 0);
    } else if (form == 1) {
        cur_valist(&cur, c, argw(c, first));
        invoke(c, self, mid, &cur, 0, 0);
    } else {
        invoke(c, self, mid, 0, argw(c, first), 0);
    }
}

static const uint8_t prim_size[8] = {1, 1, 2, 2, 4, 8, 4, 8};
static const char prim_char[8] = {'Z', 'B', 'C', 'S', 'I', 'J', 'F', 'D'};

static void field(Cpu *c, uint32_t fid, uint32_t self, uint32_t set, uint64_t val) {
    Obj *f = deref(fid);
    if (!f || f->kind != K_FIELD) {
        RET64(0);
        return;
    }
    Obj *k = deref(f->a);
    uint64_t v = val;
    js_jni_field(k ? k->a : 0, f->b, f->c, self, set, (uint32_t)(uintptr_t)&v);
    if (!set) {
        char t = STR(f->c)[0];
        if (t == 'J' || t == 'D') RET64(v);
        else RET32((uint32_t)v);
    }
}

static uint64_t field_value(Cpu *c, uint32_t type, uint32_t at) {
    if (type == 6 || type == 8) return argd_at(c, (at + 1) & ~1u);
    return argw(c, at);
}

static void jni_env_fn(Cpu *c) {
    uint32_t idx = rt_hostfn_arg;
    switch (idx) {
    case 4: RET32(0x00010006u); return;
    case 6: RET32(find_class(STR(A1))); return;
    case 10: RET32(find_class("java/lang/Object")); return;
    case 11: RET32(1); return;
    case 13: case 14: rt_log("JNI Throw from guest (lr image 0x%x)\n", c->r[14] - RT_BASE); RET32(0); return;
    case 15: RET32(0); return;
    case 16: case 17: return;
    case 18: rt_fatal("JNI FatalError: %s\n", STR(A1));
    case 19: RET32(0); return;
    case 20: RET32(A1); return;
    case 21: case 25: case 226: RET32(A1); return;
    case 22: case 23: case 227: return;
    case 24: RET32(A1 == A2); return;
    case 26: RET32(0); return;
    case 27: RET32(alloc_obj(K_OBJECT, A1, 0, 0)); return;
    case 28: case 29: case 30: {
        ArgCur cur;
        if (idx == 28) { cur_regs(&cur, c, 3); invoke(c, 0, A2, &cur, 0, 1); }
        else if (idx == 29) { cur_valist(&cur, c, A3); invoke(c, 0, A2, &cur, 0, 1); }
        else invoke(c, 0, A2, 0, A3, 1);
        return;
    }
    case 31: RET32(class_of(A1)); return;
    case 32: RET32(class_of(A1) == A2); return;
    case 33: RET32(find_member(K_METHOD, A1, STR(A2), STR(A3), 0)); return;
    case 94: RET32(find_member(K_FIELD, A1, STR(A2), STR(A3), 0)); return;
    case 113: RET32(find_member(K_METHOD, A1, STR(A2), STR(A3), 1)); return;
    case 144: RET32(find_member(K_FIELD, A1, STR(A2), STR(A3), 1)); return;
    case 164: { Obj *o = deref(A1); RET32(o ? o->b : 0); return; }
    case 167: { if (!A1) { RET32(0); return; } const char *s = STR(A1); RET32(new_string(s, rt_strlen(s))); return; }
    case 168: { Obj *o = deref(A1); RET32(o ? o->b : 0); return; }
    case 169: { Obj *o = deref(A1); if (A2) ST8(A2, 0); RET32(o && o->kind == K_STRING ? o->a : 0); return; }
    case 165: case 224: {
        Obj *o = deref(A1);
        if (!o) { RET32(0); return; }
        uint32_t p = rt_malloc(2 * o->b + 2);
        for (uint32_t i = 0; i <= o->b; i++) ST16(p + 2 * i, i < o->b ? LD8(o->a + i) : 0);
        if (A2 && idx == 165) ST8(A2, 1);
        RET32(p);
        return;
    }
    case 166: case 225: rt_free(A2); return;
    case 170: return;
    case 163: {
        uint32_t n = A2, p = rt_malloc(n + 1);
        for (uint32_t i = 0; i < n; i++) ST8(p + i, (uint8_t)LD16(A1 + 2 * i));
        ST8(p + n, 0);
        RET32(alloc_obj(K_STRING, p, n, 0));
        return;
    }
    case 171: { Obj *o = deref(A1); RET32(o ? o->b : 0); return; }
    case 172: RET32(new_array('L', A1, 4)); return;
    case 173: { Obj *o = deref(A1); RET32(o && A2 < o->b ? LD32(o->a + 4 * A2) : 0); return; }
    case 174: { Obj *o = deref(A1); if (o && A2 < o->b) ST32(o->a + 4 * A2, A3); return; }
    case 215: case 216: case 217: case 218: RET32(0); return;
    case 219: ST32(A1, jni_vm); RET32(0); return;
    case 220: {
        Obj *o = deref(A1);
        for (uint32_t i = 0; o && i < A3; i++) ST16(argw(c, 4) + 2 * i, LD8(o->a + A2 + i));
        return;
    }
    case 221: {
        Obj *o = deref(A1);
        if (o) { rt_memcpy(HP(argw(c, 4)), HP(o->a + A2), A3); ST8(argw(c, 4) + A3, 0); }
        return;
    }
    case 222: { Obj *o = deref(A1); if (A2) ST8(A2, 0); RET32(o ? o->a : 0); return; }
    case 223: return;
    case 228: RET32(0); return;
    case 229: RET32(alloc_obj(K_OBJECT, find_class("java/nio/ByteBuffer"), A1, argd_at(c, 2))); return;
    case 230: { Obj *o = deref(A1); RET32(o ? o->b : 0); return; }
    case 231: { Obj *o = deref(A1); RET64(o ? o->c : 0); return; }
    case 232: RET32(2); return;
    }
    if (idx >= 34 && idx < 64) { call_family(c, idx, 34, 3, 1); return; }
    if (idx >= 64 && idx < 94) { call_family(c, idx, 64, 4, 1); return; }
    if (idx >= 114 && idx < 144) { call_family(c, idx, 114, 3, 0); return; }
    if (idx >= 95 && idx < 104) { field(c, A2, A1, 0, 0); return; }
    if (idx >= 104 && idx < 113) { field(c, A2, A1, 1, field_value(c, idx - 104, 3)); return; }
    if (idx >= 145 && idx < 154) { field(c, A2, 0, 0, 0); return; }
    if (idx >= 154 && idx < 163) { field(c, A2, 0, 1, field_value(c, idx - 154, 3)); return; }
    if (idx >= 175 && idx < 183) { uint32_t t = idx - 175; RET32(new_array((uint8_t)prim_char[t], A1, prim_size[t])); return; }
    if (idx >= 183 && idx < 191) { Obj *o = deref(A1); if (A2) ST8(A2, 0); RET32(o ? o->a : 0); return; }
    if (idx >= 191 && idx < 199) return;
    if (idx >= 199 && idx < 215) {
        uint32_t t = (idx - 199) % 8;
        int set = idx >= 207;
        Obj *o = deref(A1);
        uint32_t sz = prim_size[t], start = A2, len = A3, buf = argw(c, 4);
        if (!o || start + len > o->b) return;
        if (set) rt_memcpy(HP(o->a + start * sz), HP(buf), len * sz);
        else rt_memcpy(HP(buf), HP(o->a + start * sz), len * sz);
        return;
    }
    rt_log("unimplemented JNI function %u (lr image 0x%x)\n", idx, c->r[14] - RT_BASE);
    RET32(0);
}

static void jni_vm_fn(Cpu *c) {
    switch (rt_hostfn_arg) {
    case 3: RET32(0); return;
    case 4: case 7: ST32(A1, jni_env); RET32(0); return;
    case 5: RET32(0); return;
    case 6: ST32(A1, jni_env); RET32(0); return;
    }
    RET32((uint32_t)-1);
}

void rt_jni_init(void) {
    uint32_t table = rt_malloc(4 * JNI_ENV_SLOTS);
    for (uint32_t i = 0; i < JNI_ENV_SLOTS; i++) ST32(table + 4 * i, i < 4 ? 0 : rt_hostfn(jni_env_fn, i));
    jni_env = rt_malloc(4);
    ST32(jni_env, table);
    uint32_t vt = rt_malloc(4 * JNI_VM_SLOTS);
    for (uint32_t i = 0; i < JNI_VM_SLOTS; i++) ST32(vt + 4 * i, i < 3 ? 0 : rt_hostfn(jni_vm_fn, i));
    jni_vm = rt_malloc(4);
    ST32(jni_vm, vt);
}

WASM_EXPORT(rt_jni_env) uint32_t rt_jni_env(void) { return jni_env; }
WASM_EXPORT(rt_jni_vm) uint32_t rt_jni_vm(void) { return jni_vm; }
WASM_EXPORT(rt_jni_class) uint32_t rt_jni_class(uint32_t name) { return find_class(STR(name)); }
WASM_EXPORT(rt_jni_object) uint32_t rt_jni_object(uint32_t cls) { return alloc_obj(K_OBJECT, cls, 0, 0); }
WASM_EXPORT(rt_jni_string) uint32_t rt_jni_string(uint32_t p, uint32_t n) { return new_string(STR(p), n); }
WASM_EXPORT(rt_jni_bytes) uint32_t rt_jni_bytes(uint32_t p, uint32_t n) {
    uint32_t h = new_array('B', n, 1);
    rt_memcpy(HP(deref(h)->a), HP(p), n);
    return h;
}
WASM_EXPORT(rt_jni_data) uint32_t rt_jni_data(uint32_t h) { Obj *o = deref(h); return o ? o->a : 0; }
WASM_EXPORT(rt_jni_length) uint32_t rt_jni_length(uint32_t h) { Obj *o = deref(h); return o ? o->b : 0; }
WASM_EXPORT(rt_jni_kind) uint32_t rt_jni_kind(uint32_t h) { Obj *o = deref(h); return o ? o->kind : 0; }
