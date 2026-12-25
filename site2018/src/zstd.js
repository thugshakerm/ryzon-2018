const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [...Array.from({ length: 32 }, (_, i) => i + 3), 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539];
const ML_BITS = [...Array(32).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const LL_USUAL = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1];
const ML_USUAL = [1, 4, 3, 2, 2, 2, 2, 2, 2, ...Array(37).fill(1), -1, -1, -1, -1, -1, -1, -1];
const OF_USUAL = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
const MAGIC = 0xfd2fb528;

const highBit = (n) => 31 - Math.clz32(n);
const bad = (what) => new Error(`bad zstd data: ${what}`);

function bits(src, pos, n) {
  if (n === 0) return 0;
  if (n > 24) return bits(src, pos, 16) + bits(src, pos + 16, n - 16) * 65536;
  if (pos < 0) return n + pos > 0 ? bits(src, 0, n + pos) << -pos : 0;
  const at = pos >> 3;
  return ((src[at] | (src[at + 1] << 8) | (src[at + 2] << 16) | (src[at + 3] << 24)) >>> (pos & 7)) & ((1 << n) - 1);
}

class Backward {
  constructor(src, start, end) {
    if (end <= start || src[end - 1] === 0) throw bad('empty bit stream');
    this.src = src.subarray(start, end);
    this.left = (end - start - 1) * 8 + highBit(src[end - 1]);
  }

  read(n) {
    this.left -= n;
    return bits(this.src, this.left, n);
  }
}

function fseTable(norm, log) {
  const size = 1 << log;
  const symbol = new Uint8Array(size);
  const width = new Uint8Array(size);
  const base = new Uint16Array(size);
  const next = norm.map((n) => (n < 0 ? 1 : n));
  let high = size;
  norm.forEach((n, s) => {
    if (n < 0) symbol[--high] = s;
  });
  const step = (size >> 1) + (size >> 3) + 3;
  let at = 0;
  norm.forEach((n, s) => {
    for (let i = 0; i < n; i++) {
      symbol[at] = s;
      do at = (at + step) & (size - 1); while (at >= high);
    }
  });
  if (at !== 0) throw bad('uneven table');
  for (let i = 0; i < size; i++) {
    const n = next[symbol[i]]++;
    width[i] = log - highBit(n);
    base[i] = (n << width[i]) - size;
  }
  return { log, symbol, width, base };
}

function readFse(src, at, end, maxLog, maxSymbol) {
  const from = src.subarray(at, end);
  let pos = 4;
  const log = bits(from, 0, 4) + 5;
  if (log > maxLog) throw bad('table too large');
  const norm = [];
  let left = 1 << log;
  while (left > 0) {
    if (norm.length > maxSymbol) throw bad('too many symbols');
    const n = highBit(left + 1) + 1;
    let value = bits(from, pos, n);
    pos += n;
    const low = (1 << (n - 1)) - 1;
    const threshold = (1 << n) - 1 - (left + 1);
    if ((value & low) < threshold) {
      pos--;
      value &= low;
    } else if (value > low) value -= threshold;
    const chance = value - 1;
    left -= Math.abs(chance);
    norm.push(chance);
    if (chance === 0) {
      let repeat;
      do {
        repeat = bits(from, pos, 2);
        pos += 2;
        for (let i = 0; i < repeat; i++) norm.push(0);
      } while (repeat === 3);
    }
  }
  const used = (pos + 7) >> 3;
  if (left < 0 || used > end - at) throw bad('table');
  return { table: fseTable(norm, log), at: at + used };
}

function readHuffman(src, at, end) {
  const head = src[at++];
  const weights = [];
  if (head >= 128) {
    const n = head - 127;
    for (let i = 0; i < n; i++) weights.push(i & 1 ? src[at + (i >> 1)] & 15 : src[at + (i >> 1)] >> 4);
    at += (n + 1) >> 1;
  } else {
    const stop = at + head;
    if (stop > end) throw bad('weights');
    const { table, at: start } = readFse(src, at, stop, 6, 12);
    const stream = new Backward(src, start, stop);
    let [a, b] = [stream.read(table.log), stream.read(table.log)];
    for (;;) {
      weights.push(table.symbol[a]);
      a = table.base[a] + stream.read(table.width[a]);
      if (stream.left < 0) {
        weights.push(table.symbol[b]);
        break;
      }
      [a, b] = [b, a];
      if (weights.length > 255) throw bad('weights');
    }
    at = stop;
  }
  const sum = weights.reduce((n, w) => n + (w ? 1 << (w - 1) : 0), 0);
  if (!sum) throw bad('weights');
  const log = highBit(sum) + 1;
  const rest = (1 << log) - sum;
  if (log > 11 || (rest & (rest - 1)) !== 0) throw bad('weights');
  weights.push(highBit(rest) + 1);
  const symbol = new Uint8Array(1 << log);
  const width = new Uint8Array(1 << log);
  let fill = 0;
  for (let w = 1; w <= log; w++) {
    weights.forEach((have, s) => {
      if (have !== w) return;
      const span = 1 << (w - 1);
      symbol.fill(s, fill, fill + span);
      width.fill(log + 1 - w, fill, fill + span);
      fill += span;
    });
  }
  return { huffman: { log, symbol, width }, at };
}

function huffmanStream({ log, symbol, width }, src, start, end, out, from, to) {
  const stream = new Backward(src, start, end);
  let left = stream.left;
  for (let i = from; i < to; i++) {
    const code = bits(stream.src, left - log, log);
    out[i] = symbol[code];
    left -= width[code];
  }
  if (left !== 0) throw bad('literals');
}

function readLiterals(src, at, end, state) {
  const type = src[at] & 3;
  const format = (src[at] >> 2) & 3;
  if (type < 2) {
    const wide = format === 1 ? 2 : format === 3 ? 3 : 1;
    const size = wide === 1 ? src[at] >> 3 : (src[at] >> 4) + (src[at + 1] << 4) + (wide === 3 ? src[at + 2] << 12 : 0);
    at += wide;
    if (type === 1) return { literals: Buffer.alloc(size, src[at]), at: at + 1 };
    if (at + size > end) throw bad('literals');
    return { literals: src.subarray(at, at + size), at: at + size };
  }
  const each = format < 2 ? 10 : format === 2 ? 14 : 18;
  const size = bits(src, at * 8 + 4, each);
  const packed = bits(src, at * 8 + 4 + each, each);
  at += format < 2 ? 3 : format + 2;
  const stop = at + packed;
  if (stop > end) throw bad('literals');
  if (type === 2) ({ huffman: state.huffman, at } = readHuffman(src, at, stop));
  if (!state.huffman) throw bad('no literal table');
  const literals = Buffer.allocUnsafe(size);
  if (format === 0) huffmanStream(state.huffman, src, at, stop, literals, 0, size);
  else {
    const quarter = (size + 3) >> 2;
    let start = at + 6;
    for (let i = 0; i < 4; i++) {
      const next = i < 3 ? start + src.readUInt16LE(at + i * 2) : stop;
      if (next > stop) throw bad('literals');
      huffmanStream(state.huffman, src, start, next, literals, i * quarter, i < 3 ? (i + 1) * quarter : size);
      start = next;
    }
  }
  return { literals, at: stop };
}

const KINDS = [
  { name: 'll', shift: 6, max: 9, last: 35, usual: fseTable(LL_USUAL, 6) },
  { name: 'of', shift: 4, max: 8, last: 31, usual: fseTable(OF_USUAL, 5) },
  { name: 'ml', shift: 2, max: 9, last: 52, usual: fseTable(ML_USUAL, 6) },
];

function block(src, at, end, out, o, first, state) {
  const read = readLiterals(src, at, end, state);
  const { literals } = read;
  at = read.at;
  let count = src[at++];
  if (count === 255) {
    count = src.readUInt16LE(at) + 0x7f00;
    at += 2;
  } else if (count > 127) count = ((count - 128) << 8) + src[at++];
  let used = 0;
  const { repeats } = state;
  if (count) {
    const modes = src[at++];
    for (const k of KINDS) {
      const mode = (modes >> k.shift) & 3;
      if (mode === 0) state[k.name] = k.usual;
      else if (mode === 1) state[k.name] = { log: 0, symbol: [src[at++]], width: [0], base: [0] };
      else if (mode === 2) ({ table: state[k.name], at } = readFse(src, at, end, k.max, k.last));
      if (!state[k.name] || state[k.name].symbol[0] > k.last) throw bad('sequence table');
    }
    const { ll, of, ml } = state;
    const stream = new Backward(src, at, end);
    let l = stream.read(ll.log);
    let f = stream.read(of.log);
    let m = stream.read(ml.log);
    for (let i = 0; i < count; i++) {
      const code = of.symbol[f];
      const value = 2 ** code + stream.read(code);
      const match = ML_BASE[ml.symbol[m]] + stream.read(ML_BITS[ml.symbol[m]]);
      const plain = LL_BASE[ll.symbol[l]] + stream.read(LL_BITS[ll.symbol[l]]);
      if (i < count - 1) {
        l = ll.base[l] + stream.read(ll.width[l]);
        m = ml.base[m] + stream.read(ml.width[m]);
        f = of.base[f] + stream.read(of.width[f]);
      }
      let offset;
      if (value > 3) {
        offset = value - 3;
        repeats.unshift(offset);
        repeats.pop();
      } else {
        const which = value - 1 + (plain === 0 ? 1 : 0);
        offset = which === 3 ? repeats[0] - 1 : repeats[which];
        if (which) {
          repeats.splice(Math.min(which, 2), 1);
          repeats.unshift(offset);
        }
      }
      if (used + plain > literals.length || o + plain + match > out.length || offset < 1 || offset > o + plain - first) throw bad('sequence');
      literals.copy(out, o, used, used + plain);
      used += plain;
      o += plain;
      if (offset >= match) {
        out.copyWithin(o, o - offset, o - offset + match);
        o += match;
      } else for (const stop = o + match; o < stop; o++) out[o] = out[o - offset];
    }
    if (stream.left !== 0) throw bad('sequences');
  }
  if (o + literals.length - used > out.length) throw bad('too long');
  literals.copy(out, o, used);
  return o + literals.length - used;
}

export function unzstd(src, length) {
  const out = Buffer.alloc(length);
  let at = 0;
  let o = 0;
  while (at + 4 <= src.length) {
    const magic = src.readUInt32LE(at);
    at += 4;
    if (magic >>> 4 === 0x184d2a5) {
      at += 4 + src.readUInt32LE(at);
      continue;
    }
    if (magic !== MAGIC) throw bad('not a frame');
    const flags = src[at++];
    const single = (flags >> 5) & 1;
    at += (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + [single, 2, 4, 8][flags >> 6];
    const first = o;
    const state = { repeats: [1, 4, 8], huffman: null, ll: null, of: null, ml: null };
    for (let last = 0; !last;) {
      if (at + 3 > src.length) throw bad('cut short');
      const head = src.readUIntLE(at, 3);
      at += 3;
      last = head & 1;
      const type = (head >> 1) & 3;
      const size = head >> 3;
      if (type === 3 || at + (type === 1 ? 1 : size) > src.length || (type !== 2 && o + size > length)) throw bad('block');
      if (type === 0) src.copy(out, o, at, at + size);
      else if (type === 1) out.fill(src[at], o, o + size);
      o = type === 2 ? block(src, at, at + size, out, o, first, state) : o + size;
      at += type === 1 ? 1 : size;
    }
    if (flags & 4) at += 4;
  }
  if (o !== length) throw bad('wrong length');
  return out;
}
