const BUFFERS = 3;
const HIDDEN_FRAME_MS = 250;

export const canSuspend = typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';

export function createSurface(size, suspending) {
  let canvas = null;
  let direct = false;
  let gl = null;
  let packs = null;
  let shared = null;
  let frames = 0;
  let arrived = null;
  const view = new Int32Array(size);
  const width = () => Math.max(1, Atomics.load(view, 0));
  const height = () => Math.max(1, Atomics.load(view, 1));

  function fit() {
    const w = width();
    const h = height();
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  function prepare(w, h) {
    if (shared && shared.width === w && shared.height === h) return;
    const bytes = w * h * 4;
    const buffer = new SharedArrayBuffer(4 + bytes);
    shared = { width: w, height: h, buffer, taken: new Int32Array(buffer, 0, 1), pixels: new Uint8Array(buffer, 4), copy: new Uint8Array(bytes) };
    for (const p of packs ?? []) gl.deleteBuffer(p);
    packs = Array.from({ length: BUFFERS }, () => {
      const p = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
      return p;
    });
    frames = 0;
  }

  function read(w, h) {
    const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    if (bound) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    prepare(w, h);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packs[frames % BUFFERS]);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    frames++;
    if (frames >= BUFFERS && Atomics.load(shared.taken, 0) === 0) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packs[frames % BUFFERS]);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, shared.copy);
      shared.pixels.set(shared.copy);
      Atomics.store(shared.taken, 0, 1);
      postMessage({ op: 'frame', width: w, height: h, buffer: shared.buffer });
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    if (bound) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
  }

  function nextFrame() {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, HIDDEN_FRAME_MS);
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  function count() {
    if (Atomics.add(view, 2, 1) === 0) postMessage({ op: 'drawn' });
  }

  function claim() {
    if (direct) return undefined;
    canvas = null;
    gl = null;
    postMessage({ op: 'canvas', width: width(), height: height() });
    return new Promise((resolve) => {
      arrived = (offered) => {
        canvas = offered;
        direct = true;
        resolve();
      };
    });
  }

  async function show() {
    count();
    await nextFrame();
    fit();
  }

  function copyOut() {
    if (!canvas) return;
    gl ??= canvas.getContext('webgl2');
    if (!gl || gl.isContextLost()) return;
    count();
    read(canvas.width, canvas.height);
    fit();
  }

  return {
    receive: (offered) => arrived?.(offered),
    getSize: () => [width(), height()],
    getCanvas() {
      if (!canvas) canvas = new OffscreenCanvas(width(), height());
      return canvas;
    },
    canvas: suspending ? new WebAssembly.Suspending(claim) : () => {},
    present: suspending ? new WebAssembly.Suspending(() => (direct ? show() : copyOut())) : copyOut,
  };
}
