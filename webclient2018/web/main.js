import { createScreen } from './screen.js';
import { createAudioBuffer } from '../host/audio-table.mjs';
import { createAudioOut } from './audio-out.js';
import { createField } from './field.js';
import { createSavedSettings } from './saved.js';
import { createVoice } from './voice.js';
import { createHub } from './hub.js';
import { createLoading } from './loading.js';
import { createApp } from './app.js';
import { createTouch } from './touch.js';
import { holdLandscape, isPhone, startAllowed, startWorked, watchKeyboard } from './phone.js';
import { PRELOAD } from './preload.js';

const KEYCODES = {
  Digit0: 7, Digit1: 8, Digit2: 9, Digit3: 10, Digit4: 11, Digit5: 12, Digit6: 13, Digit7: 14, Digit8: 15, Digit9: 16,
  ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22,
  Comma: 55, Period: 56, AltLeft: 57, AltRight: 58, ShiftLeft: 59, ShiftRight: 60, Tab: 61, Space: 62,
  Enter: 66, Backspace: 67, Backquote: 68, Minus: 69, Equal: 70, BracketLeft: 71, BracketRight: 72, Backslash: 73,
  Semicolon: 74, Quote: 75, Slash: 76, PageUp: 92, PageDown: 93, Escape: 111, Delete: 112,
  ControlLeft: 113, ControlRight: 114, CapsLock: 115, Home: 122, End: 123, Insert: 124,
  F1: 131, F2: 132, F3: 133, F4: 134, F5: 135, F6: 136, F7: 137, F8: 138, F9: 139, F10: 140, F11: 141, F12: 142,
};
for (let i = 0; i < 26; i++) KEYCODES[`Key${String.fromCharCode(65 + i)}`] = 29 + i;

const SCANCODES = {
  Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11,
  Minus: 12, Equal: 13, Backspace: 14, Tab: 15, KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22,
  KeyI: 23, KeyO: 24, KeyP: 25, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, KeyA: 30, KeyS: 31,
  KeyD: 32, KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40, Backquote: 41,
  ShiftLeft: 42, Backslash: 43, KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50, Comma: 51,
  Period: 52, Slash: 53, ShiftRight: 54, AltLeft: 56, Space: 57, CapsLock: 58, F1: 59, F2: 60, F3: 61, F4: 62, F5: 63,
  F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, F11: 87, F12: 88, ControlRight: 97, AltRight: 100, Home: 102, ArrowUp: 103,
  PageUp: 104, ArrowLeft: 105, ArrowRight: 106, End: 107, ArrowDown: 108, PageDown: 109, Insert: 110, Delete: 111,
};

const ROOT = new URL('../', import.meta.url);
const canvasEl = document.getElementById('screen');
const fieldEl = document.getElementById('field');
const logs = [];

const query = new URLSearchParams([...new URLSearchParams(location.search)].map(([k, v]) => [k.toLowerCase(), v]));
const isAppPath = () => /^\/app\/?$/i.test(location.pathname);
let mode = isAppPath() ? 'app' : 'game';
const inApp = () => mode === 'app';
const CLASSIC_HOME = '/home?classic=1';
let leaveUrl = inApp() ? CLASSIC_HOME : '/home';
let closeLoading = () => location.replace(leaveUrl);
document.body.classList.toggle('app', inApp());
const loading = createLoading(document.getElementById('loading'), () => closeLoading());

function log(tid, fd, text) {
  logs.push(`[${tid}] ${text}`);
  if (logs.length > 2000) logs.shift();
  (fd === 2 ? console.warn : console.log)(`[${tid}] ${text}`);
}

const SEND_BUTTON_INSET = 15;
const TAP_MS = 60;
const SWITCH_LIMIT_MS = 25000;
const GOODBYE_LIMIT_MS = 2500;
const RECOVER_ONCE_MS = 30000;
const STOPPED = 'The game stopped because of an error.';
const HAVE_ENGINE = 'rbx18-engine';

async function loadEngine(url, size) {
  let known = null;
  try {
    known = localStorage.getItem(HAVE_ENGINE);
  } catch {
    known = null;
  }
  if (known === url.search) return WebAssembly.compileStreaming(fetch(url));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the engine answered ${res.status}`);
  let got = 0;
  let shown = -1;
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      got += chunk.length;
      const percent = Math.min(100, Math.floor((got / size) * 100));
      if (percent !== shown) loading.message(`Downloading ${(shown = percent)}%`);
      controller.enqueue(chunk);
    },
  }));
  const module = await WebAssembly.compileStreaming(new Response(counted, { headers: { 'Content-Type': 'application/wasm' } }));
  try {
    localStorage.setItem(HAVE_ENGINE, url.search);
  } catch {
    return module;
  }
  return module;
}

async function setFullscreen(on) {
  if (on === Boolean(document.fullscreenElement)) return;
  try {
    if (!on) return void (await document.exitFullscreen());
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await navigator.keyboard?.lock?.(['Escape']);
  } catch (error) {
    log('page', 2, `fullscreen: ${error?.message ?? error}`);
  }
}

async function fetchConfig(placeId) {
  const res = await fetch(new URL(`config?${new URLSearchParams(placeId ? { placeId } : { app: 1 })}`, import.meta.url), { credentials: 'include' });
  if (res.ok) return { config: await res.json() };
  return { error: { 401: 'Sign in to play.', 404: 'This game does not exist.', 503: 'The web client has not been built on this server yet.' }[res.status] ?? 'This game cannot be started right now.' };
}

const phone = isPhone();

function mobilePages() {
  const wanted = new URL(query.get('open') ?? CLASSIC_HOME, location.origin);
  wanted.searchParams.set('classic', '1');
  location.replace(wanted.origin === location.origin ? wanted.pathname + wanted.search + wanted.hash : CLASSIC_HOME);
}

async function main() {
  if (phone && inApp() && (!crossOriginIsolated || !startAllowed())) return mobilePages();
  if (!crossOriginIsolated) {
    loading.error(isSecureContext ? 'This page needs cross-origin isolation to run the game.' : 'Browsers only run the game over https, or with this address marked as secure. See SETUP.md.');
    return;
  }
  const first = await fetchConfig(inApp() ? '' : query.get('placeid') ?? '0');
  if (!first.config) {
    loading.error(first.error);
    return;
  }
  const { config } = first;
  if (!inApp()) leaveUrl = config.leaveUrl;
  document.title = config.place.name;
  if (!inApp()) loading.place(config.place);
  const versions = config.versions;
  const file = (name) => new URL(`out/${name}?v=${versions[name]}`, ROOT);
  fetch(file('image.bin'), { priority: 'high' }).then((r) => r.arrayBuffer()).catch(() => {});
  for (const path of PRELOAD) fetch(new URL(`content/${path}?v=${versions['content.json']}`, ROOT), { priority: 'low' }).then((r) => r.arrayBuffer()).catch(() => {});
  const [module, layout, manifest] = await Promise.all([
    loadEngine(file('roblox.wasm'), config.engineSize),
    fetch(file('layout.json')).then((r) => r.json()),
    fetch(file('content.json')).then((r) => r.json()),
  ]);
  const memory = new WebAssembly.Memory({ initial: 4096, maximum: 65536, shared: true });
  const audio = createAudioOut();
  const threads = new Map();
  const waitingPorts = [];
  let net = null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  config.dpiScale = dpr;
  config.phone = phone;
  config.touchScreen = (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches);
  config.audioTable = createAudioBuffer();
  config.pageId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('');
  config.size = new SharedArrayBuffer(12);
  const size = new Int32Array(config.size);
  size[0] = Math.round(innerWidth * dpr);
  size[1] = Math.round(innerHeight * dpr);
  const screen = createScreen(canvasEl);

  let handleField = () => {};
  let opening = false;
  let hub = null;
  const saved = createSavedSettings(config.user.id);
  config.savedSettings = saved.text();
  let voice = null;
  let app = null;
  let started = false;
  let broken = false;
  let guard = 0;
  let switching = false;
  let afterGoodbye = null;
  let appStopping = false;

  function leave(message) {
    if (inApp() || switching) return;
    voice?.leave();
    voice = null;
    if (message) loading.error(message);
    else if (loading.showing()) loading.error('This game could not be started. Please try again in a moment.');
    else if (config.appSite) openApp({ leaving: true });
    else location.assign(leaveUrl);
  }

  function crashed(text) {
    log('engine', 2, text);
    if (broken) return;
    broken = true;
    const last = Number(sessionStorage.getItem('recovered') ?? 0);
    if ((switching || inApp()) && Date.now() - last > RECOVER_ONCE_MS) {
      sessionStorage.setItem('recovered', String(Date.now()));
      location.replace(inApp() ? '/app' : location.pathname + location.search);
      return;
    }
    voice?.leave();
    voice = null;
    if (!loading.showing()) loading.show();
    loading.error(STOPPED);
  }

  function goodbye() {
    const go = afterGoodbye;
    afterGoodbye = null;
    go?.();
  }

  function switchTo(to, more = {}, leaving = false) {
    mode = to;
    switching = true;
    appStopping = to === 'game';
    voice?.leave();
    voice = null;
    releaseHeld();
    handleField({ show: false });
    document.body.classList.toggle('app', inApp());
    if (phone) holdLandscape(!inApp());
    loading.show();
    clearTimeout(guard);
    if (inApp()) guard = setTimeout(() => location.replace('/app'), SWITCH_LIMIT_MS);
    goodbye();
    const go = () => engine.postMessage({ op: 'enter', to, savedSettings: saved.text(), ...more });
    if (!leaving) return void go();
    afterGoodbye = go;
    setTimeout(() => afterGoodbye === go && goodbye(), GOODBYE_LIMIT_MS);
  }

  function openApp({ moved = false, leaving = false } = {}) {
    if (inApp()) return;
    if (!started || broken) {
      location.replace('/app');
      return;
    }
    if (!moved) history.replaceState(null, '', '/app');
    document.title = 'RYZON';
    app ??= makeApp();
    switchTo('app', {}, leaving);
  }

  async function openGame(address, { moved = false } = {}) {
    if (opening) return;
    opening = true;
    try {
      const reply = await fetch(address, { credentials: 'include' });
      const target = new URL(reply.url);
      const placeId = [...target.searchParams].find(([k]) => k.toLowerCase() === 'placeid')?.[1];
      const next = started && !broken && reply.ok && /^\/play\/?$/i.test(target.pathname) && placeId ? await fetchConfig(placeId) : {};
      if (!next.config && inApp() && !/^\/play\/?$/i.test(target.pathname)) {
        app.open(target.pathname + target.search);
        return;
      }
      if (!next.config) {
        location.assign(address);
        return;
      }
      if (!moved) history.pushState(null, '', target.pathname + target.search);
      document.title = next.config.place.name;
      app?.close();
      switchTo('game', { placeId: next.config.placeId, cookies: next.config.cookies });
      loading.place(next.config.place);
      if (next.config.voice) voice = makeVoice(next.config);
    } finally {
      opening = false;
    }
  }

  closeLoading = () => {
    if (inApp()) location.replace(CLASSIC_HOME);
    else if (config.appSite) openApp();
    else location.replace(leaveUrl);
  };
  window.openHere = (address) => {
    if (/^\/app\/?$/i.test(address)) openApp();
    else openGame(address);
  };
  window.addEventListener('popstate', () => {
    if (isAppPath()) openApp({ moved: true });
    else if (inApp()) openGame(location.pathname + location.search, { moved: true });
  });

  function onMessage(ev) {
    const m = ev.data;
    if (m.op === 'frame') {
      screen.show(m);
    } else if (m.op === 'drawn') {
      if (!inApp()) loading.handOver(screen.sample);
    }
    else if (m.op === 'canvas') {
      const canvas = screen.offer(m.width, m.height);
      ev.target.postMessage({ op: 'canvas', canvas }, [canvas]);
    } else if (m.op === 'leave') leave(m.message);
    else if (m.op === 'left') {
      if (afterGoodbye) goodbye();
      else if (appStopping) appStopping = false;
      else leave();
    }
    else if (m.op === 'started') started = true;
    else if (m.op === 'entered') switching = false;
    else if (m.op === 'log') log(m.tid, m.fd, m.text);
    else if (m.op === 'status') loading.message('');
    else if (m.op === 'fatal') {
      crashed(m.text);
    } else if (m.op === 'field') handleField(m);
    else if (m.op === 'audio') audio.handle(m.cmd, m.data);
    else if (m.op === 'fullscreen') setFullscreen(m.on);
    else if (m.op === 'notification') {
      if (inApp()) app.onNotification(m.type, m.data);
      saved.onNotification(m.data);
      voice?.onNotification(m.data);
    }
    else if (m.op === 'spawn') spawnThread(m.tid, m.stackTop);
    else if (m.op === 'exit') {
      if (threads.get(m.tid) === ev.target) threads.delete(m.tid);
    }
    else if (m.op === 'net') {
      net = new Worker(new URL('net.js', import.meta.url), { type: 'module' });
      net.onmessage = onMessage;
      const ports = waitingPorts.splice(0);
      net.postMessage({ memory, seqAddr: m.seqAddr, ringSize: m.ringSize, relayUrl: config.relayUrl, ports }, ports);
    }
  }

  function netLine() {
    const { port1, port2 } = new MessageChannel();
    if (net) net.postMessage({ port: port2 }, [port2]);
    else waitingPorts.push(port2);
    return port1;
  }

  function spawnThread(tid, stackTop) {
    const w = new Worker(new URL('thread.js', import.meta.url), { type: 'module' });
    w.onmessage = onMessage;
    w.onerror = (e) => crashed(`thread ${tid}: ${e.message}`);
    const netPort = netLine();
    w.postMessage({ module, memory, config, tid, stackTop, netPort }, [netPort]);
    threads.set(tid, w);
  }

  const engine = new Worker(new URL('engine.js', import.meta.url), { type: 'module' });
  engine.onmessage = onMessage;
  const netPort = netLine();
  engine.postMessage({ op: 'start', module, memory, config, layout, manifest, netPort }, [netPort]);

  const send = (m) => engine.postMessage({ op: 'input', ...m });
  const makeVoice = ({ voice: { url }, user }) => createVoice({ url, userId: user.id, send, onSpeaker: audio.useSpeaker });
  async function showBadge(type) {
    let count = 0;
    if (type !== 'NotificationsRead') {
      const reply = await fetch(`${config.notificationsUrl}/v2/stream-notifications/unread-count`, { credentials: 'include' }).catch(() => null);
      if (!reply?.ok) return;
      count = (await reply.json()).unreadNotifications;
    }
    if (inApp()) send({ kind: 'event', namespace: 'UpdateNotificationBadge', detail: JSON.stringify({ badgeString: String(count) }), type: 'NotificationIcon' });
  }
  const openHub = () => createHub({
    base: config.realtimeUrl,
    onConnection: (connected, sequence) => inApp() && send({ kind: 'connection', connected, sequence }),
    onEvent: (namespace, detail, type) => {
      if (!inApp()) return;
      send({ kind: 'event', namespace, detail, type });
      if (namespace === 'NotificationStream') showBadge(type);
    },
  });
  const makeApp = () => createApp({
    user: config.user,
    base: `${location.origin}/`,
    view: document.getElementById('web'),
    event: (namespace, detail, type) => send({ kind: 'event', namespace, detail, type }),
    back: () => send({ kind: 'back' }),
    play: openGame,
    onReady: () => {
      startWorked();
      if (!loading.showing()) return;
      clearTimeout(guard);
      loading.finish();
      const wanted = query.get('open');
      if (wanted) {
        query.delete('open');
        history.replaceState(null, '', '/app');
        app.open(wanted);
      }
      if (hub) hub.repeat();
      else hub = openHub();
    },
  });
  if (inApp()) app = makeApp();
  else if (config.voice) voice = makeVoice(config);
  const resume = () => {
    audio.resume();
    voice?.resume();
  };
  const pos = (e) => {
    const r = canvasEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  canvasEl.addEventListener('mousemove', (e) => !inApp() && send({ kind: 'move', ...pos(e), dx: e.movementX, dy: e.movementY }));
  canvasEl.addEventListener('mousedown', (e) => {
    resume();
    if (inApp()) app.touched();
    else send({ kind: 'button', ...pos(e), down: true, button: e.button });
  });
  window.addEventListener('mouseup', (e) => !inApp() && send({ kind: 'button', ...pos(e), down: false, button: e.button }));
  canvasEl.addEventListener('wheel', (e) => {
    if (inApp()) return;
    e.preventDefault();
    send({ kind: 'wheel', ...pos(e), delta: -Math.sign(e.deltaY) });
  }, { passive: false });
  const tap = (clientX, clientY) => {
    const at = { bubbles: true, cancelable: true, button: 0, clientX, clientY };
    canvasEl.dispatchEvent(new MouseEvent('mousedown', at));
    setTimeout(() => canvasEl.dispatchEvent(new MouseEvent('mouseup', at)), TAP_MS);
  };
  canvasEl.addEventListener('touchstart', () => inApp() && app.touched(), { passive: true });
  createTouch(canvasEl, (m) => {
    if (m.kind === 'touch' && m.state === 2) resume();
    send(m);
  }, { mouse: inApp });
  const held = new Map();
  const releaseHeld = () => {
    for (const m of held.values()) send({ ...m, down: false, repeat: false });
    held.clear();
  };
  const field = createField(fieldEl, canvasEl, { send, onFocus: releaseHeld, inApp, onSubmit: (y) => tap(canvasEl.clientWidth - SEND_BUTTON_INSET, y) });
  handleField = field.update;
  canvasEl.addEventListener('mousedown', (e) => e.isTrusted && field.pressed(e.clientX, e.clientY), { capture: true });
  const key = (down) => (e) => {
    if (e.target === fieldEl) return;
    if (e.code === 'F11') {
      e.preventDefault();
      if (down && !e.repeat) setFullscreen(!document.fullscreenElement);
      return;
    }
    if (inApp()) {
      if (down && e.code === 'Escape') app.back();
      return;
    }
    const code = KEYCODES[e.code];
    if (code === undefined) return;
    if (!(e.ctrlKey && (e.code === 'KeyR' || e.code === 'KeyW'))) e.preventDefault();
    resume();
    const m = { kind: 'key', down, code, scan: SCANCODES[e.code] ?? 0, repeat: e.repeat };
    if (down && e.code === 'Slash' && !e.repeat) releaseHeld();
    if (down) held.set(code, m);
    else held.delete(code);
    send(m);
  };
  window.addEventListener('keydown', key(true));
  window.addEventListener('keyup', key(false));
  window.addEventListener('blur', releaseHeld);
  watchKeyboard(send);
  window.addEventListener('resize', () => {
    send({ kind: 'resize', width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr) });
  });
  window.rbx18 = { memory: () => memory.buffer.byteLength, logs, threads, frames: () => Atomics.load(size, 2), voice: () => voice?.state() ?? null };
}

main().catch((e) => {
  log('page', 2, String(e?.stack ?? e));
  if (phone && inApp()) return mobilePages();
  loading.error('The game could not be started.');
});
