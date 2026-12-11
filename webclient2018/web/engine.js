import { createBoot } from '../host/boot.mjs';
import { mountContent } from '../host/env.mjs';
import { fetchSync, startRuntime } from './runtime.js';

const BASE = 0x01000000;
let boot = null;
let canvas = null;

const status = (text) => postMessage({ op: 'status', text });

async function start({ module, memory, config, offscreen, layout, manifest }) {
  canvas = offscreen;
  const { x, host } = await startRuntime({ module, memory, config, tid: 1, getCanvas: () => canvas, onFrame: () => {} });
  status('Loading engine image');
  const image = fetchSync('out/image.bin');
  if (!image) throw new Error('image.bin is missing');
  const need = BASE + image.length + (64 << 20);
  if (memory.buffer.byteLength < need) memory.grow(Math.ceil((need - memory.buffer.byteLength) / 65536));
  new Uint8Array(memory.buffer, BASE, image.length).set(image);
  const count = x.rt_start();
  postMessage({ op: 'net', seqAddr: x.rt_net_seq(), ringSize: x.rt_net_ring_size() });
  mountContent(x, memory, manifest);
  status(`Running ${count} constructors`);
  for (let i = 0; i < count; i++) x.rt_run_init(i);
  x.rt_call4(layout.exports.JNI_OnLoad, x.rt_jni_vm(), 0, 0, 0);
  boot = createBoot({ x, java: host.java, exports: layout.exports, config, log: (t) => postMessage({ op: 'log', tid: 1, fd: 2, text: t }) });
  status('Applying settings');
  boot.settings();
  boot.initClientSettings();
  boot.globalInit();
  const surface = boot.surface();
  status('Joining game');
  boot.startGame({ surface, placeId: config.placeId, userId: config.user.id, accessCode: config.accessCode ?? '', gameId: config.gameId ?? '', joinType: config.joinType ?? 0 });
  boot.startGraphics(surface, canvas.width, canvas.height);
  boot.surfaceHandle = surface;
  status('');
}

const BUTTONS = { 0: 0, 1: 2, 2: 1 };

function input(m) {
  if (!boot) return;
  const f = boot.float;
  const G = 'Java_com_roblox_engine_jni_NativeGLInterface_';
  const I = 'Java_com_roblox_engine_jni_NativeInputInterface_';
  if (m.kind === 'move') boot.call(I + 'nativePassMouseMove', [f(m.x), f(m.y), f(m.dx), f(m.dy)]);
  else if (m.kind === 'button') boot.call(I + 'nativePassMouseButton', [f(m.x), f(m.y), m.down ? 1 : 0, BUTTONS[m.button] ?? 0]);
  else if (m.kind === 'wheel') boot.call(I + 'nativePassMouseWheel', [f(m.x), f(m.y), f(m.delta)]);
  else if (m.kind === 'key') boot.call(G + 'nativePassKeyEvent', [m.down ? 1 : 0, m.code, m.unicode ?? 0, m.repeat ? 1 : 0]);
  else if (m.kind === 'resize') {
    canvas.width = m.width;
    canvas.height = m.height;
    boot.updateGraphics(boot.surfaceHandle, m.width, m.height);
  }
}

onmessage = (ev) => {
  const m = ev.data;
  if (m.op === 'start') {
    start(m).catch((e) => postMessage({ op: 'fatal', text: String(e?.stack ?? e) }));
  } else if (m.op === 'input') {
    try {
      input(m);
    } catch (e) {
      postMessage({ op: 'log', tid: 1, fd: 2, text: `input failed: ${e}` });
    }
  }
};
