import { createAudioOut } from './audio-out.js';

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

const ROOT = new URL('../', import.meta.url);
const statusEl = document.getElementById('status');
const canvasEl = document.getElementById('screen');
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
    setStatus('This page needs cross-origin isolation to run the game.');
    return;
  }
  const params = new URLSearchParams(location.search);
  const configRes = await fetch(new URL(`config?placeId=${encodeURIComponent(params.get('placeId') ?? '0')}`, location.href), { credentials: 'include' });
  if (!configRes.ok) {
    setStatus(configRes.status === 401 ? 'Sign in to play.' : 'This game cannot be started right now.');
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

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvasEl.width = Math.round(innerWidth * dpr);
  canvasEl.height = Math.round(innerHeight * dpr);
  const offscreen = canvasEl.transferControlToOffscreen();

  function onMessage(ev) {
    const m = ev.data;
    if (m.op === 'log') log(m.tid, m.fd, m.text);
    else if (m.op === 'status') setStatus(m.text);
    else if (m.op === 'fatal') {
      log('engine', 2, m.text);
      setStatus('The game stopped because of an error.');
    } else if (m.op === 'audio') audio.handle(m.cmd, m.data);
    else if (m.op === 'spawn') spawnThread(m.tid, m.stackTop);
    else if (m.op === 'exit') threads.delete(m.tid);
    else if (m.op === 'net') {
      const net = new Worker(new URL('net.js', import.meta.url), { type: 'module' });
      net.onmessage = onMessage;
      net.postMessage({ memory, seqAddr: m.seqAddr, ringSize: m.ringSize, relayUrl: config.relayUrl });
    }
  }

  function spawnThread(tid, stackTop) {
    const w = new Worker(new URL('thread.js', import.meta.url), { type: 'module' });
    w.onmessage = onMessage;
    w.postMessage({ module, memory, config, tid, stackTop });
    threads.set(tid, w);
  }

  const engine = new Worker(new URL('engine.js', import.meta.url), { type: 'module' });
  engine.onmessage = onMessage;
  engine.postMessage({ op: 'start', module, memory, config, offscreen, layout, manifest }, [offscreen]);

  const send = (m) => engine.postMessage({ op: 'input', ...m });
  const pos = (e) => {
    const r = canvasEl.getBoundingClientRect();
    return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
  };
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  canvasEl.addEventListener('mousemove', (e) => send({ kind: 'move', ...pos(e), dx: e.movementX * dpr, dy: e.movementY * dpr }));
  canvasEl.addEventListener('mousedown', (e) => {
    audio.resume();
    send({ kind: 'button', ...pos(e), down: true, button: e.button });
  });
  window.addEventListener('mouseup', (e) => send({ kind: 'button', ...pos(e), down: false, button: e.button }));
  canvasEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    send({ kind: 'wheel', ...pos(e), delta: -Math.sign(e.deltaY) });
  }, { passive: false });
  const key = (down) => (e) => {
    const code = KEYCODES[e.code];
    if (code === undefined) return;
    if (!(e.ctrlKey && (e.code === 'KeyR' || e.code === 'KeyW'))) e.preventDefault();
    audio.resume();
    send({ kind: 'key', down, code, unicode: e.key.length === 1 ? e.key.codePointAt(0) : 0, repeat: e.repeat });
  };
  window.addEventListener('keydown', key(true));
  window.addEventListener('keyup', key(false));
  window.addEventListener('resize', () => {
    send({ kind: 'resize', width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr) });
  });
  window.rbx18 = { logs, threads };
}

main().catch((e) => {
  log('page', 2, String(e?.stack ?? e));
  setStatus('The game could not be started.');
});
