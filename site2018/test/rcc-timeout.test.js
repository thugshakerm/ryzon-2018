import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { createRcc } from '../src/rcc.js';

test('a game server that accepts connections but never answers fails quickly', async () => {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const rcc = createRcc(`http://127.0.0.1:${server.address().port}/`, { controlMs: 100 });
  await assert.rejects(rcc.version(), /timed out/);
  await assert.rejects(rcc.closeAllJobs(), /timed out/);
  for (const socket of sockets) socket.destroy();
  server.close();
});
