import { workerData } from 'node:worker_threads';
import { startNet } from './net-worker.mjs';

const { memory, seqAddr, ringSize, relayUrl, relayHeaders } = workerData;
const WebSocketImpl = relayHeaders
  ? class extends WebSocket {
      constructor(url) {
        super(url, { headers: relayHeaders });
      }
    }
  : WebSocket;
startNet({ memory, seqAddr, ringSize, relayUrl, WebSocketImpl, log: (m) => process.stderr.write(`[net] ${m}\n`) });
