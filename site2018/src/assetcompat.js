import zlib from 'node:zlib';

const MAGIC = Buffer.from('<roblox!\x89\xff\r\n\x1a\n', 'latin1');
const NEW_TYPES = 0x1c;
const CONTENT = 0x22;
const CONTENT_NAMES = { MeshContent: 'MeshId', TextureContent: 'TextureId', ImageContent: 'Image', AnimationContent: 'AnimationId', AudioContent: 'SoundId' };
const ASSET_URL = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:roblox|robloxlabs)\.com\/+(?:v1\/)?asset\/?\?(?:.*&)?id=(\d+)[^"<>\s]*$/i;

const ASSET_PREFIX = /https?:\/\/(?:(?:www|web|assetgame)\.)?roblox\.com\/+asset\/?\?id=(?=\d|["'])/gi;

export const canConvert = typeof zlib.zstdDecompressSync === 'function';
export const NODE_NEEDED = '22.15';

export function assetUri(value) {
  const m = ASSET_URL.exec(value.trim());
  return m ? `rbxassetid://${m[1]}` : value;
}

function lz4(src, length) {
  const out = Buffer.alloc(length);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let literal = token >> 4;
    if (literal === 15) {
      let b;
      do {
        b = src[i++];
        literal += b;
      } while (b === 255);
    }
    src.copy(out, o, i, i + literal);
    i += literal;
    o += literal;
    if (i >= src.length) break;
    const offset = src.readUInt16LE(i);
    i += 2;
    if (offset === 0 || offset > o) throw new Error('bad compressed chunk');
    let match = token & 15;
    if (match === 15) {
      let b;
      do {
        b = src[i++];
        match += b;
      } while (b === 255);
    }
    for (match += 4; match > 0 && o < length; match--, o++) out[o] = out[o - offset];
  }
  if (o !== length) throw new Error('short compressed chunk');
  return out;
}

function unpack(data, length) {
  const zstd = data.length >= 4 && data.readUInt32LE(0) === 0xfd2fb528;
  if (zstd && !canConvert) throw new Error(`this file comes from a newer Studio and needs Node ${NODE_NEEDED} or later to convert, but this is Node ${process.versions.node}`);
  if (zstd) return zlib.zstdDecompressSync(data);
  return lz4(data, length);
}

function chunk(name, data) {
  const head = Buffer.alloc(16);
  head.write(name, 0, 'latin1');
  head.writeUInt32LE(data.length, 8);
  return Buffer.concat([head, data]);
}

function lengthPrefixed(text) {
  const bytes = Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(bytes.length);
  return Buffer.concat([head, bytes]);
}

function strings(data, at, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const n = data.readUInt32LE(at);
    if (at + 4 + n > data.length) throw new Error('bad string');
    out.push(data.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  return { out, at };
}

function interleaved(data, at, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const v = ((data[at + i] << 24) | (data[at + count + i] << 16) | (data[at + 2 * count + i] << 8) | data[at + 3 * count + i]) >>> 0;
    out.push((v >>> 1) ^ -(v & 1));
  }
  return out;
}

function property(data, classes) {
  const id = data.readUInt32LE(0);
  const nameLength = data.readUInt32LE(4);
  const name = data.toString('utf8', 8, 8 + nameLength);
  const at = 8 + nameLength;
  const owner = classes.get(id);
  if (!owner || at >= data.length) return data;
  const type = data[at];
  if (type === 0x01) {
    let changed = false;
    const { out } = strings(data, at + 1, owner.count);
    const next = out.map((b) => {
      if (b.length < 20) return b;
      const text = b.toString('latin1');
      const uri = b.length > 400 ? text.replace(ASSET_PREFIX, 'rbxassetid://') : assetUri(text).replace(ASSET_PREFIX, 'rbxassetid://');
      if (uri === text) return b;
      changed = true;
      return Buffer.from(uri, 'latin1');
    });
    return changed ? Buffer.concat([data.subarray(0, at + 1), ...next.map(lengthPrefixed)]) : data;
  }
  if (type === CONTENT && CONTENT_NAMES[name]) {
    const kinds = interleaved(data, at + 1, owner.count);
    const start = at + 1 + 4 * owner.count;
    const { out } = strings(data, start + 4, data.readUInt32LE(start));
    let next = 0;
    const values = kinds.map((k) => (k === 1 ? assetUri(out[next++].toString('utf8')) : ''));
    const renamed = name === 'TextureContent' && owner.name === 'MeshPart' ? 'TextureID' : CONTENT_NAMES[name];
    return Buffer.concat([data.subarray(0, 4), lengthPrefixed(renamed), Buffer.from([0x01]), ...values.map(lengthPrefixed)]);
  }
  return type >= NEW_TYPES ? null : data;
}

function binaryModel(buffer) {
  const parts = [buffer.subarray(0, 32)];
  const classes = new Map();
  let at = 32;
  while (at + 16 <= buffer.length) {
    const name = buffer.toString('latin1', at, at + 4);
    const packed = buffer.readUInt32LE(at + 4);
    const length = buffer.readUInt32LE(at + 8);
    const stored = packed || length;
    if (at + 16 + stored > buffer.length) throw new Error('truncated model');
    const raw = buffer.subarray(at + 16, at + 16 + stored);
    at += 16 + stored;
    const data = packed ? unpack(raw, length) : raw;
    if (name === 'SSTR') continue;
    if (name === 'INST') {
      const n = data.readUInt32LE(4);
      classes.set(data.readUInt32LE(0), { name: data.toString('utf8', 8, 8 + n), count: data.readUInt32LE(9 + n) });
    }
    const next = name === 'PROP' ? property(data, classes) : data;
    if (next) parts.push(chunk(name, next));
    if (name === 'END\0') break;
  }
  return Buffer.concat(parts);
}

function xmlModel(buffer) {
  const text = buffer.toString('utf8');
  return Buffer.from(text.replace(/<url>([^<]*)<\/url>/g, (_, url) => `<url>${assetUri(url.replaceAll('&amp;', '&'))}</url>`).replace(ASSET_PREFIX, 'rbxassetid://'));
}

function writeMesh(vertices, faces) {
  const head = Buffer.alloc(12);
  head.writeUInt16LE(12, 0);
  head[2] = 40;
  head[3] = 12;
  head.writeUInt32LE(vertices.length / 40, 4);
  head.writeUInt32LE(faces.length / 12, 8);
  return Buffer.concat([Buffer.from('version 2.00\n'), head, vertices, faces]);
}

function mesh(buffer) {
  const version = buffer.toString('latin1', 8, 12);
  const major = Number(version.split('.')[0]);
  if (!(major >= 3 && major <= 5)) return buffer;
  const at = buffer.indexOf(10) + 1;
  const headerSize = buffer.readUInt16LE(at);
  let vertexSize = 40;
  let vertexCount;
  let faceCount;
  let lodCount;
  let bones = 0;
  if (major === 3) {
    vertexSize = buffer[at + 2];
    lodCount = buffer.readUInt16LE(at + 6);
    vertexCount = buffer.readUInt32LE(at + 8);
    faceCount = buffer.readUInt32LE(at + 12);
  } else {
    vertexCount = buffer.readUInt32LE(at + 4);
    faceCount = buffer.readUInt32LE(at + 8);
    lodCount = buffer.readUInt16LE(at + 12);
    bones = buffer.readUInt16LE(at + 14);
  }
  const vertexAt = at + headerSize;
  const faceAt = vertexAt + vertexCount * vertexSize + (bones ? vertexCount * 8 : 0);
  const lodAt = faceAt + faceCount * 12;
  if (lodAt + lodCount * 4 > buffer.length) throw new Error('truncated mesh');
  const firstLod = lodCount >= 2 ? buffer.readUInt32LE(lodAt + 4) : faceCount;
  const used = firstLod > 0 && firstLod <= faceCount ? firstLod : faceCount;
  let vertices = buffer.subarray(vertexAt, vertexAt + vertexCount * vertexSize);
  if (vertexSize === 36) {
    const wide = Buffer.alloc(vertexCount * 40, 255);
    for (let i = 0; i < vertexCount; i++) vertices.copy(wide, i * 40, i * 36, i * 36 + 36);
    vertices = wide;
  }
  return writeMesh(vertices, buffer.subarray(faceAt, faceAt + used * 12));
}

export function toEra(buffer, failed = () => {}) {
  try {
    if (buffer.subarray(0, 14).equals(MAGIC)) return binaryModel(buffer);
    const start = buffer.toString('latin1', 0, 64).trimStart();
    if (start.startsWith('<roblox')) return xmlModel(buffer);
    if (start.startsWith('version ')) return mesh(buffer);
  } catch (err) {
    failed(err);
    return buffer;
  }
  return buffer;
}
