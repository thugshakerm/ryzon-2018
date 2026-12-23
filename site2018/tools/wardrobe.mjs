import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CUTOFF = Date.parse('2019-01-01T00:00:00Z');
const PER_TYPE = 60;
const MAX_PAGES = 8;
const ASSETS = [[8, 11, 54], [41, 18, 20], [42, 11, 21], [43, 11, 22], [44, 11, 23], [45, 11, 24], [46, 11, 25], [47, 11, 26], [19, 11, 5], [11, 3, 56], [2, 3, 55], [12, 3, 57]];
const BUNDLES = [['BodyParts', 18, 37], ['AvatarAnimations', 12, 38]];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function get(url) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    await r.body?.cancel();
    if (r.status !== 429 && r.status < 500) throw new Error(`${r.status} ${url}`);
    await wait(Math.min(30000, 4000 * (attempt + 1)));
  }
  throw new Error(`rate limited: ${url}`);
}

async function search(category, subcategory, keep) {
  const found = [];
  let cursor = '';
  for (let page = 0; page < MAX_PAGES && found.length < PER_TYPE; page++) {
    const q = new URLSearchParams({ Category: category, Subcategory: subcategory, CreatorName: 'Roblox', CreatorType: 'User', Limit: 30, SortType: 1, SortAggregation: 5, Cursor: cursor });
    const data = await get(`https://catalog.roblox.com/v1/search/items/details?${q}`);
    found.push(...data.data.filter((d) => Date.parse(d.itemCreatedUtc) < CUTOFF && keep(d)));
    cursor = data.nextPageCursor ?? '';
    if (!cursor) break;
    await wait(1500);
  }
  return found.slice(0, PER_TYPE);
}

const assets = [];
for (const [type, category, subcategory] of ASSETS) {
  const found = await search(category, subcategory, (d) => d.itemType === 'Asset' && d.assetType === type);
  assets.push(...found.map((d) => ({ id: d.id, name: d.name.replace(/\s+/g, ' ').trim(), type })));
  console.log(type, found.length);
}
assets.push(...JSON.parse(await readFile(path.join(root, 'reference', 'classic-items.json'), 'utf8')));
const bundles = [];
for (const [kind, category, subcategory] of BUNDLES) {
  const found = await search(category, subcategory, (d) => d.itemType === 'Bundle');
  bundles.push(...found.map((d) => ({ id: d.id, name: d.name.replace(/\s+/g, ' ').trim(), kind, items: (d.bundledItems ?? []).filter((i) => i.type === 'Asset').map((i) => i.id) })));
  console.log(kind, found.length);
}
const lines = (list) => list.map((x) => `    ${JSON.stringify(x)}`).join(',\n');
await writeFile(path.join(root, 'reference', 'wardrobe.json'), `{\n  "assets": [\n${lines(assets)}\n  ],\n  "bundles": [\n${lines(bundles)}\n  ]\n}\n`);
