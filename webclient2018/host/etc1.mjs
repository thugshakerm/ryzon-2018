const TABLES = [
  [2, 8, -2, -8],
  [5, 17, -5, -17],
  [9, 29, -9, -29],
  [13, 42, -13, -42],
  [18, 60, -18, -60],
  [24, 80, -24, -80],
  [33, 106, -33, -106],
  [47, 183, -47, -183],
];

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const ext4 = (v) => (v << 4) | v;
const ext5 = (v) => (v << 3) | (v >> 2);
const signed3 = (v) => (v & 4 ? v - 8 : v);

export function decodeEtc1(data, width, height) {
  const out = new Uint8Array(width * height * 4);
  const bw = Math.ceil(width / 4);
  const bh = Math.ceil(height / 4);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const o = (by * bw + bx) * 8;
      if (o + 8 > data.length) return out;
      const hi = (data[o] << 24 | data[o + 1] << 16 | data[o + 2] << 8 | data[o + 3]) >>> 0;
      const lo = (data[o + 4] << 24 | data[o + 5] << 16 | data[o + 6] << 8 | data[o + 7]) >>> 0;
      const diff = (hi >> 1) & 1;
      const flip = hi & 1;
      const t1 = TABLES[(hi >> 5) & 7];
      const t2 = TABLES[(hi >> 2) & 7];
      let c1;
      let c2;
      if (diff) {
        const r = (hi >>> 27) & 31;
        const g = (hi >>> 19) & 31;
        const b = (hi >>> 11) & 31;
        c1 = [ext5(r), ext5(g), ext5(b)];
        c2 = [ext5((r + signed3((hi >>> 24) & 7)) & 31), ext5((g + signed3((hi >>> 16) & 7)) & 31), ext5((b + signed3((hi >>> 8) & 7)) & 31)];
      } else {
        c1 = [ext4((hi >>> 28) & 15), ext4((hi >>> 20) & 15), ext4((hi >>> 12) & 15)];
        c2 = [ext4((hi >>> 24) & 15), ext4((hi >>> 16) & 15), ext4((hi >>> 8) & 15)];
      }
      for (let x = 0; x < 4; x++) {
        for (let y = 0; y < 4; y++) {
          const px = bx * 4 + x;
          const py = by * 4 + y;
          if (px >= width || py >= height) continue;
          const second = flip ? y >= 2 : x >= 2;
          const base = second ? c2 : c1;
          const table = second ? t2 : t1;
          const bit = x * 4 + y;
          const idx = (((lo >>> (bit + 16)) & 1) << 1) | ((lo >>> bit) & 1);
          const d = table[idx];
          const p = (py * width + px) * 4;
          out[p] = clamp(base[0] + d);
          out[p + 1] = clamp(base[1] + d);
          out[p + 2] = clamp(base[2] + d);
          out[p + 3] = 255;
        }
      }
    }
  }
  return out;
}
