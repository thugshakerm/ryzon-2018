import assert from 'node:assert/strict';
import test from 'node:test';
import { startNet } from '../host/net-worker.mjs';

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
  const post = (data) => channel.onmessage({ data });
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
