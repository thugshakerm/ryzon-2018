import { createJava } from './java.mjs';
import { createGL } from './gl.mjs';

const CLOCK_BASE = 1700000000000;
import { createAudio } from './audio.mjs';
import { netClient } from './net-worker.mjs';

const NO_SURFACE = { getCanvas: () => null, getSize: () => [1280, 720], canvas() {}, present() {} };

export class GuestAbort extends Error {}

const decoder = new TextDecoder();
const math1 = [Math.sin, Math.cos, Math.tan, Math.asin, Math.acos, Math.atan, Math.exp, Math.log, Math.log10, Math.sinh, Math.cosh, Math.tanh, (v) => 2 ** v, Math.log2, Math.cbrt];
const math2 = [Math.pow, Math.atan2, (a, b) => a % b];

export function createEnv({ memory, config, write, spawn, log, loadFile, surface = NO_SURFACE, audioSink, netPort }) {
  let x;
  const java = createJava(() => x, config, log);
  const glHost = createGL({ memory, getExports: () => x, getCanvas: surface.getCanvas, getSize: surface.getSize, log });
  const audio = createAudio({ memory, getExports: () => x, log, sink: audioSink, buffer: config.audioTable });
  const net = netClient(memory, netPort);
  const env = {
    memory,
    js_jni_call: java.js_jni_call,
    js_jni_field: java.js_jni_field,
    js_gl: glHost.js_gl,
    js_canvas: surface.canvas,
    js_present: surface.present,
    js_fmod: audio.js_fmod,
    js_net: net.js_net,
    js_write(fd, ptr, len) {
      write(fd, decoder.decode(new Uint8Array(memory.buffer, ptr, len).slice()));
    },
    js_fullscreen: (on) => config.onFullscreen?.(Boolean(on)),
    js_abort() { throw new GuestAbort('guest aborted'); },
    js_now_ms: () => performance.timeOrigin + performance.now() - CLOCK_BASE,
    js_wall_ms: () => Date.now(),
    js_math1: (op, a) => math1[op](a),
    js_math2: (op, a, b) => math2[op](a, b),
    js_trace(kind, a, b) { log(`trace ${kind} ${a.toString(16)} ${b.toString(16)}`); },
    js_thread_spawn: (tid, stackTop) => (spawn(tid, stackTop) ? 1 : 0),
    js_random(dest, len) {
      const tmp = new Uint8Array(len);
      for (let i = 0; i < len; i += 65536) crypto.getRandomValues(tmp.subarray(i, Math.min(len, i + 65536)));
      new Uint8Array(memory.buffer, dest, len).set(tmp);
    },
    js_fs_load(pathP, dest, size) {
      const u8 = new Uint8Array(memory.buffer);
      let e = pathP;
      while (u8[e]) e++;
      const path = decoder.decode(u8.slice(pathP, e));
      const data = loadFile(path);
      if (!data) return 0;
      new Uint8Array(memory.buffer, dest, Math.min(size, data.length)).set(data.subarray(0, size));
      return 1;
    },
  };
  return {
    env,
    java,
    audio,
    net,
    bind(exports) { x = exports; },
  };
}

export const FILES_DIR = '/data/data/com.roblox.client/files';
export const CACHE_DIR = '/data/data/com.roblox.client/cache';

export function mountContent(x, memory, entries) {
  const encoder = new TextEncoder();
  const scratch = x.rt_malloc_export(4096);
  const add = (path, size, dir) => {
    const b = encoder.encode(path);
    const u8 = new Uint8Array(memory.buffer, scratch, b.length + 1);
    u8.set(b);
    u8[b.length] = 0;
    x.rt_vfs_add(scratch, size, dir ? 1 : 0);
  };
  add(FILES_DIR, 0, true);
  add(CACHE_DIR, 0, true);
  for (const [path, size, dir] of entries) add(`${FILES_DIR}/${path}`, size, dir);
}
