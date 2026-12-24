import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const KEEP_ALIVE_SECONDS = 20;
const TOKEN_TTL_MS = 5 * 60 * 1000;
const MAX_FRAME = 64 * 1024;
const HUB = 'userNotificationHub';

export function frame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x80 | opcode, data.length]);
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([header, data]);
}

export function parseFrames(buffer, maxFrame = MAX_FRAME) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let cursor = offset + 2;
    if (length === 126) {
      if (buffer.length - cursor < 2) break;
      length = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (length === 127) {
      if (buffer.length - cursor < 8) break;
      const big = buffer.readBigUInt64BE(cursor);
      if (big > BigInt(maxFrame)) throw new Error('frame too large');
      length = Number(big);
      cursor += 8;
    }
    if (length > maxFrame) throw new Error('frame too large');
    if (!masked) throw new Error('client frames must be masked');
    if (buffer.length - cursor < 4 + length) break;
    const mask = buffer.subarray(cursor, cursor + 4);
    cursor += 4;
    const payload = Buffer.from(buffer.subarray(cursor, cursor + length));
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
    frames.push({ fin: (first & 0x80) !== 0, opcode: first & 0x0f, payload });
    offset = cursor + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export function createRealtime({ now = () => Date.now(), onOpen = () => {}, onClose = () => {} } = {}) {
  const tokens = new Map();
  const sockets = new Map();
  const sequence = new Map();

  function sweep() {
    for (const [token, entry] of tokens) if (entry.expires <= now() && !entry.socket) tokens.delete(token);
  }

  function negotiate(user) {
    sweep();
    const connectionId = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('base64');
    tokens.set(token, { token, userId: user.id, connectionId, expires: now() + TOKEN_TTL_MS, socket: null });
    return {
      Url: '/notifications',
      ConnectionToken: token,
      ConnectionId: connectionId,
      KeepAliveTimeout: KEEP_ALIVE_SECONDS,
      DisconnectTimeout: 30,
      ConnectionTimeout: 110,
      TryWebSockets: true,
      ProtocolVersion: '1.5',
      TransportConnectTimeout: 5,
      LongPollDelay: 0,
    };
  }

  function entryFor(token, user) {
    const entry = tokens.get(String(token ?? ''));
    if (!entry || !user || entry.userId !== user.id) return null;
    return entry;
  }

  function send(socket, message) {
    if (!socket.destroyed) socket.write(frame(0x1, JSON.stringify(message)));
  }

  function hubMessage(entry, method, args) {
    return { C: `d-${entry.connectionId.slice(0, 8)},${sequence.get(entry.userId) ?? 0}`, M: [{ H: HUB, M: method, A: args }] };
  }

  function attach(entry, socket) {
    entry.socket = socket;
    if (!sockets.has(entry.userId)) sockets.set(entry.userId, new Set());
    sockets.get(entry.userId).add(entry);
    onOpen(entry.userId);
    send(socket, { C: `d-${entry.connectionId.slice(0, 8)},0`, S: 1, M: [] });
    const keepAlive = setInterval(() => {
      if (!socket.destroyed) socket.write(frame(0x1, '{}'));
    }, (KEEP_ALIVE_SECONDS * 1000) / 3);
    let pending = Buffer.alloc(0);
    const close = () => {
      clearInterval(keepAlive);
      if (sockets.get(entry.userId)?.delete(entry) && sockets.get(entry.userId).size === 0) {
        sockets.delete(entry.userId);
        onClose(entry.userId);
      }
      tokens.delete(entry.token);
      if (!socket.destroyed) socket.destroy();
    };
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length > MAX_FRAME * 2) return close();
      let parsed;
      try {
        parsed = parseFrames(pending);
      } catch {
        return close();
      }
      pending = parsed.rest;
      for (const f of parsed.frames) {
        if (f.opcode === 0x8) {
          if (!socket.destroyed) socket.end(frame(0x8, Buffer.alloc(0)));
          return close();
        }
        if (f.opcode === 0x9) socket.write(frame(0xa, f.payload));
      }
    });
    socket.on('close', close);
    socket.on('error', close);
  }

  function upgrade(req, socket, user, url) {
    const key = req.headers['sec-websocket-key'];
    const entry = entryFor(url.searchParams.get('connectionToken'), user);
    if (!key || !entry || entry.socket || url.searchParams.get('transport') !== 'webSockets') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);
    attach(entry, socket);
    send(socket, hubMessage(entry, 'subscriptionStatus', ['Subscribed', JSON.stringify({ MillisecondsBeforeHandlingReconnect: 0, SequenceNumber: sequence.get(entry.userId) ?? 0 })]));
  }

  function start(token, user) {
    return entryFor(token, user) ? { Response: 'started' } : null;
  }

  function abort(token, user) {
    const entry = entryFor(token, user);
    if (entry?.socket && !entry.socket.destroyed) entry.socket.end(frame(0x8, Buffer.alloc(0)));
    if (entry) tokens.delete(String(token));
  }

  function publish(userId, namespace, detail) {
    const next = (sequence.get(userId) ?? 0) + 1;
    sequence.set(userId, next);
    for (const entry of sockets.get(userId) ?? []) send(entry.socket, hubMessage(entry, 'notification', [namespace, JSON.stringify(detail), next]));
  }

  function connections(userId) {
    return sockets.get(userId)?.size ?? 0;
  }

  return { negotiate, upgrade, start, abort, publish, connections };
}
