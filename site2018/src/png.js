import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 2: 3, 6: 4 };
const MAX_SIDE = 4096;

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc(bytes) {
  let c = -1;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const x = Math.abs(p - a);
  const y = Math.abs(p - b);
  const z = Math.abs(p - c);
  if (x <= y && x <= z) return a;
  return y <= z ? b : c;
}

const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function widen({ width, height, kind, bits, stride, data, palette, clear }) {
  if (bits === 8 && CHANNELS[kind]) return { width, height, channels: CHANNELS[kind], data };
  const out = Buffer.alloc(width * height * 4, 255);
  const top = 2 ** bits - 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      if (kind === 4) {
        const at = y * stride + x * 2;
        out.fill(data[at], to, to + 3);
        out[to + 3] = data[at + 1];
        continue;
      }
      const bit = x * bits;
      const value = (data[y * stride + (bit >> 3)] >> (8 - bits - (bit & 7))) & top;
      if (kind === 0) out.fill(Math.round((value * 255) / top), to, to + 3);
      else {
        if (value * 3 + 2 >= palette.length) throw new Error('bad PNG palette');
        palette.copy(out, to, value * 3, value * 3 + 3);
        if (value < clear.length) out[to + 3] = clear[value];
      }
    }
  }
  return { width, height, channels: 4, data: out };
}

export function decodePng(file) {
  if (file.length < 57 || !file.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const bits = file[24];
  const kind = file[25];
  const samples = SAMPLES[kind];
  const packed = (kind === 0 || kind === 3) && [1, 2, 4].includes(bits);
  if (!samples || !(bits === 8 || packed) || file[28] || !width || !height || width > MAX_SIDE || height > MAX_SIDE) throw new Error('unsupported PNG');
  const parts = [];
  let palette = Buffer.alloc(0);
  let clear = Buffer.alloc(0);
  for (let at = 8; at + 12 <= file.length;) {
    const size = file.readUInt32BE(at);
    const name = file.toString('latin1', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + size);
    if (name === 'IDAT') parts.push(body);
    else if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') clear = body;
    at += size + 12;
  }
  const stride = Math.ceil((width * samples * bits) / 8);
  const step = Math.max(1, (samples * bits) >> 3);
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height });
  if (raw.length !== (stride + 1) * height) throw new Error('truncated PNG');
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    if (filter > 4) throw new Error('unsupported PNG');
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= step ? data[to + x - step] : 0;
      const up = y ? data[to + x - stride] : 0;
      const corner = y && x >= step ? data[to + x - stride - step] : 0;
      const guess = [0, left, up, (left + up) >> 1, filter === 4 ? paeth(left, up, corner) : 0][filter];
      data[to + x] = raw[from + x] + guess;
    }
  }
  return widen({ width, height, kind, bits, stride, data, palette, clear });
}

export function encodePng({ width, height, channels, data }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export function shrinkPng(file, factor) {
  const { width, height, channels, data } = decodePng(file);
  if (width % factor || height % factor) throw new Error('uneven PNG size');
  const w = width / factor;
  const h = height / factor;
  const out = Buffer.alloc(w * h * channels);
  const area = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      let weight = 0;
      for (let j = 0; j < factor; j++) {
        for (let i = 0; i < factor; i++) {
          const at = ((y * factor + j) * width + x * factor + i) * channels;
          const alpha = channels === 4 ? data[at + 3] : 255;
          for (let k = 0; k < 3; k++) sum[k] += data[at + k] * alpha;
          weight += alpha;
        }
      }
      const to = (y * w + x) * channels;
      if (weight) for (let k = 0; k < 3; k++) out[to + k] = Math.round(sum[k] / weight);
      if (channels === 4) out[to + 3] = Math.round(weight / area);
    }
  }
  return encodePng({ width: w, height: h, channels, data: out });
}

export function resizePng(file, size) {
  const { width, height, channels, data } = decodePng(file);
  if (size >= width) return file;
  const w = size;
  const h = Math.max(1, Math.round((height * size) / width));
  const out = Buffer.alloc(w * h * channels);
  for (let y = 0; y < h; y++) {
    const top = (y * height) / h;
    const bottom = ((y + 1) * height) / h;
    for (let x = 0; x < w; x++) {
      const left = (x * width) / w;
      const right = ((x + 1) * width) / w;
      const sum = [0, 0, 0];
      let weight = 0;
      let area = 0;
      for (let j = Math.floor(top); j < Math.min(height, Math.ceil(bottom)); j++) {
        const tall = Math.min(j + 1, bottom) - Math.max(j, top);
        for (let i = Math.floor(left); i < Math.min(width, Math.ceil(right)); i++) {
          const share = tall * (Math.min(i + 1, right) - Math.max(i, left));
          const at = (j * width + i) * channels;
          const alpha = (channels === 4 ? data[at + 3] : 255) * share;
          for (let k = 0; k < 3; k++) sum[k] += data[at + k] * alpha;
          weight += alpha;
          area += share;
        }
      }
      const to = (y * w + x) * channels;
      if (weight) for (let k = 0; k < 3; k++) out[to + k] = Math.round(sum[k] / weight);
      if (channels === 4) out[to + 3] = Math.round(weight / area);
    }
  }
  return encodePng({ width: w, height: h, channels, data: out });
}
