import { startRuntime } from './runtime.js';
import { canSuspend, createSurface } from './surface.js';

let surface = null;

async function run({ module, memory, config, tid, stackTop, netPort }) {
  surface = createSurface(config.size, canSuspend);
  const { x } = await startRuntime({ module, memory, config, tid, netPort, surface });
  const gone = new Int32Array(memory.buffer, x.rt_thread_gone(tid), 1);
  x.rt_set_stack(stackTop);
  if (canSuspend) await WebAssembly.promising(x.rt_thread_main)(tid);
  else x.rt_thread_main(tid);
  Atomics.store(gone, 0, 1);
  postMessage({ op: 'exit', tid });
  close();
}

onmessage = (ev) => {
  if (ev.data.op === 'canvas') surface.receive(ev.data.canvas);
  else return run(ev.data);
};
