import assert from 'node:assert/strict';
import test from 'node:test';
import { netClient, startNet } from '../host/net-worker.mjs';

const RING = 1024;
const SEQ = 4;
const SOCK = 64;

function setup() {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
  const words = new Uint32Array(memory.buffer);
  words[(SOCK + 20) >> 2] = 4096;
  const made = [];
  class FakeSocket {
    constructor() {
      this.sent = [];
      this.readyState = 0;
      made.push(this);
    }
    up() {
      this.readyState = 1;
      this.onopen();
    }
    send(d) {
      this.sent.push(d);
    }
    close() {
      this.readyState = 3;
    }
  }
  const channel = startNet({ memory, seqAddr: SEQ, ringSize: RING, relayUrl: 'ws://x', WebSocketImpl: FakeSocket });
  const post = (data) => channel.receive({ data });
  const field = (off) => words[(SOCK + off) >> 2];
  return { post, made, words, field, end: () => channel.close() };
}

const open = (gen) => ({ op: 'open', gen, type: 1, host: 'h', port: 1, sock: SOCK });

test('a close that arrives before its open frees the slot without touching the next connection', () => {
  const n = setup();
  n.words[SOCK >> 2] = 2;
  n.post({ op: 'close', gen: 1, sock: SOCK });
  assert.equal(n.field(0), 2);
  n.post(open(1));
  assert.equal(n.made.length, 0);
  assert.equal(n.field(0), 0);
  n.post(open(2));
  n.made[0].up();
  assert.equal(n.field(8), 3);
  n.end();
});

test('a closed connection cannot write into the slot again', () => {
  const n = setup();
  n.post(open(1));
  n.made[0].up();
  n.made[0].onmessage({ data: new Uint8Array(4).buffer });
  assert.equal(n.field(28), 4);
  n.post({ op: 'close', gen: 1, sock: SOCK });
  n.made[0].onmessage({ data: new Uint8Array(4).buffer });
  n.made[0].onclose({ code: 1000 });
  assert.equal(n.field(28), 4);
  assert.equal(n.field(44), 0);
  n.end();
});

test('data sent from another thread before the open is kept in order', () => {
  const n = setup();
  n.post({ op: 'send', gen: 1, data: 'a' });
  n.post(open(1));
  n.post({ op: 'send', gen: 1, data: 'b' });
  n.made[0].up();
  n.post({ op: 'send', gen: 1, data: 'c' });
  assert.deepEqual(n.made[0].sent, ['a', 'b', 'c']);
  n.end();
});

test('the end of the stream waits for unread data', async () => {
  const n = setup();
  n.post(open(1));
  n.made[0].up();
  n.made[0].onmessage({ data: new Uint8Array(RING + 10).buffer });
  n.made[0].onclose({ code: 1000 });
  assert.equal(n.field(44), 0);
  Atomics.store(n.words, (SOCK + 24) >> 2, RING);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(n.field(28), RING + 10);
  assert.equal(n.field(44), 1);
  n.end();
});

test('a thread with its own line reaches the network worker and nobody else', async () => {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
  new Uint8Array(memory.buffer).set([104, 0], 256);
  new Uint32Array(memory.buffer)[(SOCK + 48) >> 2] = 7;
  const urls = [];
  class FakeSocket {
    constructor(url) {
      urls.push(url);
    }
  }
  const { port1, port2 } = new MessageChannel();
  const late = new MessageChannel();
  const eavesdropper = new BroadcastChannel('rbx18-net');
  let heard = 0;
  eavesdropper.onmessage = () => heard++;
  const net = startNet({ memory, seqAddr: SEQ, ringSize: RING, relayUrl: 'ws://x', WebSocketImpl: FakeSocket, ports: [port2] });
  netClient(memory, port1).js_net(1, 0, 1, 256, 80, SOCK);
  net.attach(late.port2);
  new Uint32Array(memory.buffer)[(SOCK + 48) >> 2] = 8;
  netClient(memory, late.port1).js_net(1, 0, 1, 256, 81, SOCK);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(urls, ['ws://x?t=tcp&h=h&p=80', 'ws://x?t=tcp&h=h&p=81']);
  assert.equal(heard, 0);
  for (const p of [port1, late.port1, eavesdropper]) p.close();
});

test('a connection that fails to open is tried again before the game hears about it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const n = setup();
  n.post(open(1));
  n.post({ op: 'send', gen: 1, data: 'hello' });
  n.made[0].onclose({ code: 1006 });
  assert.notEqual(n.field(8), 4);
  t.mock.timers.tick(300);
  assert.equal(n.made.length, 2);
  n.made[1].up();
  assert.deepEqual(n.made[1].sent, ['hello']);
  assert.equal(n.field(8), 3);
  n.post({ op: 'close', gen: 1, sock: SOCK });

  n.post(open(2));
  for (let i = 2; i < 5; i++) {
    n.made[i].onclose({ code: 1006 });
    t.mock.timers.tick(1100);
  }
  assert.equal(n.made.length, 5);
  assert.equal(n.field(8), 4);

  n.post(open(3));
  n.made[5].onclose({ code: 1006 });
  n.post({ op: 'close', gen: 3, sock: SOCK });
  t.mock.timers.tick(1100);
  assert.equal(n.made.length, 6);
  n.end();
});
