import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { allowed, createSockRelay, parseAllow } from '../src/sockrelay.js';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function relayServer(rules, user = { id: 7 }) {
  const relay = createSockRelay({ rules });
  const server = http.createServer((req, res) => res.end());
  server.on('upgrade', (req, socket) => relay.upgrade(req, socket, user, new URL(`http://x${req.url}`)));
  const port = await listen(server);
  return { server, port };
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('refused'));
  });
}

const next = (ws) => new Promise((resolve) => (ws.onmessage = (ev) => resolve(Buffer.from(ev.data))));

test('parses allow rules', () => {
  const rules = parseAllow('tcp:*.site.test:80, udp:127.0.0.1:53640-53650, game.test');
  assert.ok(allowed(rules, 'tcp', 'www.site.test', 80));
  assert.ok(!allowed(rules, 'tcp', 'site.test.evil', 80));
  assert.ok(!allowed(rules, 'udp', 'www.site.test', 80));
  assert.ok(allowed(rules, 'udp', '127.0.0.1', 53645));
  assert.ok(!allowed(rules, 'udp', '127.0.0.1', 53651));
  assert.ok(allowed(rules, 'tcp', 'game.test', 1234));
});

test('relays tcp and udp both ways', async () => {
  const echo = net.createServer((s) => s.on('data', (d) => s.write(Buffer.concat([Buffer.from('tcp:'), d]))));
  const tcpPort = await listen(echo);
  const udp = dgram.createSocket('udp4');
  udp.on('message', (m, r) => udp.send(Buffer.concat([Buffer.from('udp:'), m]), r.port, r.address));
  const udpPort = await new Promise((resolve) => udp.bind(0, '127.0.0.1', () => resolve(udp.address().port)));
  const { server, port } = await relayServer(parseAllow(`tcp:127.0.0.1:${tcpPort},udp:127.0.0.1:${udpPort}`));
  try {
    const t = await open(`ws://127.0.0.1:${port}/sock-relay?t=tcp&h=127.0.0.1&p=${tcpPort}`);
    const tr = next(t);
    t.send(Buffer.from('hello'));
    assert.equal((await tr).toString(), 'tcp:hello');
    t.close();
    const u = await open(`ws://127.0.0.1:${port}/sock-relay?t=udp&h=127.0.0.1&p=${udpPort}`);
    const ur = next(u);
    u.send(Buffer.from([1, 2, 3]));
    assert.deepEqual([...(await ur)], [...Buffer.from('udp:'), 1, 2, 3]);
    u.close();
  } finally {
    server.close();
    echo.close();
    udp.close();
  }
});

test('refuses destinations outside the allow list and signed-out users', async () => {
  const a = await relayServer(parseAllow('tcp:127.0.0.1:1'));
  const b = await relayServer(parseAllow('tcp:127.0.0.1:1'), null);
  try {
    await assert.rejects(open(`ws://127.0.0.1:${a.port}/sock-relay?t=tcp&h=127.0.0.1&p=22`));
    await assert.rejects(open(`ws://127.0.0.1:${b.port}/sock-relay?t=tcp&h=127.0.0.1&p=1`));
  } finally {
    a.server.close();
    b.server.close();
  }
});
