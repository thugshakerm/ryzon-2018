import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HASH = /^[0-9a-f]{32}$/;
const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const MAX_PART = 32 * 1024 * 1024;

function unescapeXml(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (m, hex, dec, name) => (name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))));
}

export function shardOf(hash) {
  let i = 31;
  for (const c of hash) i ^= c.charCodeAt(0);
  return `t${i % 8}`;
}

export function createModels({ dir }) {
  const partFile = (hash) => path.join(dir, 'parts', hash);

  function save(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  }

  function part(data) {
    if (data.length > MAX_PART) throw new Error('model part is too large');
    const hash = createHash('md5').update(data).digest('hex');
    if (!fs.existsSync(partFile(hash))) save(partFile(hash), data);
    return hash;
  }

  return {
    partFile: (sub, segments) => (segments.length === 1 && HASH.test(segments[0]) && shardOf(segments[0]) === sub && fs.existsSync(partFile(segments[0])) ? partFile(segments[0]) : null),
    read(name) {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
      } catch {
        return null;
      }
    },
    store(name, xml) {
      const value = /<ns1:value>\s*(\{[\s\S]*?\})\s*<\/ns1:value>/.exec(xml)?.[1];
      if (!value) return null;
      const scene = JSON.parse(unescapeXml(value));
      const files = new Map(Object.entries(scene.files ?? {}).map(([file, f]) => [file, Buffer.from(String(f.content ?? ''), 'base64')]));
      const obj = files.get('scene.obj');
      const mtl = files.get('scene.mtl');
      if (!obj || !mtl || !scene.camera || !scene.AABB) return null;
      const textures = new Map([...files].filter(([file]) => file !== 'scene.obj' && file !== 'scene.mtl').map(([file, data]) => [file, part(data)]));
      const material = mtl.toString('utf8').replace(/^(\s*map_\w+\s+)(.+?)\s*$/gm, (line, head, file) => (textures.has(file) ? head + textures.get(file) : ''));
      const model = { camera: scene.camera, aabb: scene.AABB, mtl: part(Buffer.from(material)), obj: part(obj), textures: [...textures.values()] };
      save(path.join(dir, `${name}.json`), JSON.stringify(model));
      return model;
    },
    storeMoving(name, xml) {
      const value = /<ns1:value>\s*(\{[\s\S]*?\})\s*<\/ns1:value>/.exec(xml)?.[1];
      if (!value) return null;
      const scene = JSON.parse(unescapeXml(value));
      const entries = Object.entries(scene.PartObjs ?? {});
      if (!entries.length || !scene.Frames?.length || !scene.Camera || !scene.AABB) return null;
      const textures = new Map(Object.entries(scene.Textures ?? {}).map(([file, f]) => [file, part(Buffer.from(String(f.content ?? ''), 'base64'))]));
      const partobjs = Object.fromEntries(entries.map(([piece, { files = {} }]) => {
        const texture = textures.get(files.texture);
        const text = Buffer.from(String(files['scene.mtl']?.content ?? ''), 'base64').toString('utf8');
        const material = text.replace(/^(\s*map_\w+\s+)(.+?)\s*$/gm, (line, head) => (texture ? head + texture : ''));
        return [piece, { files: {
          'scene.obj': { content: part(Buffer.from(String(files['scene.obj']?.content ?? ''), 'base64')) },
          'scene.mtl': { content: part(Buffer.from(material)) },
        } }];
      }));
      const model = { frames: scene.Frames, camera: scene.Camera, aabb: scene.AABB, partobjs };
      save(path.join(dir, `${name}.json`), JSON.stringify(model));
      return model;
    },
  };
}
