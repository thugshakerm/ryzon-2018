const MAGIC = [0x52, 0x53, 0x42, 0x31];
const SEED = 42;
const P1 = 0x9e3779b1;
const P2 = 0x85ebca77;
const P3 = 0xc2b2ae3d;
const P4 = 0x27d4eb2f;
const P5 = 0x165667b1;

const rotate = (x, n) => (x << n) | (x >>> (32 - n));

export function xxhash32(bytes, seed = SEED) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;
  let h = (seed + P5) | 0;
  if (bytes.length >= 16) {
    const lanes = [seed + P1 + P2, seed + P2, seed, seed - P1].map((v) => v | 0);
    for (; at + 16 <= bytes.length; at += 16) {
      for (let i = 0; i < 4; i += 1) lanes[i] = Math.imul(rotate((lanes[i] + Math.imul(view.getUint32(at + 4 * i, true), P2)) | 0, 13), P1);
    }
    h = (rotate(lanes[0], 1) + rotate(lanes[1], 7) + rotate(lanes[2], 12) + rotate(lanes[3], 18)) | 0;
  }
  h = (h + bytes.length) | 0;
  for (; at + 4 <= bytes.length; at += 4) h = Math.imul(rotate((h + Math.imul(view.getUint32(at, true), P3)) | 0, 17), P4);
  for (; at < bytes.length; at += 1) h = Math.imul(rotate((h + Math.imul(bytes[at], P5)) | 0, 11), P1);
  h = Math.imul(h ^ (h >>> 15), P2);
  h = Math.imul(h ^ (h >>> 13), P3);
  return (h ^ (h >>> 16)) >>> 0;
}

const mask = (key, i) => (((key >>> (8 * (i & 3))) & 255) + i * 41) & 255;

export function openScript(code) {
  let key = 0;
  for (let i = 3; i >= 0; i -= 1) key = (key << 8) | (((code[i] ^ MAGIC[i]) - i * 41) & 255);
  return code.map((b, i) => b ^ mask(key, i));
}

export function sealScript(plain) {
  const key = xxhash32(plain);
  return plain.map((b, i) => b ^ mask(key, i));
}

export function fillScript(code, size, text) {
  const plain = openScript(code);
  const encoder = new TextEncoder();
  const blank = encoder.encode('{}'.padEnd(size));
  const filled = encoder.encode(text);
  if (filled.length > size) return code;
  for (let at = plain.indexOf(blank[0]); at >= 0; at = plain.indexOf(blank[0], at + 1)) {
    if (!blank.every((b, i) => plain[at + i] === b)) continue;
    plain.fill(32, at, at + size).set(filled, at);
    return sealScript(plain);
  }
  throw new Error('the script has no room for saved values');
}

const rot13 = (text) => text.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < 'n' ? 13 : -13)));

export function findScript(bytes, base, size, name) {
  const wanted = Array.from(new TextEncoder().encode(`${rot13(name)}\0`));
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset + base, size >>> 2);
  for (let at = bytes.indexOf(wanted[0], base); at >= 0 && at < base + size; at = bytes.indexOf(wanted[0], at + 1)) {
    if (!wanted.every((b, i) => bytes[at + i] === b)) continue;
    for (let i = words.indexOf(at); i >= 0; i = words.indexOf(at, i + 1)) {
      const data = words[i + 1];
      const length = words[i + 2];
      if (data > base && data < base + size && length > 0 && length < 1 << 21) return base + 4 * i;
    }
  }
  throw new Error(`the engine has no script named ${name}`);
}

export function installScript({ x, memory, base, size, code, takes, spare }) {
  if (!code?.length) throw new Error(`the script for ${takes} is missing`);
  const at = x.rt_malloc_export(code.length);
  const bytes = new Uint8Array(memory.buffer);
  bytes.set(code, at);
  const view = new DataView(memory.buffer);
  const first = findScript(bytes, base, size, takes);
  const second = findScript(bytes, base, size, spare);
  for (const offset of [4, 8]) view.setUint32(second + offset, view.getUint32(first + offset, true), true);
  view.setUint32(first + 4, at, true);
  view.setUint32(first + 8, code.length, true);
  return at;
}
