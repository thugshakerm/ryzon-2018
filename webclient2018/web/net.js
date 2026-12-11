import { startNet } from '../host/net-worker.mjs';

onmessage = (ev) => {
  const { memory, seqAddr, ringSize, relayUrl } = ev.data;
  startNet({ memory, seqAddr, ringSize, relayUrl, log: (text) => postMessage({ op: 'log', tid: 'net', fd: 2, text }) });
};
