import { startNet } from '../host/net-worker.mjs';

let net = null;

onmessage = (ev) => {
  if (ev.data.port) {
    net.attach(ev.data.port);
    return;
  }
  const { memory, seqAddr, ringSize, relayUrl, ports } = ev.data;
  net = startNet({ memory, seqAddr, ringSize, relayUrl, ports, log: (text) => postMessage({ op: 'log', tid: 'net', fd: 2, text }) });
};
