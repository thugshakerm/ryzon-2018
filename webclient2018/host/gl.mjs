import { decodeEtc1 } from './etc1.mjs';

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const bitsToFloat = (b) => { u32[0] = b; return f32[0]; };

const EGL = {
  SUCCESS: 0x3000, WIDTH: 0x3057, HEIGHT: 0x3056,
  attrs: { 0x3024: 8, 0x3023: 8, 0x3022: 8, 0x3021: 8, 0x3025: 24, 0x3026: 8, 0x3031: 0, 0x3032: 0, 0x302e: 1, 0x3040: 4, 0x3033: 4, 0x3028: 1, 0x3020: 32 },
};

const GL_EXTENSIONS = 0x1f03;
const NUM_COMPRESSED_TEXTURE_FORMATS = 0x86a2;
const COMPRESSED_TEXTURE_FORMATS = 0x86a3;
const ETC1_RGB8 = 0x8d64;
const ETC2_RGB8 = 0x9274;

function texelBytes(gl, format, type) {
  if (type === gl.UNSIGNED_SHORT_5_6_5 || type === gl.UNSIGNED_SHORT_4_4_4_4 || type === gl.UNSIGNED_SHORT_5_5_5_1) return 2;
  const channels = { [gl.ALPHA]: 1, [gl.LUMINANCE]: 1, [gl.LUMINANCE_ALPHA]: 2, [gl.RGB]: 3, [gl.RGBA]: 4, [gl.DEPTH_COMPONENT]: 1, [gl.DEPTH_STENCIL]: 1 }[format] ?? 4;
  const size = type === gl.FLOAT || type === gl.UNSIGNED_INT || type === gl.UNSIGNED_INT_24_8 ? 4 : type === 0x8d61 || type === gl.HALF_FLOAT || type === gl.UNSIGNED_SHORT ? 2 : 1;
  return channels * size;
}

const DEEP = new Set([
  'eglChooseConfig', 'eglGetConfigAttrib', 'eglQuerySurface', 'glVertexAttribPointer', 'glGetActiveUniform', 'glFramebufferTexture2D',
  'glTexImage2D', 'glTexSubImage2D', 'glCompressedTexImage2D', 'glCompressedTexSubImage2D', 'glCopyTexSubImage2D',
]);

export function createGL({ memory, getExports, getCanvas, getSize, log }) {
  let gl = null;
  let canvas = null;
  let unpackAlign = 4;
  const objects = new Map();
  let nextName = 1;
  const programUniforms = new Map();
  const strings = new Map();
  let impl = null;

  let u8c = new Uint8Array(memory.buffer);
  let u32c = new Uint32Array(memory.buffer, 0, memory.buffer.byteLength >>> 2);
  let f32c = new Float32Array(memory.buffer, 0, memory.buffer.byteLength >>> 2);
  const refresh = () => {
    u8c = new Uint8Array(memory.buffer);
    u32c = new Uint32Array(memory.buffer, 0, memory.buffer.byteLength >>> 2);
    f32c = new Float32Array(memory.buffer, 0, memory.buffer.byteLength >>> 2);
  };
  const within = (end) => {
    if (end > u8c.length) refresh();
  };
  let sharedUploads = false;
  const dv = () => new DataView(memory.buffer);
  const u8 = () => new Uint8Array(memory.buffer);
  const cstr = (p, len) => {
    const m = u8();
    if (len === undefined || len < 0) {
      let e = p;
      while (m[e]) e++;
      return decoder.decode(m.slice(p, e));
    }
    return decoder.decode(m.slice(p, p + len));
  };
  const guestString = (s) => {
    if (strings.has(s)) return strings.get(s);
    const x = getExports();
    const b = encoder.encode(s);
    const p = x.rt_malloc_export(b.length + 1);
    const m = new Uint8Array(memory.buffer, p, b.length + 1);
    m.set(b);
    m[b.length] = 0;
    strings.set(s, p);
    return p;
  };
  const add = (obj) => {
    const n = nextName++;
    objects.set(n, obj);
    return n;
  };
  const obj = (n) => (n ? objects.get(n) ?? null : null);
  const genObjects = (n, ptr, make) => {
    const d = dv();
    for (let i = 0; i < n; i++) d.setUint32(ptr + 4 * i, add(make()), true);
  };
  const delObjects = (n, ptr, del) => {
    const d = dv();
    for (let i = 0; i < n; i++) {
      const name = d.getUint32(ptr + 4 * i, true);
      const o = objects.get(name);
      if (o) del(o);
      objects.delete(name);
    }
  };
  const pixels = (w, h, format, type, ptr) => {
    if (!ptr) return null;
    const row = w * texelBytes(gl, format, type);
    const stride = Math.ceil(row / unpackAlign) * unpackAlign;
    const size = stride * (h - 1) + row;
    if (type === gl.UNSIGNED_SHORT_5_6_5 || type === gl.UNSIGNED_SHORT_4_4_4_4 || type === gl.UNSIGNED_SHORT_5_5_5_1) return new Uint16Array(memory.buffer.slice(ptr, ptr + size));
    if (type === gl.FLOAT) return new Float32Array(memory.buffer.slice(ptr, ptr + size));
    return new Uint8Array(memory.buffer.slice(ptr, ptr + size));
  };
  const bytes = (ptr, size) => new Uint8Array(memory.buffer.slice(ptr, ptr + size));

  function ensureContext() {
    if (gl) return gl;
    canvas = getCanvas();
    if (!canvas) return null;
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: true, stencil: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) {
      log('WebGL 2 is not available');
      return null;
    }
    for (const e of ['WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_etc', 'WEBGL_compressed_texture_etc1', 'EXT_color_buffer_float', 'EXT_texture_filter_anisotropic']) gl.getExtension(e);
    sharedUploads = acceptsShared();
    attributes = Array.from({ length: gl.getParameter(gl.MAX_VERTEX_ATTRIBS) }, () => ({ buffer: -1, size: 0, type: 0, normal: 0, stride: 0, offset: 0 }));
    return gl;
  }

  function acceptsShared() {
    const probe = gl.createBuffer();
    try {
      const view = new Float32Array(new SharedArrayBuffer(16));
      gl.bindBuffer(gl.ARRAY_BUFFER, probe);
      gl.bufferData(gl.ARRAY_BUFFER, view, gl.STREAM_DRAW, 0, 4);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, view, 0, 4);
      gl.uniform4fv(null, view, 0, 4);
      return gl.getError() === gl.NO_ERROR;
    } catch {
      return false;
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.deleteBuffer(probe);
    }
  }

  let attributes = [];
  let arrayBuffer = 0;
  let wanted = 0;
  let enabled = 0;

  function syncAttributes() {
    let diff = wanted ^ enabled;
    while (diff) {
      const i = 31 - Math.clz32(diff);
      const bit = 1 << i;
      if (wanted & bit) gl.enableVertexAttribArray(i);
      else gl.disableVertexAttribArray(i);
      diff &= ~bit;
    }
    enabled = wanted;
  }

  function vertexPointer(i, size, type, normal, stride, offset) {
    const a = attributes[i];
    if (a && a.buffer === arrayBuffer && a.size === size && a.type === type && a.normal === normal && a.stride === stride && a.offset === offset) return;
    if (a) {
      a.buffer = arrayBuffer;
      a.size = size;
      a.type = type;
      a.normal = normal;
      a.stride = stride;
      a.offset = offset;
    }
    gl.vertexAttribPointer(i, size, type, !!normal, stride, offset);
  }

  let etc = null;
  function etcMode() {
    if (etc) return etc;
    etc = gl.getExtension('WEBGL_compressed_texture_etc1') ? 'etc1' : gl.getExtension('WEBGL_compressed_texture_etc') ? 'etc2' : 'soft';
    return etc;
  }

  function compressedFormats() {
    const native = Array.from(gl.getParameter(gl.COMPRESSED_TEXTURE_FORMATS) ?? []);
    return [...new Set([ETC1_RGB8, ...native])];
  }

  function extensionString() {
    const list = ['GL_OES_element_index_uint', 'GL_OES_packed_depth_stencil', 'GL_OES_depth24', 'GL_OES_rgb8_rgba8', 'GL_OES_texture_npot', 'GL_OES_texture_half_float', 'GL_OES_standard_derivatives', 'GL_EXT_texture_format_BGRA8888'];
    if (gl.getExtension('WEBGL_compressed_texture_s3tc')) list.push('GL_EXT_texture_compression_dxt1', 'GL_EXT_texture_compression_s3tc');
    list.push('GL_OES_compressed_ETC1_RGB8_texture');
    return list.join(' ');
  }

  const fns = {
    ANativeWindow_fromSurface: () => 1,
    ANativeWindow_acquire: () => 0,
    ANativeWindow_release: () => 0,
    ANativeWindow_getWidth: () => getSize()[0],
    ANativeWindow_getHeight: () => getSize()[1],
    eglGetDisplay: () => 1,
    eglInitialize: (a) => {
      if (a[1]) dv().setInt32(a[1], 1, true);
      if (a[2]) dv().setInt32(a[2], 4, true);
      return 1;
    },
    eglChooseConfig: (a) => {
      if (a[2] && a[3] > 0) dv().setUint32(a[2], 1, true);
      if (a[4]) dv().setInt32(a[4], 1, true);
      return 1;
    },
    eglGetConfigAttrib: (a) => {
      dv().setInt32(a[3], EGL.attrs[a[2]] ?? 0, true);
      return 1;
    },
    eglCreateContext: () => (ensureContext() ? 1 : 0),
    eglCreateWindowSurface: () => 1,
    eglMakeCurrent: () => 1,
    eglQuerySurface: (a) => {
      const [w, h] = getSize();
      if (canvas && canvas.width !== w) canvas.width = w;
      if (canvas && canvas.height !== h) canvas.height = h;
      dv().setInt32(a[3], a[2] === EGL.WIDTH ? w : a[2] === EGL.HEIGHT ? h : 0, true);
      return 1;
    },
    eglSwapInterval: () => 1,
    eglGetProcAddress: (a) => {
      log(`eglGetProcAddress(${cstr(a[0])})`);
      return 0;
    },
    eglGetError: () => EGL.SUCCESS,
    eglDestroyContext: () => 1,
    eglDestroySurface: () => 1,
    eglTerminate: () => 1,
    eglGetCurrentContext: () => (gl ? 1 : 0),
    eglSwapBuffers: () => 1,
    glGetString: (a) => {
      if (a[0] === GL_EXTENSIONS) return guestString(extensionString());
      const v = { 0x1f00: 'Ryzon', 0x1f01: 'WebGL', 0x1f02: 'OpenGL ES 2.0 WebGL', 0x8b8c: 'OpenGL ES GLSL ES 1.00' }[a[0]];
      return v ? guestString(v) : 0;
    },
    glGetError: () => gl.getError(),
    glGetIntegerv: (a) => {
      if (a[0] === NUM_COMPRESSED_TEXTURE_FORMATS || a[0] === COMPRESSED_TEXTURE_FORMATS) {
        const list = compressedFormats();
        if (a[0] === NUM_COMPRESSED_TEXTURE_FORMATS) dv().setInt32(a[1], list.length, true);
        else list.forEach((f, i) => dv().setInt32(a[1] + 4 * i, f, true));
        return 0;
      }
      const v = gl.getParameter(a[0]);
      const d = dv();
      if (v === null || v === undefined) d.setInt32(a[1], 0, true);
      else if (typeof v === 'number' || typeof v === 'boolean') d.setInt32(a[1], Number(v), true);
      else if (ArrayBuffer.isView(v)) v.forEach((x, i) => d.setInt32(a[1] + 4 * i, Number(x), true));
      else {
        let name = 0;
        for (const [k, o] of objects) if (o === v) name = k;
        d.setInt32(a[1], name, true);
      }
      return 0;
    },
    glGenBuffers: (a) => genObjects(a[0], a[1], () => gl.createBuffer()),
    glDeleteBuffers: (a) => delObjects(a[0], a[1], (o) => gl.deleteBuffer(o)),
    glBindBuffer: (a) => {
      if (a[0] === 0x8892) arrayBuffer = a[1];
      gl.bindBuffer(a[0], obj(a[1]));
    },
    glBufferData: (a) => {
      if (!a[2]) return gl.bufferData(a[0], a[1], a[3]);
      if (!a[1] || !sharedUploads) return gl.bufferData(a[0], bytes(a[2], a[1]), a[3]);
      within(a[2] + a[1]);
      return gl.bufferData(a[0], u8c, a[3], a[2], a[1]);
    },
    glBufferSubData: (a) => {
      if (!a[2]) return 0;
      if (!sharedUploads) return gl.bufferSubData(a[0], a[1], bytes(a[3], a[2]));
      within(a[3] + a[2]);
      return gl.bufferSubData(a[0], a[1], u8c, a[3], a[2]);
    },
    glGenFramebuffers: (a) => genObjects(a[0], a[1], () => gl.createFramebuffer()),
    glDeleteFramebuffers: (a) => delObjects(a[0], a[1], (o) => gl.deleteFramebuffer(o)),
    glBindFramebuffer: (a) => gl.bindFramebuffer(a[0], obj(a[1])),
    glFramebufferRenderbuffer: (a) => gl.framebufferRenderbuffer(a[0], a[1], a[2], obj(a[3])),
    glFramebufferTexture2D: (a) => gl.framebufferTexture2D(a[0], a[1], a[2], obj(a[3]), a[4]),
    glCheckFramebufferStatus: (a) => gl.checkFramebufferStatus(a[0]),
    glGenRenderbuffers: (a) => genObjects(a[0], a[1], () => gl.createRenderbuffer()),
    glDeleteRenderbuffers: (a) => delObjects(a[0], a[1], (o) => gl.deleteRenderbuffer(o)),
    glBindRenderbuffer: (a) => gl.bindRenderbuffer(a[0], obj(a[1])),
    glRenderbufferStorage: (a) => gl.renderbufferStorage(a[0], a[1] === 0x88f0 ? gl.DEPTH24_STENCIL8 : a[1] === 0x81a6 ? gl.DEPTH_COMPONENT24 : a[1], a[2], a[3]),
    glEnableVertexAttribArray: (a) => { wanted |= 1 << a[0]; },
    glDisableVertexAttribArray: (a) => { wanted &= ~(1 << a[0]); },
    glVertexAttribPointer: (a) => vertexPointer(a[0], a[1], a[2], a[3], a[4], a[5]),
    glDrawElements: (a) => {
      syncAttributes();
      gl.drawElements(a[0], a[1], a[2], a[3]);
    },
    glDrawArrays: (a) => {
      syncAttributes();
      gl.drawArrays(a[0], a[1], a[2]);
    },
    glCreateShader: () => 0,
    glDeleteShader: (a) => { const o = obj(a[0]); if (o) gl.deleteShader(o); objects.delete(a[0]); },
    glShaderSource: (a) => {
      const d = dv();
      let src = '';
      for (let i = 0; i < a[1]; i++) {
        const p = d.getUint32(a[2] + 4 * i, true);
        const len = a[3] ? d.getInt32(a[3] + 4 * i, true) : -1;
        src += cstr(p, len);
      }
      gl.shaderSource(obj(a[0]), src);
    },
    glCompileShader: (a) => gl.compileShader(obj(a[0])),
    glGetShaderiv: (a) => {
      const s = obj(a[0]);
      const v = a[1] === 0x8b84 ? (gl.getShaderInfoLog(s) ?? '').length + 1 : a[1] === 0x8b88 ? (gl.getShaderSource(s) ?? '').length + 1 : gl.getShaderParameter(s, a[1]);
      dv().setInt32(a[2], Number(v), true);
    },
    glGetShaderInfoLog: (a) => writeLog(gl.getShaderInfoLog(obj(a[0])), a[1], a[2], a[3]),
    glCreateProgram: () => add(gl.createProgram()),
    glDeleteProgram: (a) => { const o = obj(a[0]); if (o) gl.deleteProgram(o); objects.delete(a[0]); programUniforms.delete(a[0]); },
    glAttachShader: (a) => gl.attachShader(obj(a[0]), obj(a[1])),
    glBindAttribLocation: (a) => gl.bindAttribLocation(obj(a[0]), a[1], cstr(a[2])),
    glLinkProgram: (a) => { gl.linkProgram(obj(a[0])); programUniforms.set(a[0], { names: new Map(), locs: [null] }); },
    glGetProgramiv: (a) => {
      const p = obj(a[0]);
      let v;
      if (a[1] === 0x8b84) v = (gl.getProgramInfoLog(p) ?? '').length + 1;
      else if (a[1] === 0x8b87) {
        v = 0;
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) v = Math.max(v, gl.getActiveUniform(p, i).name.length + 1);
      } else if (a[1] === 0x8b8a) {
        v = 0;
        const n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
        for (let i = 0; i < n; i++) v = Math.max(v, gl.getActiveAttrib(p, i).name.length + 1);
      } else v = gl.getProgramParameter(p, a[1]);
      dv().setInt32(a[2], Number(v), true);
    },
    glGetProgramInfoLog: (a) => writeLog(gl.getProgramInfoLog(obj(a[0])), a[1], a[2], a[3]),
    glGetActiveUniform: (a) => {
      const info = gl.getActiveUniform(obj(a[0]), a[1]);
      const d = dv();
      const size = a[4];
      const type = a[5];
      const name = a[6];
      if (!info) return;
      if (size) d.setInt32(size, info.size, true);
      if (type) d.setUint32(type, info.type, true);
      writeLog(info.name, a[2], a[3], name);
    },
    glGetUniformLocation: (a) => {
      const u = programUniforms.get(a[0]);
      const name = cstr(a[1]);
      if (!u) return -1;
      if (u.names.has(name)) return u.names.get(name);
      const loc = gl.getUniformLocation(obj(a[0]), name);
      if (!loc) return -1;
      const id = u.locs.length;
      u.locs.push(loc);
      u.names.set(name, id);
      return id;
    },
    glUseProgram: (a) => { current = a[0]; gl.useProgram(obj(a[0])); },
    glUniform1i: (a) => gl.uniform1i(loc(a[0]), a[1]),
    glUniform4fv: (a) => {
      const n = 4 * a[1];
      if (!sharedUploads || a[2] & 3) return gl.uniform4fv(loc(a[0]), new Float32Array(memory.buffer.slice(a[2], a[2] + 4 * n)));
      within(a[2] + 4 * n);
      return gl.uniform4fv(loc(a[0]), f32c, a[2] >>> 2, n);
    },
    glActiveTexture: (a) => gl.activeTexture(a[0]),
    glGenTextures: (a) => genObjects(a[0], a[1], () => gl.createTexture()),
    glDeleteTextures: (a) => delObjects(a[0], a[1], (o) => gl.deleteTexture(o)),
    glBindTexture: (a) => gl.bindTexture(a[0], obj(a[1])),
    glTexParameteri: (a) => gl.texParameteri(a[0], a[1], a[2]),
    glPixelStorei: (a) => { if (a[0] === gl.UNPACK_ALIGNMENT) unpackAlign = a[1]; gl.pixelStorei(a[0], a[1]); },
    glTexImage2D: (a) => gl.texImage2D(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], pixels(a[3], a[4], a[6], a[7], a[8])),
    glTexSubImage2D: (a) => gl.texSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], pixels(a[4], a[5], a[6], a[7], a[8])),
    glCompressedTexImage2D: (a) => {
      const data = bytes(a[7], a[6]);
      if (a[2] !== ETC1_RGB8) return gl.compressedTexImage2D(a[0], a[1], a[2], a[3], a[4], a[5], data);
      const mode = etcMode();
      if (mode === 'etc1') return gl.compressedTexImage2D(a[0], a[1], ETC1_RGB8, a[3], a[4], a[5], data);
      if (mode === 'etc2') return gl.compressedTexImage2D(a[0], a[1], ETC2_RGB8, a[3], a[4], a[5], data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      return gl.texImage2D(a[0], a[1], gl.RGBA8, a[3], a[4], 0, gl.RGBA, gl.UNSIGNED_BYTE, decodeEtc1(data, a[3], a[4]));
    },
    glCompressedTexSubImage2D: (a) => {
      const data = bytes(a[8], a[7]);
      if (a[6] !== ETC1_RGB8) return gl.compressedTexSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], a[6], data);
      const mode = etcMode();
      if (mode === 'etc1') return gl.compressedTexSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], ETC1_RGB8, data);
      if (mode === 'etc2') return gl.compressedTexSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], ETC2_RGB8, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      return gl.texSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], gl.RGBA, gl.UNSIGNED_BYTE, decodeEtc1(data, a[4], a[5]));
    },
    glCopyTexSubImage2D: (a) => gl.copyTexSubImage2D(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]),
    glGenerateMipmap: (a) => gl.generateMipmap(a[0]),
    glViewport: (a) => gl.viewport(a[0] | 0, a[1] | 0, a[2], a[3]),
    glColorMask: (a) => gl.colorMask(!!a[0], !!a[1], !!a[2], !!a[3]),
    glDepthMask: (a) => gl.depthMask(!!a[0]),
    glStencilMask: (a) => gl.stencilMask(a[0]),
    glClearColor: (a) => gl.clearColor(bitsToFloat(a[0]), bitsToFloat(a[1]), bitsToFloat(a[2]), bitsToFloat(a[3])),
    glClearDepthf: (a) => gl.clearDepth(bitsToFloat(a[0])),
    glClearStencil: (a) => gl.clearStencil(a[0]),
    glClear: (a) => gl.clear(a[0]),
    glEnable: (a) => gl.enable(a[0]),
    glDisable: (a) => gl.disable(a[0]),
    glCullFace: (a) => gl.cullFace(a[0]),
    glPolygonOffset: (a) => gl.polygonOffset(bitsToFloat(a[0]), bitsToFloat(a[1])),
    glBlendFunc: (a) => gl.blendFunc(a[0], a[1]),
    glBlendFuncSeparate: (a) => gl.blendFuncSeparate(a[0], a[1], a[2], a[3]),
    glDepthFunc: (a) => gl.depthFunc(a[0]),
    glStencilFunc: (a) => gl.stencilFunc(a[0], a[1] | 0, a[2]),
    glStencilOp: (a) => gl.stencilOp(a[0], a[1], a[2]),
  };
  let current = 0;
  const loc = (id) => programUniforms.get(current)?.locs[id] ?? null;
  fns.glCreateShader = (a) => add(gl.createShader(a[0]));

  function writeLog(text, bufSize, lenPtr, buf) {
    const b = encoder.encode(text ?? '');
    const n = Math.max(0, Math.min(b.length, bufSize - 1));
    if (buf && bufSize > 0) {
      const m = new Uint8Array(memory.buffer, buf, n + 1);
      m.set(b.subarray(0, n));
      m[n] = 0;
    }
    if (lenPtr) dv().setInt32(lenPtr, n, true);
  }

  function bind() {
    const x = getExports();
    impl = [];
    for (let i = 0; i < x.rt_gl_count(); i++) {
      const name = cstr(x.rt_gl_name(i));
      const f = fns[name];
      impl.push({ name, f: f ?? null, deep: DEEP.has(name), needsContext: name.startsWith('gl') });
    }
  }

  const args = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  return {
    js_gl(id, a0, a1, a2, a3, sp) {
      if (!impl) bind();
      const entry = impl[id];
      if (!entry.f || (!gl && entry.needsContext)) {
        log(`${entry.name} ${entry.f ? 'without a GL context' : 'is not implemented'}`);
        return 0;
      }
      args[0] = a0 >>> 0;
      args[1] = a1 >>> 0;
      args[2] = a2 >>> 0;
      args[3] = a3 >>> 0;
      if (entry.deep) {
        const p = sp >>> 0;
        within(p + 24);
        const w = p >>> 2;
        for (let i = 0; i < 6; i++) args[4 + i] = u32c[w + i];
      }
      const r = entry.f(args);
      return typeof r === 'number' ? r >>> 0 : 0;
    },
  };
}
