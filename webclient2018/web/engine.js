import { createBoot } from '../host/boot.mjs';
import { mountContent } from '../host/env.mjs';
import { replacePublicKeys, trustDomain } from '../host/keys.mjs';
import { fetchSync, startRuntime } from './runtime.js';
import { createSurface } from './surface.js';

const BASE = 0x01000000;
const GL = 'Java_com_roblox_engine_jni_NativeGLInterface_';
let boot = null;
let size = null;

const status = (text) => postMessage({ op: 'status', text });

async function start({ module, memory, config, layout, manifest, netPort }) {
  size = new Int32Array(config.size);
  const surface = createSurface(config.size);
  const { x, host: runtimeHost } = await startRuntime({ module, memory, config, tid: 1, netPort, getCanvas: surface.getCanvas, onFrame: surface.onFrame });
  const host = runtimeHost;
  javaHost = runtimeHost.java;
  status('Loading engine image');
  const image = fetchSync('out/image.bin');
  if (!image) throw new Error('image.bin is missing');
  replacePublicKeys(image, config.publicKeys);
  trustDomain(image, config.cookieDomain);
  const need = BASE + image.length + (64 << 20);
  if (memory.buffer.byteLength < need) memory.grow(Math.ceil((need - memory.buffer.byteLength) / 65536));
  new Uint8Array(memory.buffer, BASE, image.length).set(image);
  const count = x.rt_start();
  postMessage({ op: 'net', seqAddr: x.rt_net_seq(), ringSize: x.rt_net_ring_size() });
  mountContent(x, memory, manifest);
  status(`Running ${count} constructors`);
  for (let i = 0; i < count; i++) x.rt_run_init(i);
  x.rt_call4(layout.exports.JNI_OnLoad, x.rt_jni_vm(), 0, 0, 0);
  boot = createBoot({ x: { ...x, memory }, java: host.java, exports: layout.exports, config, log: (t) => postMessage({ op: 'log', tid: 1, fd: 2, text: t }) });
  status('Applying settings');
  boot.settings();
  boot.initClientSettings();
  boot.globalInit();
  const window = boot.surface();
  status('Joining game');
  boot.startGame({ surface: window, placeId: config.placeId, userId: config.user.id, accessCode: config.accessCode ?? '', gameId: config.gameId ?? '', joinType: config.joinType ?? 0 });
  boot.startGraphics(window, size[0], size[1]);
  boot.surfaceHandle = window;
  status('');
  if (config.touch) return;
  const started = Date.now();
  const nudge = setInterval(() => {
    if (realInput || Date.now() - started > NUDGE_MS) return clearInterval(nudge);
    input({ kind: 'move', x: Atomics.load(size, 0) / 2, y: Atomics.load(size, 1) / 2, dx: 0, dy: 0 });
  }, 250);
}

const NUDGE_MS = 60000;
let realInput = false;

const BUTTONS = { 0: 0, 1: 3, 2: 1 };
let javaHost = null;
const keyboard = new BroadcastChannel('rbx18-kbd');
let focus = null;

function boxInfo() {
  try {
    const h = boot.call(GL + 'nativeGetTextBoxInfo', []);
    return h ? javaHost.takeObject(h) ?? null : null;
  } catch (e) {
    postMessage({ op: 'log', tid: 1, fd: 2, text: `text box info failed: ${e?.stack ?? e}` });
    return null;
  }
}

keyboard.onmessage = (ev) => {
  const m = ev.data;
  if (!boot) return;
  if (m.op === 'show') {
    const ptr = BigInt.asUintN(64, BigInt(m.ptr));
    focus = [ptr & 0xffffffffn, ptr >> 32n];
    postMessage({ op: 'field', show: true, text: m.text ?? '', multiline: m.multiline, box: boxInfo() });
  } else if (m.op === 'move' && focus) postMessage({ op: 'field', box: boxInfo() });
  else if (m.op === 'hide' && focus) {
    focus = null;
    postMessage({ op: 'field', show: false });
  }
};

function typeText(m) {
  if (!focus) return;
  boot.call(GL + 'nativePassText', [...focus, javaHost.jstring(m.text), m.enter ? 1 : 0, m.cursor]);
  if (m.enter) focus = null;
}

function releaseText() {
  if (focus) boot.call(GL + 'nativeReleaseFocus', focus);
  focus = null;
}

function input(m) {
  if (!boot) return;
  const f = boot.float;
  const I = 'Java_com_roblox_engine_jni_NativeInputInterface_';
  if (m.kind === 'move') boot.call(I + 'nativePassMouseMove', [f(m.x), f(m.y), f(m.dx), f(m.dy)]);
  else if (m.kind === 'button') boot.call(I + 'nativePassMouseButton', [f(m.x), f(m.y), m.down ? 1 : 0, BUTTONS[m.button] ?? 0]);
  else if (m.kind === 'wheel') boot.call(I + 'nativePassMouseWheel', [f(m.x), f(m.y), f(m.delta)]);
  else if (m.kind === 'touch') boot.call(I + 'nativePassInput', [m.id, f(m.x), f(m.y), m.state, m.width, m.height]);
  else if (m.kind === 'tap') boot.call(I + 'nativePassTapGesture', [f(m.x), f(m.y)]);
  else if (m.kind === 'pan') boot.call(I + 'nativePassPanGesture', [m.state, f(m.x), f(m.y), f(m.dx), f(m.dy), f(0)]);
  else if (m.kind === 'pinch') boot.call(I + 'nativePassPinchGesture', [m.state, f(m.scale), f(0), f(m.x1), f(m.y1), f(m.x2), f(m.y2)]);
  else if (m.kind === 'text') typeText(m);
  else if (m.kind === 'release') releaseText();
  else if (m.kind === 'key') boot.call(GL + 'nativePassKeyEvent', [m.down ? 1 : 0, m.scan, m.code, m.repeat ? 1 : 0]);
  else if (m.kind === 'resize') {
    Atomics.store(size, 0, m.width);
    Atomics.store(size, 1, m.height);
    boot.updateGraphics(boot.surfaceHandle, m.width, m.height);
  }
}

onmessage = (ev) => {
  const m = ev.data;
  if (m.op === 'start') {
    start(m).catch((e) => postMessage({ op: 'fatal', text: String(e?.stack ?? e) }));
  } else if (m.op === 'input') {
    if (m.kind !== 'resize') realInput = true;
    try {
      input(m);
    } catch (e) {
      postMessage({ op: 'log', tid: 1, fd: 2, text: `input failed: ${e}` });
    }
  }
};
