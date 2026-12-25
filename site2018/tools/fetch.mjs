import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateRawSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(root, 'vendor');
const readJson = async (name) => JSON.parse(await readFile(path.join(root, 'reference', name), 'utf8'));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const RETRY = new Set([429, 500, 502, 503, 504]);
const WHITESPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20]);
const archives = new Map();

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function get(url, headers = {}, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (attempt >= attempts || !RETRY.has(res.status)) throw new Error(`${res.status} ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
  }
}

async function save(file, buf) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buf);
}

export function cdnFile(url) {
  const u = new URL(url);
  const segments = u.pathname.split('/').filter(Boolean);
  if (!segments.length || segments.some((s) => s === '.' || s === '..')) throw new Error(`bad CDN path ${url}`);
  return path.join(vendor, 'cdn', u.host, ...segments);
}

async function pinned(file, expected, download) {
  if (await exists(file)) {
    const have = sha256(await readFile(file));
    if (have === expected) return false;
  }
  const buf = await download();
  const got = sha256(buf);
  if (got !== expected) throw new Error(`sha256 mismatch for ${path.relative(root, file)}: expected ${expected}, got ${got}`);
  await save(file, buf);
  return true;
}

async function commonCrawl(source) {
  const match = /^commoncrawl:(.+)#(\d+)\+(\d+)$/.exec(source);
  const [, file, offset, length] = match;
  const start = Number(offset);
  const end = start + Number(length) - 1;
  const record = gunzipSync(await get(`https://data.commoncrawl.org/${file}`, { Range: `bytes=${start}-${end}` }, 10));
  const http = record.indexOf('HTTP/1.');
  let body = record.indexOf('\r\n\r\n', http) + 4;
  let stop = record.length;
  while (stop > body && WHITESPACE.has(record[stop - 1])) stop--;
  while (body < stop && WHITESPACE.has(record[body])) body++;
  return record.subarray(body, stop);
}

export function zipMember(zip, name) {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip central directory');
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
    if (entry !== name) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressed);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data);
    throw new Error(`unsupported zip method ${method} for ${name}`);
  }
  throw new Error(`${name} not in archive`);
}

export function tarMember(tar, name) {
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const text = (from, length) => tar.toString('latin1', at + from, at + from + length).split('\0')[0].trim();
    const size = parseInt(text(124, 12), 8);
    if (text(0, 100) === name) return Buffer.from(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} not in archive`);
}

export function withoutEmailKeys(buf) {
  if (!buf.includes('/cdn-cgi/l/email-protection')) return buf;
  return Buffer.from(buf.toString('latin1').replace(/(email-protection#|data-cfemail=")[0-9a-f]+/g, '$1'), 'latin1');
}

async function fromSource(source) {
  if (source.startsWith('commoncrawl:')) return commonCrawl(source);
  const zip = /^zip:(.+?)!(.+)$/.exec(source);
  if (zip) {
    if (!archives.has(zip[1])) archives.set(zip[1], get(zip[1]));
    return zipMember(await archives.get(zip[1]), zip[2]);
  }
  const tar = /^tgz:(.+?)!(.+)$/.exec(source);
  if (tar) return tarMember(gunzipSync(await get(tar[1])), tar[2]);
  const inline = /^cssdata:(.+?)!(.+)$/.exec(source);
  if (inline) {
    const css = (await get(inline[1])).toString('utf8');
    const start = `${inline[2]}{background-image:url(data:image/svg+xml;base64,`;
    const at = css.indexOf(start);
    if (at < 0) throw new Error(`${inline[2]} not in ${inline[1]}`);
    return Buffer.from(css.slice(at + start.length, css.indexOf(')', at + start.length)), 'base64');
  }
  return get(source);
}

function cssAssets(css, cssUrl) {
  const found = new Set();
  for (const m of css.matchAll(/url\(\s*["']?([^"')?#]+)/g)) {
    if (m[1].startsWith('data:')) continue;
    const u = new URL(m[1], cssUrl);
    if (u.protocol === 'https:') found.add(`${u.origin}${u.pathname}`);
  }
  return found;
}

function imageAssets(html) {
  const found = new Set();
  for (const m of html.matchAll(/(?:https?:)?\/\/images\.rbxcdn\.com\/([A-Za-z0-9_.-]+)/g)) found.add(`https://images.rbxcdn.com/${m[1]}`);
  return found;
}

async function main() {
  const captures = await readJson('captures.json');
  const bundles = await readJson('bundles.json');
  const libs = await readJson('libs.json');
  const assets = await readJson('assets.json');
  const places = await readJson('places.json');
  let downloaded = 0;

  for (const c of captures) {
    if (await pinned(path.join(vendor, 'captures', `${c.id}.html`), c.sha256, async () => withoutEmailKeys(await fromSource(c.source)))) downloaded++;
  }
  for (const item of [...bundles, ...libs]) {
    if (await pinned(cdnFile(item.url), item.sha256, () => get(item.url))) downloaded++;
  }
  for (const a of assets) {
    if (await pinned(cdnFile(a.url), a.sha256, () => fromSource(a.source))) downloaded++;
  }
  for (const p of places) {
    if (await pinned(path.join(vendor, 'places', p.file), p.sha256, () => fromSource(p.source))) downloaded++;
  }

  const wanted = new Set();
  for (const b of bundles.filter((x) => x.kind === 'css')) {
    for (const a of cssAssets(await readFile(cdnFile(b.url), 'utf8'), b.url)) wanted.add(a);
  }
  for (const c of captures) {
    for (const i of imageAssets(await readFile(path.join(vendor, 'captures', `${c.id}.html`), 'utf8'))) wanted.add(i);
  }

  const missing = [];
  for (const url of wanted) {
    const file = cdnFile(url);
    if (await exists(file)) continue;
    try {
      await save(file, await get(url, {}, 2));
      downloaded++;
    } catch (err) {
      missing.push({ asset: url, error: err.message });
    }
  }

  await save(path.join(vendor, 'missing.json'), `${JSON.stringify(missing, null, 2)}\n`);
  console.log(`fetched ${downloaded} files; ${missing.length} assets unavailable (vendor/missing.json)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
