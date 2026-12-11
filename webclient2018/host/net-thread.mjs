import { workerData } from 'node:worker_threads';
import { startNet } from './net-worker.mjs';

const { memory, seqAddr, ringSize, relayUrl } = workerData;
startNet({ memory, seqAddr, ringSize, relayUrl, log: (m) => process.stderr.write(`[net] ${m}\n`) });
