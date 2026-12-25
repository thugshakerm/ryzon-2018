import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TEXTURES = path.join('content', 'textures');
const run = promisify(execFile);

export function unzip(zip) {
  const files = new Map();
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip file');
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n -= 1) {
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength).replaceAll('\\', '/').replace(/^\/+/, '');
    files.set(name, () => {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      return method === 0 ? Buffer.from(data) : inflateRawSync(data);
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

async function download(ref) {
  const file = path.join(ROOT, 'vendor', path.basename(ref.url));
  const matches = (b) => crypto.createHash('sha256').update(b).digest('hex') === ref.sha256;
  const kept = await readFile(file).catch(() => null);
  if (kept && matches(kept)) return kept;
  await mkdir(path.dirname(file), { recursive: true });
  console.log(`downloading ${ref.url}`);
  await run('curl', ['-fsSL', '--retry', '4', '-o', `${file}.part`, ref.url]);
  const got = await readFile(`${file}.part`);
  if (!matches(got)) throw new Error(`${ref.url} does not match voice/files.json`);
  await rename(`${file}.part`, file);
  return got;
}

async function main() {
  const ref = JSON.parse(await readFile(path.join(ROOT, 'voice', 'files.json'), 'utf8'));
  const out = path.join(ROOT, 'out', 'content');
  await stat(out).catch(() => {
    throw new Error('run tools/content.py first');
  });
  const manifestFile = path.join(ROOT, 'out', 'content.json');
  const before = JSON.stringify(JSON.parse(await readFile(manifestFile, 'utf8')));
  const manifest = JSON.parse(before);
  const known = new Map(manifest.map((entry) => [entry[0], entry]));
  const add = (name, size, dir) => {
    const entry = [name, size, dir];
    if (known.has(name)) manifest[manifest.indexOf(known.get(name))] = entry;
    else manifest.push(entry);
    known.set(name, entry);
  };
  let count = 0;
  for (const pack of ref.packages) {
    const zip = unzip(await download(pack));
    for (const name of pack.files) {
      const data = zip.get(name)?.();
      if (!data) throw new Error(`${name} is not in the download`);
      const rel = path.posix.join(TEXTURES, name);
      await mkdir(path.dirname(path.join(out, rel)), { recursive: true });
      await writeFile(path.join(out, rel), data);
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i += 1) if (!known.has(parts.slice(0, i).join('/'))) add(parts.slice(0, i).join('/'), 0, true);
      add(rel, data.length, false);
    }
    count += pack.files.length;
  }
  const text = JSON.stringify(manifest);
  if (text !== before) await writeFile(manifestFile, text);
  console.log(`${count} voice chat pictures from Roblox's ${ref.date} release`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
