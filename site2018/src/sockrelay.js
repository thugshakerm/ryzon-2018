import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import { Duplex } from 'node:stream';
import tls from 'node:tls';
import { frame, parseFrames } from './realtime.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 1 << 20;
const MAX_BUFFERED = 8 << 20;
const MAX_PER_USER = 128;
const CONNECT_TIMEOUT_MS = 10000;

export function parseAllow(text) {
  const rules = [];
  for (const raw of String(text ?? '').split(',')) {
    const item = raw.trim().toLowerCase();
    if (!item) continue;
    const m = /^(udp|tcp)?:?(\*\.)?([a-z0-9.-]+)(?::(\d+)(?:-(\d+))?)?$/.exec(item);
    if (!m) continue;
    const lo = m[4] ? Number(m[4]) : 1;
    const hi = m[5] ? Number(m[5]) : m[4] ? lo : 65535;
    rules.push({ proto: m[1] ?? null, wildcard: Boolean(m[2]), host: m[3], lo, hi });
  }
  return rules;
}

export function allowed(rules, proto, host, port) {
  const h = String(host).toLowerCase();
  return rules.some(
    (r) =>
      (!r.proto || r.proto === proto) &&
      port >= r.lo &&
      port <= r.hi &&
      (r.host === h || (r.wildcard && h.endsWith(`.${r.host}`))),
  );
}

export function createSockRelay({ rules, resolveTarget = (host, port) => ({ host, port }), terminateTls = null, links = null }) {
  const perUser = new Map();

  function refuse(socket, status) {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  function upgrade(req, socket, user, url, token = null) {
    const proto = url.searchParams.get('t');
    const host = url.searchParams.get('h') ?? '';
    const port = Number(url.searchParams.get('p'));
    const key = req.headers['sec-websocket-key'];
    if (!user) return refuse(socket, '401 Unauthorized');
    if ((proto !== 'tcp' && proto !== 'udp') || !Number.isInteger(port) || port < 1 || port > 65535 || !key) {
      return refuse(socket, '400 Bad Request');
    }
    if (!allowed(rules, proto, host, port)) return refuse(socket, '403 Forbidden');
    const count = perUser.get(user.id) ?? 0;
    if (count >= MAX_PER_USER) return refuse(socket, '429 Too Many Requests');
    perUser.set(user.id, count + 1);

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);

    const target = resolveTarget(host, port);
    let pending = Buffer.alloc(0);
    let closed = false;
    let peer = null;
    let queued = [];
    let ready = false;
    let decided = proto !== 'tcp' || !terminateTls?.accepts(host);
    let secure = null;
    let wire = null;
    let linked = null;

    const close = () => {
      if (closed) return;
      closed = true;
      perUser.set(user.id, Math.max(0, (perUser.get(user.id) ?? 1) - 1));
      if (perUser.get(user.id) === 0) perUser.delete(user.id);
      try {
        socket.end(frame(0x8, Buffer.alloc(0)));
      } catch {
      }
      socket.destroy();
      if (secure) secure.destroy();
      if (linked !== null) links.detach(linked);
      if (peer) {
        try {
          if (proto === 'tcp') peer.destroy();
          else peer.close();
        } catch {
        }
      }
    };

    const toClient = (data) => {
      if (closed) return;
      if (socket.writableLength > MAX_BUFFERED) return close();
      socket.write(frame(0x2, data));
    };

    const toPeer = (data) => {
      if (!ready) {
        queued.push(data);
        return;
      }
      if (proto === 'tcp') {
        if (peer.writableLength > MAX_BUFFERED) return close();
        peer.write(data);
      } else {
        peer.send(data, target.port, target.host);
      }
    };

    const fromClient = (data) => {
      if (!decided) {
        decided = true;
        if (data.length && data[0] === 0x16) {
          wire = new Duplex({
            read() {},
            write(chunk, _enc, done) {
              toClient(chunk);
              done();
            },
          });
          secure = new tls.TLSSocket(wire, { isServer: true, secureContext: terminateTls.context });
          secure.on('data', toPeer);
          secure.on('error', close);
          secure.on('close', close);
        }
      }
      if (secure) wire.push(data);
      else toPeer(data);
    };

    if (proto === 'tcp') {
      peer = net.connect({ host: target.host, port: target.port });
      peer.setNoDelay(true);
      const timer = setTimeout(close, CONNECT_TIMEOUT_MS);
      peer.on('connect', () => {
        clearTimeout(timer);
        if (links && token && links.accepts(host) && !closed) {
          linked = peer.localPort;
          links.attach(linked, token);
        }
        ready = true;
        for (const q of queued) peer.write(q);
        queued = [];
      });
      peer.on('data', (data) => (secure ? secure.write(data) : toClient(data)));
      peer.on('error', close);
      peer.on('close', close);
    } else {
      peer = dgram.createSocket(net.isIPv6(target.host) ? 'udp6' : 'udp4');
      peer.on('message', (msg, rinfo) => {
        if (rinfo.port === target.port) toClient(msg);
      });
      peer.on('error', close);
      peer.bind(0, () => {
        ready = true;
        for (const q of queued) peer.send(q, target.port, target.host);
        queued = [];
      });
    }

    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      let parsed;
      try {
        parsed = parseFrames(pending, MAX_FRAME);
      } catch {
        return close();
      }
      pending = Buffer.from(parsed.rest);
      for (const f of parsed.frames) {
        if (f.opcode === 0x8) return close();
        if (f.opcode === 0x9) socket.write(frame(0xa, f.payload));
        else if (f.opcode === 0x2 || f.opcode === 0x0) fromClient(f.payload);
      }
    });
    socket.on('error', close);
    socket.on('close', close);
  }

  return { upgrade };
}
