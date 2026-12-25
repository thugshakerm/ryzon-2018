import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createVoice } from '../src/voice.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function room({ jobs, blocks = new Set(), denied = new Set(), ...options }) {
  const voice = createVoice({ jobOf: (id) => jobs.get(id) ?? null, blocked: (a, b) => blocks.has(`${a}-${b}`) || blocks.has(`${b}-${a}`), allowed: (id) => !denied.has(id), checkMs: 30, ...options });
  const server = http.createServer((req, res) => res.end());
  const sockets = new Set();
  server.on('connection', (s) => sockets.add(s));
  server.on('upgrade', (req, socket) => {
    const id = Number(req.url.slice(1));
    voice.upgrade(req, socket, id ? { id } : null);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const join = (id) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/${id}`);
      const player = { ws, said: [], heard: [], closed: null, tell: (m) => ws.send(JSON.stringify(m)) };
      ws.binaryType = 'arraybuffer';
      ws.onmessage = ({ data }) => (typeof data === 'string' ? player.said.push(JSON.parse(data)) : player.heard.push([...new Uint8Array(data)]));
      ws.onclose = (e) => (player.closed = e.code);
      ws.onopen = () => wait(20).then(() => resolve(player));
      ws.onerror = () => reject(new Error('refused'));
    });
  const stop = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return { voice, join, stop };
}

test('players in one game server hear each other once unmuted', async () => {
  const r = await room({ jobs: new Map([[1, 'a'], [2, 'a'], [3, 'b']]) });
  try {
    const one = await r.join(1);
    const two = await r.join(2);
    const three = await r.join(3);
    assert.deepEqual(one.said, [{ op: 'joined', participants: [] }, { op: 'enter', userId: 2, muted: true }]);
    assert.deepEqual(two.said, [{ op: 'joined', participants: [{ userId: 1, muted: true }] }]);
    one.ws.send(new Uint8Array([1, 0, 1, 9, 9]));
    await wait(20);
    assert.deepEqual(two.heard, []);
    one.tell({ op: 'mute', muted: false });
    one.ws.send(new Uint8Array([1, 0, 2, 9, 8]));
    await wait(20);
    assert.deepEqual(two.said.at(-1), { op: 'mute', userId: 1, muted: false });
    assert.deepEqual(two.heard, [[1, 0, 0, 0, 1, 0, 2, 9, 8]]);
    assert.deepEqual([one.heard, three.heard], [[], []]);
    assert.deepEqual(three.said, [{ op: 'joined', participants: [] }]);
    two.ws.close();
    await wait(20);
    assert.deepEqual(one.said.at(-1), { op: 'leave', userId: 2 });
  } finally {
    r.stop();
  }
});

test('blocked players never hear or see each other, also when blocked during the game', async () => {
  const blocks = new Set(['1-2']);
  const r = await room({ jobs: new Map([[1, 'a'], [2, 'a'], [3, 'a']]), blocks });
  try {
    const [one, two, three] = [await r.join(1), await r.join(2), await r.join(3)];
    assert.deepEqual(two.said[0].participants, []);
    one.tell({ op: 'mute', muted: false });
    one.ws.send(new Uint8Array([1, 0, 1, 5]));
    await wait(20);
    assert.deepEqual([two.heard.length, three.heard.length], [0, 1]);
    blocks.add('1-3');
    await wait(60);
    assert.deepEqual(three.said.at(-1), { op: 'leave', userId: 1 });
    one.ws.send(new Uint8Array([1, 0, 2, 5]));
    await wait(20);
    assert.equal(three.heard.length, 1);
    blocks.clear();
    await wait(60);
    assert.deepEqual(two.said.at(-1), { op: 'enter', userId: 1, muted: false });
  } finally {
    r.stop();
  }
});

test('voice ends with the game, a second window, or a lost permission', async () => {
  const jobs = new Map([[1, 'a'], [2, 'a']]);
  const denied = new Set();
  const r = await room({ jobs, denied, waitMs: 50 });
  try {
    await assert.rejects(r.join(0));
    const first = await r.join(1);
    const second = await r.join(1);
    assert.equal(first.closed, 1001);
    jobs.set(1, 'b');
    await wait(60);
    assert.equal(second.closed, 1001);
    const two = await r.join(2);
    denied.add(2);
    await wait(60);
    assert.equal(two.closed, 1008);
    await assert.rejects(r.join(2));
    const nowhere = await r.join(5);
    await wait(120);
    assert.equal(nowhere.closed, 1008);
    assert.deepEqual(r.voice.talking('a'), []);
  } finally {
    r.stop();
  }
});

test('floods and broken messages are cut off', async () => {
  const r = await room({ jobs: new Map([[1, 'a'], [2, 'a'], [3, 'a']]) });
  try {
    const [one, two, three] = [await r.join(1), await r.join(2), await r.join(3)];
    one.tell({ op: 'mute', muted: false });
    for (let i = 0; i < 300; i += 1) one.ws.send(new Uint8Array([1, 0, i & 255, 5]));
    one.ws.send(new Uint8Array(1500).fill(1));
    one.ws.send(new Uint8Array([2, 0, 0, 5]));
    await wait(40);
    assert.ok(two.heard.length >= 60 && two.heard.length < 80, String(two.heard.length));
    two.ws.send('not json');
    for (let i = 0; i < 60; i += 1) three.tell({ op: 'mute', muted: i % 2 === 0 });
    await wait(40);
    assert.deepEqual([two.closed, three.closed, one.closed], [1007, 1008, null]);
    one.ws.send(new Uint8Array(5000));
    await wait(40);
    assert.equal(one.closed, 1009);
  } finally {
    r.stop();
  }
});
