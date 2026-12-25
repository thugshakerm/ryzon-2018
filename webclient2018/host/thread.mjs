import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { workerData, parentPort } from 'node:worker_threads';
import { Worker } from 'node:worker_threads';
import { createEnv, FILES_DIR } from './env.mjs';

const { module, memory, tid, stackTop, config, out } = workerData;

function loadFile(path) {
  if (!path.startsWith(FILES_DIR + '/')) return null;
  try {
    return readFileSync(join(out, 'content', path.slice(FILES_DIR.length + 1)));
  } catch {
    return null;
  }
}

function spawn(child, top) {
  const w = new Worker(new URL('./thread.mjs', import.meta.url), { workerData: { module, memory, tid: child, stackTop: top, config, out } });
  w.unref();
  return true;
}

const host = createEnv({
  memory,
  config,
  write: (fd, text) => (fd === 2 ? process.stderr : process.stdout).write(text),
  spawn,
  log: (m) => process.stderr.write(`[${tid}] ${m}\n`),
  loadFile,
});
const instance = await WebAssembly.instantiate(module, { env: host.env });
const x = instance.exports;
host.bind({ ...x, memory });
const gone = new Int32Array(memory.buffer, x.rt_thread_gone(tid), 1);
x.rt_set_stack(stackTop);
x.rt_thread_main(tid);
Atomics.store(gone, 0, 1);
parentPort?.close();
