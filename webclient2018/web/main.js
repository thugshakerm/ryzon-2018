import { createScreen } from './screen.js';
import { createAudioBuffer } from '../host/audio-table.mjs';
import { createAudioOut } from './audio-out.js';
import { createField } from './field.js';
import { createTouch } from './touch.js';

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
const statusEl = document.getElementById('status');
const canvasEl = document.getElementById('screen');
const fieldEl = document.getElementById('field');
const logs = [];

function setStatus(text) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

function log(tid, fd, text) {
  logs.push(`[${tid}] ${text}`);
  if (logs.length > 2000) logs.shift();
  (fd === 2 ? console.warn : console.log)(`[${tid}] ${text}`);
}

async function main() {
  if (!crossOriginIsolated) {
    setStatus(isSecureContext ? 'This page needs cross-origin isolation to run the game.' : 'Browsers only run the game over https, or with this address marked as secure. See SETUP.md.');
    return;
  }
  const params = new URLSearchParams(location.search);
  const configRes = await fetch(new URL(`config?placeId=${encodeURIComponent(params.get('placeId') ?? '0')}`, location.href), { credentials: 'include' });
  if (!configRes.ok) {
    setStatus({ 401: 'Sign in to play.', 503: 'The web client has not been built on this server yet.' }[configRes.status] ?? 'This game cannot be started right now.');
    return;
  }
  const config = await configRes.json();
  setStatus('Downloading the engine');
  const [module, layout, manifest] = await Promise.all([
    WebAssembly.compileStreaming(fetch(new URL('out/roblox.wasm', ROOT))),
    fetch(new URL('out/layout.json', ROOT)).then((r) => r.json()),
    fetch(new URL('out/content.json', ROOT)).then((r) => r.json()),
  ]);
  const memory = new WebAssembly.Memory({ initial: 4096, maximum: 65536, shared: true });
  const audio = createAudioOut();
  const threads = new Map();
  const waitingPorts = [];
  let net = null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvasEl.width = Math.round(innerWidth * dpr);
  canvasEl.height = Math.round(innerHeight * dpr);
  config.dpiScale = dpr;
  config.touch = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
  config.audioTable = createAudioBuffer();
  config.size = new SharedArrayBuffer(8);
  const size = new Int32Array(config.size);
  size[0] = canvasEl.width;
  size[1] = canvasEl.height;
  const screen = createScreen(canvasEl);

  let handleField = () => {};
  let left = false;
  function leave(message) {
    if (left) return;
    left = true;
    if (message) {
      setStatus(message);
      return;
    }
    engine.terminate();
    for (const w of threads.values()) w.terminate();
    location.assign(config.leaveUrl ?? '/home');
  }

  function onMessage(ev) {
    const m = ev.data;
    if (m.op === 'frame') {
      screen.show(m);
      setStatus('');
    } else if (m.op === 'leave') leave(m.message);
    else if (m.op === 'log') log(m.tid, m.fd, m.text);
    else if (m.op === 'status') setStatus(m.text);
    else if (m.op === 'fatal') {
      log('engine', 2, m.text);
      setStatus('The game stopped because of an error.');
    } else if (m.op === 'field') handleField(m);
    else if (m.op === 'audio') audio.handle(m.cmd, m.data);
    else if (m.op === 'spawn') spawnThread(m.tid, m.stackTop);
    else if (m.op === 'exit') threads.delete(m.tid);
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
    const netPort = netLine();
    w.postMessage({ module, memory, config, tid, stackTop, netPort }, [netPort]);
    threads.set(tid, w);
  }

  const engine = new Worker(new URL('engine.js', import.meta.url), { type: 'module' });
  engine.onmessage = onMessage;
  const netPort = netLine();
  engine.postMessage({ op: 'start', module, memory, config, layout, manifest, netPort }, [netPort]);

  const send = (m) => engine.postMessage({ op: 'input', ...m });
  const pos = (e) => {
    const r = canvasEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  canvasEl.addEventListener('mousemove', (e) => send({ kind: 'move', ...pos(e), dx: e.movementX, dy: e.movementY }));
  canvasEl.addEventListener('mousedown', (e) => {
    audio.resume();
    send({ kind: 'button', ...pos(e), down: true, button: e.button });
  });
  window.addEventListener('mouseup', (e) => send({ kind: 'button', ...pos(e), down: false, button: e.button }));
  canvasEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    send({ kind: 'wheel', ...pos(e), delta: -Math.sign(e.deltaY) });
  }, { passive: false });
  createTouch(canvasEl, (m) => {
    if (m.kind === 'touch' && m.state === 2) audio.resume();
    send(m);
  });
  const held = new Map();
  const releaseHeld = () => {
    for (const m of held.values()) send({ ...m, down: false, repeat: false });
    held.clear();
  };
  handleField = createField(fieldEl, canvasEl, { send, onFocus: releaseHeld });
  const key = (down) => (e) => {
    if (e.target === fieldEl) return;
    const code = KEYCODES[e.code];
    if (code === undefined) return;
    if (!(e.ctrlKey && (e.code === 'KeyR' || e.code === 'KeyW'))) e.preventDefault();
    audio.resume();
    const m = { kind: 'key', down, code, scan: SCANCODES[e.code] ?? 0, repeat: e.repeat };
    if (down && e.code === 'Slash' && !e.repeat) releaseHeld();
    if (down) held.set(code, m);
    else held.delete(code);
    send(m);
  };
  window.addEventListener('keydown', key(true));
  window.addEventListener('keyup', key(false));
  window.addEventListener('blur', releaseHeld);
  window.addEventListener('resize', () => {
    send({ kind: 'resize', width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr) });
  });
  window.rbx18 = { logs, threads };
}

main().catch((e) => {
  log('page', 2, String(e?.stack ?? e));
  setStatus('The game could not be started.');
});
