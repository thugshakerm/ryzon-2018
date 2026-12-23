const tag = (b, at, text) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const RATES = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];
const V1 = { 3: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], 2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] };
const V2 = { 3: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], 1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };

function wav(b, d) {
  let rate = 0;
  let bytes = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const size = d.getUint32(at + 4, true);
    if (tag(b, at, 'fmt ') && at + 20 <= b.length) {
      rate = d.getUint32(at + 12, true);
      bytes = d.getUint32(at + 16, true);
    } else if (tag(b, at, 'data')) return rate && bytes ? { ms: (Math.min(size, b.length - at - 8) * 1000) / bytes, frequency: rate } : null;
    at += 8 + size + (size & 1);
  }
  return null;
}

function ogg(b, d) {
  let rate = 0;
  let skip = 0;
  let last = 0;
  for (let at = 0; at + 27 <= b.length && tag(b, at, 'OggS');) {
    const segments = b[at + 26];
    let body = at + 27 + segments;
    if (body > b.length) break;
    if (!rate) {
      if (body + 16 <= b.length && tag(b, body + 1, 'vorbis')) rate = d.getUint32(body + 12, true);
      else if (body + 12 <= b.length && tag(b, body, 'OpusHead')) {
        rate = 48000;
        skip = d.getUint16(body + 10, true);
      } else return null;
    }
    const high = d.getUint32(at + 10, true);
    if (high !== 0xffffffff) last = high * 4294967296 + d.getUint32(at + 6, true);
    for (let i = 0; i < segments; i++) body += b[at + 27 + i];
    at = body;
  }
  return rate ? { ms: (Math.max(0, last - skip) * 1000) / rate, frequency: rate } : null;
}

function frame(b, at) {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1] >> 3) & 3;
  const layer = (b[at + 1] >> 1) & 3;
  const frequency = RATES[version]?.[(b[at + 2] >> 2) & 3];
  const kbps = layer ? (version === 3 ? V1 : V2)[layer][b[at + 2] >> 4] : 0;
  if (!frequency || !kbps) return null;
  const pad = (b[at + 2] >> 1) & 1;
  const samples = layer === 3 ? 384 : layer === 1 && version !== 3 ? 576 : 1152;
  const size = layer === 3 ? (Math.floor((12000 * kbps) / frequency) + pad) * 4 : Math.floor((samples * 125 * kbps) / frequency) + pad;
  return { size, samples, frequency };
}

function mp3(b) {
  let at = 0;
  if (tag(b, 0, 'ID3') && b.length > 10) at = 10 + ((b[6] & 127) << 21) + ((b[7] & 127) << 14) + ((b[8] & 127) << 7) + (b[9] & 127);
  let frequency = 0;
  let samples = 0;
  while (at + 4 <= b.length) {
    const f = frame(b, at);
    if (!f || (!frequency && at + f.size + 4 <= b.length && !frame(b, at + f.size))) {
      at += 1;
      continue;
    }
    frequency ||= f.frequency;
    samples += f.samples;
    at += f.size;
  }
  return frequency ? { ms: (samples * 1000) / frequency, frequency } : null;
}

export function soundInfo(bytes) {
  if (bytes.length < 16) return null;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (tag(bytes, 0, 'RIFF') && tag(bytes, 8, 'WAVE')) return wav(bytes, d);
  if (tag(bytes, 0, 'OggS')) return ogg(bytes, d);
  return mp3(bytes);
}
