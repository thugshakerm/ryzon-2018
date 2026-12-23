import { startRuntime } from './runtime.js';
import { createSurface } from './surface.js';

onmessage = async (ev) => {
  const { module, memory, config, tid, stackTop, netPort } = ev.data;
  const surface = createSurface(config.size);
  const { x } = await startRuntime({ module, memory, config, tid, netPort, getCanvas: surface.getCanvas, onFrame: surface.onFrame });
  x.rt_set_stack(stackTop);
  x.rt_thread_main(tid);
  postMessage({ op: 'exit', tid });
};
