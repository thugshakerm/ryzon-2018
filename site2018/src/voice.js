import crypto from 'node:crypto';
import { frame, parseFrames } from './realtime.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const AUDIO = 1;
const MAX_PACKET = 1400;
const MAX_FRAME = 4096;
const MAX_BUFFERED = 256 * 1024;
const PACKETS_PER_SECOND = 60;
const MESSAGES_PER_SECOND = 10;
const WAIT_FOR_GAME_MS = 15000;
const CHECK_MS = 2000;
const PING_EVERY = 10;
const SILENT_CHECKS = 25;

function bucket(rate, burst, now) {
  let left = burst;
  let at = now();
  return () => {
    const t = now();
    left = Math.min(burst, left + ((t - at) / 1000) * rate);
    at = t;
    if (left < 1) return false;
    left -= 1;
    return true;
  };
}

export function createVoice({ jobOf, blocked, allowed, now = () => Date.now(), checkMs = CHECK_MS, waitMs = WAIT_FOR_GAME_MS }) {
  const rooms = new Map();
  const members = new Map();

  const say = (member, message) => {
    if (!member.socket.destroyed) member.socket.write(frame(0x1, JSON.stringify(message)));
  };

  function others(member) {
    return [...(rooms.get(member.jobId)?.values() ?? [])].filter((o) => o !== member && !member.hidden.has(o.userId));
  }

  function hide(member) {
    for (const other of rooms.get(member.jobId)?.values() ?? []) {
      if (other === member) continue;
      const isBlocked = blocked(member.userId, other.userId);
      if (isBlocked === member.hidden.has(other.userId)) continue;
      for (const [a, b] of [[member, other], [other, member]]) {
        if (isBlocked) a.hidden.add(b.userId);
        else a.hidden.delete(b.userId);
        say(a, isBlocked ? { op: 'leave', userId: b.userId } : { op: 'enter', userId: b.userId, muted: b.muted });
      }
    }
  }

  function enter(member, jobId) {
    member.jobId = jobId;
    if (!rooms.has(jobId)) rooms.set(jobId, new Map());
    const room = rooms.get(jobId);
    for (const other of room.values()) {
      if (!blocked(member.userId, other.userId)) continue;
      member.hidden.add(other.userId);
      other.hidden.add(member.userId);
    }
    room.set(member.userId, member);
    const list = others(member);
    say(member, { op: 'joined', participants: list.map((o) => ({ userId: o.userId, muted: o.muted })) });
    for (const other of list) say(other, { op: 'enter', userId: member.userId, muted: member.muted });
  }

  function leave(member) {
    if (members.get(member.userId) === member) members.delete(member.userId);
    clearInterval(member.timer);
    const room = rooms.get(member.jobId);
    if (room?.get(member.userId) === member) {
      const list = others(member);
      room.delete(member.userId);
      if (!room.size) rooms.delete(member.jobId);
      for (const other of list) say(other, { op: 'leave', userId: member.userId });
    }
    for (const other of room?.values() ?? []) other.hidden.delete(member.userId);
    member.jobId = null;
  }

  function close(member, code = 1000) {
    leave(member);
    if (member.socket.destroyed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    member.socket.end(frame(0x8, payload));
    setTimeout(() => member.socket.destroy(), 1000).unref();
  }

  function check(member) {
    member.checks += 1;
    if (member.checks - member.heardAt > SILENT_CHECKS || !allowed(member.userId)) return close(member, 1008);
    if (member.checks % PING_EVERY === 0) member.socket.write(frame(0x9, Buffer.alloc(0)));
    const jobId = jobOf(member.userId);
    if (member.jobId === null) {
      if (jobId) enter(member, jobId);
      else if (now() - member.since > waitMs) close(member, 1008);
    } else if (jobId !== member.jobId) close(member, 1001);
    else hide(member);
    return null;
  }

  function forward(member, packet) {
    if (member.muted || member.jobId === null || packet.length < 4 || packet.length > MAX_PACKET || packet[0] !== AUDIO || !member.packets()) return;
    const out = Buffer.alloc(packet.length + 4);
    out[0] = AUDIO;
    out.writeUInt32BE(member.userId, 1);
    packet.copy(out, 5, 1);
    const data = frame(0x2, out);
    for (const other of others(member)) if (!other.socket.destroyed && other.socket.writableLength < MAX_BUFFERED) other.socket.write(data);
  }

  function command(member, text) {
    if (!member.messages()) return close(member, 1008);
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return close(member, 1007);
    }
    if (m?.op !== 'mute' || typeof m.muted !== 'boolean' || m.muted === member.muted) return null;
    member.muted = m.muted;
    for (const other of others(member)) say(other, { op: 'mute', userId: member.userId, muted: member.muted });
    return null;
  }

  function upgrade(req, socket, user) {
    const key = req.headers['sec-websocket-key'];
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (!user) return refuse('401 Unauthorized');
    if (!key) return refuse('400 Bad Request');
    if (!allowed(user.id)) return refuse('403 Forbidden');
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay(true);
    const member = {
      userId: user.id, socket, jobId: null, muted: true, hidden: new Set(), since: now(), checks: 0, heardAt: 0,
      packets: bucket(PACKETS_PER_SECOND, PACKETS_PER_SECOND, now), messages: bucket(MESSAGES_PER_SECOND, MESSAGES_PER_SECOND * 2, now),
    };
    const before = members.get(user.id);
    if (before) close(before, 1001);
    members.set(user.id, member);
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      if (members.get(user.id) !== member) return;
      member.heardAt = member.checks;
      let parsed;
      try {
        parsed = parseFrames(pending.length ? Buffer.concat([pending, chunk]) : chunk, MAX_FRAME);
      } catch {
        close(member, 1009);
        return;
      }
      pending = parsed.rest;
      for (const { fin, opcode, payload } of parsed.frames) {
        if (members.get(user.id) !== member) return;
        if (!fin || opcode === 0x8) close(member);
        else if (opcode === 0x9) socket.write(frame(0xa, payload));
        else if (opcode === 0x2) forward(member, payload);
        else if (opcode === 0x1) command(member, payload.toString('utf8'));
      }
    });
    socket.on('close', () => leave(member));
    socket.on('error', () => leave(member));
    member.timer = setInterval(() => check(member), checkMs);
    member.timer.unref();
    check(member);
    return null;
  }

  return { upgrade, talking: (jobId) => [...(rooms.get(jobId)?.keys() ?? [])] };
}
