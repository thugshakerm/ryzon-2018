import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, 'out'));
const PACKED = path.join(OUT, 'packed');
const JOBS = Number(process.env.JOBS ?? Math.min(4, os.availableParallelism()));
const SMALL = 1024;
const WORTH = 0.95;
const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_LGWIN, BROTLI_PARAM_SIZE_HINT } = zlib.constants;

const PACKERS = {
  '.br': (size) => zlib.createBrotliCompress({
    params: { [BROTLI_PARAM_QUALITY]: size > 5e7 ? 9 : 10, [BROTLI_PARAM_LGWIN]: 24, [BROTLI_PARAM_SIZE_HINT]: Math.min(size, 0x7fffffff) },
  }),
  '.gz': (size) => zlib.createGzip({ level: size > 5e7 ? 6 : 9 }),
};

const modified = async (file) => {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return 0;
  }
};

async function files() {
  const list = ['roblox.wasm', 'image.bin'];
  for (const entry of await readdir(path.join(OUT, 'content'), { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) list.push(path.relative(OUT, path.join(entry.parentPath, entry.name)));
  }
  return list;
}

const total = { '.br': 0, '.gz': 0 };

async function pack(name, ext) {
  const source = path.join(OUT, name);
  const { size, mtimeMs } = await stat(source);
  if (size < SMALL) return;
  const target = path.join(PACKED, name + ext);
  const skipped = path.join(PACKED, 'same', name + ext);
  if ((await modified(target)) >= mtimeMs || (await modified(skipped)) >= mtimeMs) return;
  await mkdir(path.dirname(target), { recursive: true });
  const partial = `${target}.partial`;
  await pipeline(createReadStream(source, { highWaterMark: 1 << 20 }), PACKERS[ext](size), createWriteStream(partial));
  const packed = (await stat(partial)).size;
  if (packed > size * WORTH) {
    await unlink(partial);
    await rm(target, { force: true });
    await mkdir(path.dirname(skipped), { recursive: true });
    createWriteStream(skipped).end();
    return;
  }
  await rename(partial, target);
  if (size > 1e7) console.log(`${name}${ext}: ${(size / 1e6).toFixed(1)} MB to ${(packed / 1e6).toFixed(1)} MB`);
  total[ext] += size - packed;
}

const work = [];
for (const name of await files()) for (const ext of Object.keys(PACKERS)) work.push([name, ext]);
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let job = work.shift(); job; job = work.shift()) await pack(...job);
}));
console.log(`saved ${(total['.br'] / 1e6).toFixed(1)} MB with brotli and ${(total['.gz'] / 1e6).toFixed(1)} MB with gzip`);
