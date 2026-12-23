import { createAudioBuffer } from './audio-table.mjs';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { replacePublicKeys, trustDomain } from './keys.mjs';
import { createBoot } from './boot.mjs';
import { createEnv, GuestAbort, mountContent, FILES_DIR } from './env.mjs';

const out = process.argv[2] ?? join(import.meta.dirname, '..', 'out');
const BASE = 0x01000000;
const layout = JSON.parse(readFileSync(join(out, 'layout.json'), 'utf8'));
const site = process.env.RBX18_SITE ?? 'ryzon18.test:8080';
const config = { baseHost: `www.${site}`, apiUrl: `http://api.${site}`, cookieDomain: site.split(':')[0], relayUrl: process.env.RBX18_RELAY ?? `ws://www.${site}/sock-relay`, user: { id: Number(process.env.RBX18_USER ?? 1), name: process.env.RBX18_NAME ?? 'Player' }, placeId: Number(process.env.RBX18_PLACE ?? 1), cookies: process.env.RBX18_COOKIE ? `.ROBLOSECURITY=${process.env.RBX18_COOKIE}` : '' };
if (process.env.RBX18_COOKIE) config.relayHeaders = { Cookie: `.ROBLOSECURITY=${process.env.RBX18_COOKIE}`, Origin: `http://www.${site}` };
config.audioTable = createAudioBuffer();
if (process.env.RBX18_KEYS) config.publicKeys = process.env.RBX18_KEYS.split(',').map((p) => readFileSync(p, 'utf8'));
const memory = new WebAssembly.Memory({ initial: 4096, maximum: 65536, shared: true });
const module = await WebAssembly.compile(readFileSync(join(out, 'roblox.wasm')));
const workers = new Set();
const contentRoot = join(out, 'content');

function loadFile(path) {
  if (!path.startsWith(FILES_DIR + '/')) return null;
  try {
    return readFileSync(join(contentRoot, path.slice(FILES_DIR.length + 1)));
  } catch {
    return null;
  }
}

function contentEntries(dir = contentRoot, rel = '') {
  const list = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const r = rel ? `${rel}/${name}` : name;
    const st = statSync(p);
    if (st.isDirectory()) {
      list.push([r, 0, true]);
      list.push(...contentEntries(p, r));
    } else list.push([r, st.size, false]);
  }
  return list;
}

function spawn(tid, stackTop) {
  const w = new Worker(new URL('./thread.mjs', import.meta.url), { workerData: { module, memory, tid, stackTop, config, out } });
  workers.add(w);
  w.on('error', (e) => { console.log(`thread ${tid} failed: ${e instanceof GuestAbort ? e.message : e.stack ?? e}`); });
  w.on('exit', () => workers.delete(w));
  w.unref();
  return true;
}

const host = createEnv({
  memory,
  config,
  write: (fd, text) => (fd === 2 ? process.stderr : process.stdout).write(text),
  spawn,
  log: (m) => process.stderr.write(m + '\n'),
  loadFile,
});
const instance = await WebAssembly.instantiate(module, { env: host.env });
const x = instance.exports;
host.bind({ ...x, memory });
const image = readFileSync(join(out, 'image.bin'));
replacePublicKeys(image, config.publicKeys);
trustDomain(image, config.cookieDomain);
const need = BASE + image.length + (64 << 20);
if (memory.buffer.byteLength < need) memory.grow(Math.ceil((need - memory.buffer.byteLength) / 65536));
new Uint8Array(memory.buffer, BASE, image.length).set(image);
const count = x.rt_start();
const netWorker = new Worker(new URL('./net-thread.mjs', import.meta.url), { workerData: { memory, seqAddr: x.rt_net_seq(), ringSize: x.rt_net_ring_size(), relayUrl: config.relayUrl, relayHeaders: config.relayHeaders } });
netWorker.on('error', (e) => console.log(`net worker failed: ${e.stack ?? e}`));
netWorker.unref();
const entries = contentEntries();
mountContent(x, memory, entries);
console.log(`image loaded, ${count} constructors, ${entries.length} content entries`);
const t0 = performance.now();
let i = 0;
let step = null;
try {
  for (; i < count; i++) x.rt_run_init(i);
  console.log(`all ${count} constructors ran in ${(performance.now() - t0).toFixed(0)} ms`);
  i = -1;
  const version = x.rt_call4(layout.exports.JNI_OnLoad, x.rt_jni_vm(), 0, 0, 0);
  console.log(`JNI_OnLoad returned 0x${(version >>> 0).toString(16)}`);
  const boot = createBoot({ x: { ...x, memory }, java: host.java, exports: layout.exports, config });
  step = 'settings';
  boot.settings();
  step = 'nativeInitClientSettings';
  console.log(`client settings: ${boot.initClientSettings()}`);
  step = 'nativeGameGlobalInit';
  boot.globalInit();
  console.log('global init done');
} catch (e) {
  const where = step ?? (i < 0 ? 'JNI_OnLoad' : `constructor ${i} (image 0x${(x.rt_init_addr(i) - BASE).toString(16)})`);
  console.log(`${where} failed: ${e instanceof GuestAbort ? e.message : e.stack}`);
  process.exitCode = 1;
}
