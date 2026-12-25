import { createBoot } from '../host/boot.mjs';
import { mountContent } from '../host/env.mjs';
import { replacePublicKeys, trustDomain } from '../host/keys.mjs';
import { fillScript, installScript } from '../host/scripts.mjs';
import { fetchSync, startRuntime } from './runtime.js';
import { createSurface } from './surface.js';

const BASE = 0x01000000;
const GL = 'Java_com_roblox_engine_jni_NativeGLInterface_';
let boot = null;
let size = null;

const status = (text) => postMessage({ op: 'status', text });

async function start({ module, memory, config, layout, manifest, netPort }) {
  size = new Int32Array(config.size);
  const surface = createSurface(config.size, false);
  const { x, host: runtimeHost } = await startRuntime({ module, memory, config, tid: 1, netPort, surface });
  const host = runtimeHost;
  javaHost = runtimeHost.java;
  listenForText(config.pageId);
  const image = fetchSync(`out/image.bin?v=${config.versions?.['image.bin'] ?? ''}`);
  if (!image) throw new Error('image.bin is missing');
  replacePublicKeys(image, config.publicKeys);
  trustDomain(image, config.cookieDomain);
  const need = BASE + image.length + (64 << 20);
  if (memory.buffer.byteLength < need) memory.grow(Math.ceil((need - memory.buffer.byteLength) / 65536));
  new Uint8Array(memory.buffer, BASE, image.length).set(image);
  const count = x.rt_start();
  const slot = { x, memory, base: BASE, size: image.length };
  const settings = fetchSync(`web/SavedSettings.rsb?v=${config.scripts.settings}`);
  const settingsAt = installScript({ ...slot, code: fillScript(settings, SETTINGS_ROOM, config.savedSettings ?? '{}'), takes: 'CoreScripts/Topbar', spare: 'ServerCoreScripts/ServerSocialScript' });
  writeSettings = (text) => new Uint8Array(memory.buffer, settingsAt, settings.length).set(fillScript(settings, SETTINGS_ROOM, text));
  installScript({ ...slot, code: fetchSync(`web/AppFlags.rsb?v=${config.scripts.app}`), takes: 'LuaApp/FlagSettings', spare: 'Shell/AchievementManager' });
  installScript({ ...slot, code: fetchSync(`web/NativePage.rsb?v=${config.scripts.page}`), takes: 'LuaApp/Components/RoactDummyPageWrap', spare: 'Shell/AccountLinkingView' });
  installScript({ ...slot, code: fetchSync(`web/Events.rsb?v=${config.scripts.events}`), takes: 'LuaApp/Thunks/SponsoredEvents', spare: 'Shell/AccountScreen' });
  if (config.voice) installScript({ ...slot, code: fetchSync(`web/VoiceChat.rsb?v=${config.scripts.voice}`), takes: 'CoreScripts/VehicleHud', spare: 'CoreScripts/HealthScript' });
  postMessage({ op: 'net', seqAddr: x.rt_net_seq(), ringSize: x.rt_net_ring_size() });
  mountContent(x, memory, manifest);
  for (let i = 0; i < count; i++) x.rt_run_init(i);
  x.rt_call4(layout.exports.JNI_OnLoad, x.rt_jni_vm(), 0, 0, 0);
  boot = createBoot({ x: { ...x, memory }, java: host.java, exports: layout.exports, config, log: (t) => postMessage({ op: 'log', tid: 1, fd: 2, text: t }) });
  boot.settings();
  boot.initClientSettings();
  boot.globalInit();
  status('Joining game');
  boot.config = config;
  begin(config.app ? 'app' : 'game', config);
  postMessage({ op: 'started' });
}

const SETTINGS_ROOM = 1024;
const NUDGE_MS = 60000;
let realInput = false;

function begin(to, { placeId, accessCode, gameId, joinType }) {
  const { config } = boot;
  config.touch = to === 'app' || config.touchScreen;
  const surface = boot.surface();
  if (to === 'app') {
    boot.startApp({ surface, user: config.user });
    appSizes();
  } else boot.startGame({ surface, placeId, userId: config.user.id, accessCode: accessCode ?? '', gameId: gameId ?? '', joinType: joinType ?? 0 });
  boot.startGraphics(surface, size[0], size[1]);
  boot.surfaceHandle = surface;
  running = to;
  nudgeMouse();
}

function appSizes() {
  boot.appSizes(Math.round(size[0] / boot.config.dpiScale), 0, APP_TOP_BAR, 0, 0);
}

function end() {
  releaseText();
  boot.call(GL + 'nativeShutDownGraphics', [boot.surfaceHandle]);
  if (running === 'app') boot.stopApp();
  else boot.stopGame();
  Atomics.store(size, 2, 0);
}

function enter(m) {
  end();
  if (m.cookies) boot.config.cookies = m.cookies;
  if (m.savedSettings) writeSettings(m.savedSettings);
  begin(m.to, m);
  postMessage({ op: 'entered' });
}

function nudgeMouse() {
  clearInterval(nudging);
  realInput = false;
  if (boot.config.touch) return;
  const started = Date.now();
  nudging = setInterval(() => {
    if (realInput || Date.now() - started > NUDGE_MS) return clearInterval(nudging);
    input({ kind: 'move', x: Atomics.load(size, 0) / 2, y: Atomics.load(size, 1) / 2, dx: 0, dy: 0 });
  }, 250);
}

const APP_TOP_BAR = 44;
let nudging = 0;
let running = '';
let writeSettings = () => {};

const BUTTONS = { 0: 0, 1: 3, 2: 1 };
let javaHost = null;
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

const onKeyboard = (ev) => {
  const m = ev.data;
  if (!boot) return;
  if (m.op === 'show') {
    const ptr = BigInt.asUintN(64, BigInt(m.ptr));
    focus = [ptr & 0xffffffffn, ptr >> 32n];
    postMessage({ op: 'field', show: true, text: m.text ?? '', multiline: m.multiline, box: boxInfo() });
    syncText(m.text ?? '', [...(m.text ?? '')].length);
  } else if (m.op === 'move' && focus) postMessage({ op: 'field', box: boxInfo() });
  else if (m.op === 'hide' && focus) {
    focus = null;
    postMessage({ op: 'field', show: false });
  }
};

function listenForText(pageId) {
  new BroadcastChannel(`rbx18-kbd-${pageId}`).onmessage = onKeyboard;
}

function syncText(text, cursor) {
  boot.call(GL + 'syncTextboxTextAndCursorPosition', [javaHost.jstring(text), cursor]);
}

function typeText(m) {
  if (!focus) return;
  syncText(m.text, m.cursor);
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
  else if (m.kind === 'connection') boot.call(GL + 'nativeBroadcastConnection', [m.connected ? 1 : 0, javaHost.jstring(String(m.sequence))]);
  else if (m.kind === 'event') boot.call(GL + 'nativeBroadcastEventWithNamespace', [m.namespace, m.detail, m.type].map((v) => javaHost.jstring(v)));
  else if (m.kind === 'keyboard') boot.keyboardSize(m.visible, m.top, m.width, m.height);
  else if (m.kind === 'back') boot.call(GL + 'nativeHandleBackPressed', []);
  else if (m.kind === 'release') releaseText();
  else if (m.kind === 'key') boot.call(GL + 'nativePassKeyEvent', [m.down ? 1 : 0, m.scan, m.code, m.repeat ? 1 : 0]);
  else if (m.kind === 'resize') {
    Atomics.store(size, 0, m.width);
    Atomics.store(size, 1, m.height);
    boot.updateGraphics(boot.surfaceHandle, m.width, m.height);
    if (running === 'app') appSizes();
  }
}

onmessage = (ev) => {
  const m = ev.data;
  if (m.op === 'start') {
    start(m).catch((e) => postMessage({ op: 'fatal', text: String(e?.stack ?? e) }));
  } else if (m.op === 'enter') {
    try {
      enter(m);
    } catch (e) {
      postMessage({ op: 'fatal', text: `could not switch: ${e?.stack ?? e}` });
    }
  } else if (m.op === 'input') {
    if (!['resize', 'event', 'connection', 'keyboard'].includes(m.kind)) realInput = true;
    try {
      input(m);
    } catch (e) {
      postMessage({ op: 'log', tid: 1, fd: 2, text: `input failed: ${e}` });
    }
  }
};
