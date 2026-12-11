import { startRuntime } from './runtime.js';

onmessage = async (ev) => {
  const { module, memory, config, tid, stackTop } = ev.data;
  const { x } = await startRuntime({ module, memory, config, tid, getCanvas: () => null });
  x.rt_set_stack(stackTop);
  x.rt_thread_main(tid);
  postMessage({ op: 'exit', tid });
};
