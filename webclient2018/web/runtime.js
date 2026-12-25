import { createEnv, FILES_DIR } from '../host/env.mjs';

const ROOT = new URL('../', import.meta.url);

export function fetchSync(path) {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', new URL(path, ROOT), false);
  xhr.responseType = 'arraybuffer';
  try {
    xhr.send();
  } catch {
    return null;
  }
  return xhr.status === 200 ? new Uint8Array(xhr.response) : null;
}

let contentVersion = '';

export function loadFile(path) {
  if (!path.startsWith(FILES_DIR + '/')) return null;
  const rel = path.slice(FILES_DIR.length + 1).split('/').map(encodeURIComponent).join('/');
  return fetchSync(`content/${rel}?v=${contentVersion}`);
}

export async function startRuntime({ module, memory, config, tid, netPort, surface }) {
  contentVersion = config.versions?.['content.json'] ?? '';
  const lines = { 1: '', 2: '' };
  config.onNotification = (data, type) => postMessage({ op: 'notification', data, type });
  config.onFullscreen = (on) => postMessage({ op: 'fullscreen', on });
  config.onExit = (message) => postMessage({ op: 'leave', message: message ?? '' });
  config.onLeft = () => postMessage({ op: 'left' });
  const host = createEnv({
    memory,
    config,
    netPort,
    write(fd, text) {
      lines[fd] = (lines[fd] ?? '') + text;
      const parts = lines[fd].split('\n');
      lines[fd] = parts.pop();
      for (const p of parts) postMessage({ op: 'log', tid, fd, text: p });
    },
    spawn(child, stackTop) {
      postMessage({ op: 'spawn', tid: child, stackTop });
      return true;
    },
    log: (text) => postMessage({ op: 'log', tid, fd: 2, text }),
    loadFile,
    surface,
    audioSink: (cmd, data) => postMessage({ op: 'audio', cmd, data }),
  });
  const instance = await WebAssembly.instantiate(module, { env: host.env });
  const x = instance.exports;
  host.bind({ ...x, memory });
  return { x, host };
}
