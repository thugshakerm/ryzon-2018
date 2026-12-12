const S_CONNECTED = 3;
const S_FAILED = 4;
const S_CLOSED = 5;
const OFF_STATE = 8;
const OFF_ERR = 12;
const OFF_RING = 20;
const OFF_HEAD = 24;
const OFF_TAIL = 28;
const OFF_PEER_IP = 36;
const OFF_PEER_PORT = 40;
const OFF_EOF = 44;

export function startNet({ memory, seqAddr, ringSize, relayUrl, WebSocketImpl = globalThis.WebSocket, log = () => {} }) {
  const conns = new Map();
  const i32 = () => new Int32Array(memory.buffer);
  const u8 = () => new Uint8Array(memory.buffer);
  const load = (addr) => Atomics.load(i32(), addr >> 2) >>> 0;
  const store = (addr, v) => Atomics.store(i32(), addr >> 2, v | 0);
  const bump = () => {
    const a = i32();
    Atomics.add(a, seqAddr >> 2, 1);
    Atomics.notify(a, seqAddr >> 2);
  };

  function space(sock) {
    return ringSize - ((load(sock + OFF_TAIL) - load(sock + OFF_HEAD)) >>> 0);
  }

  function writeRing(sock, ...parts) {
    const ring = load(sock + OFF_RING);
    let tail = load(sock + OFF_TAIL);
    const m = u8();
    for (const bytes of parts) {
      for (let i = 0; i < bytes.length; i++) m[ring + ((tail + i) & (ringSize - 1))] = bytes[i];
      tail = (tail + bytes.length) >>> 0;
    }
    store(sock + OFF_TAIL, tail);
  }

  function deliver(conn) {
    let moved = false;
    while (conn.inbox.length) {
      const chunk = conn.inbox[0];
      if (conn.type === 2) {
        const need = chunk.length + 10;
        if (space(conn.sock) < need) {
          conn.inbox.shift();
          continue;
        }
        const h = new Uint8Array(10);
        h[0] = chunk.length & 0xff;
        h[1] = chunk.length >> 8;
        const ip = load(conn.sock + OFF_PEER_IP);
        const port = load(conn.sock + OFF_PEER_PORT);
        h[2] = ip >>> 24; h[3] = (ip >>> 16) & 255; h[4] = (ip >>> 8) & 255; h[5] = ip & 255;
        h[6] = port >> 8; h[7] = port & 255;
        writeRing(conn.sock, h, chunk);
        conn.inbox.shift();
        moved = true;
      } else {
        const free = space(conn.sock);
        if (!free) break;
        const n = Math.min(free, chunk.length);
        writeRing(conn.sock, chunk.subarray(0, n));
        moved = true;
        if (n === chunk.length) conn.inbox.shift();
        else conn.inbox[0] = chunk.subarray(n);
      }
    }
    if (moved) bump();
    if (conn.inbox.length && !conn.retry) {
      conn.retry = setTimeout(() => {
        conn.retry = null;
        deliver(conn);
      }, 2);
    }
    if (!conn.inbox.length && conn.closedAfter) finish(conn);
  }

  function finish(conn) {
    store(conn.sock + OFF_EOF, 1);
    store(conn.sock + OFF_STATE, S_CLOSED);
    bump();
  }

  function open({ idx, type, host, port, sock }) {
    close({ idx });
    log(`net: ${type === 2 ? 'udp' : 'tcp'} ${host}:${port}`);
    const url = `${relayUrl}?t=${type === 2 ? 'udp' : 'tcp'}&h=${encodeURIComponent(host)}&p=${port}`;
    let ws;
    try {
      ws = new WebSocketImpl(url);
    } catch (e) {
      log(`net: cannot open ${host}:${port}: ${e.message}`);
      store(sock + OFF_ERR, 111);
      store(sock + OFF_STATE, S_FAILED);
      bump();
      return;
    }
    ws.binaryType = 'arraybuffer';
    const conn = { ws, type, sock, inbox: [], pending: [], open: false, retry: null, closedAfter: false };
    conns.set(idx, conn);
    ws.onopen = () => {
      if (conns.get(idx) !== conn) return;
      conn.open = true;
      for (const p of conn.pending) ws.send(p);
      conn.pending = [];
      if (type === 1) store(sock + OFF_STATE, S_CONNECTED);
      bump();
    };
    ws.onmessage = (ev) => {
      if (conns.get(idx) !== conn) return;
      conn.inbox.push(new Uint8Array(ev.data));
      deliver(conn);
    };
    ws.onclose = (ev) => {
      if (conns.get(idx) !== conn) return;
      if (!conn.open) {
        log(`net: ${host}:${port} refused (${ev.code})`);
        store(sock + OFF_ERR, 111);
        store(sock + OFF_STATE, S_FAILED);
        bump();
      } else if (type === 1) {
        conn.closedAfter = true;
        if (!conn.inbox.length) finish(conn);
      }
      conns.delete(idx);
    };
    ws.onerror = () => {};
  }

  function send({ idx, data }) {
    const conn = conns.get(idx);
    if (!conn) return;
    if (conn.open) conn.ws.send(data);
    else conn.pending.push(data);
  }

  function close({ idx }) {
    const conn = conns.get(idx);
    if (!conn) return;
    conns.delete(idx);
    if (conn.retry) clearTimeout(conn.retry);
    try {
      conn.ws.close();
    } catch {
    }
  }

  const channel = new BroadcastChannel('rbx18-net');
  channel.onmessage = (ev) => {
    const m = ev.data;
    if (m.op === 'open') open(m);
    else if (m.op === 'send') send(m);
    else if (m.op === 'close') close(m);
  };
  return channel;
}

export function netClient(memory) {
  const channel = new BroadcastChannel('rbx18-net');
  channel.unref?.();
  const decoder = new TextDecoder();
  const cstr = (p) => {
    const m = new Uint8Array(memory.buffer);
    let e = p;
    while (m[e]) e++;
    return decoder.decode(m.slice(p, e));
  };
  return {
    js_net(op, idx, a, b, c, d) {
      if (op === 1) channel.postMessage({ op: 'open', idx, type: a, host: cstr(b), port: c, sock: d });
      else if (op === 2) channel.postMessage({ op: 'send', idx, data: new Uint8Array(new Uint8Array(memory.buffer, a, b)) });
      else if (op === 3) channel.postMessage({ op: 'close', idx });
      return 0;
    },
    close() {
      channel.close();
    },
  };
}
