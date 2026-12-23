import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'reference', 'limiteds.json');
const CUTOFF = Date.parse('2019-01-01T00:00:00Z');
const TYPES = new Set([8, 18, 19, 41, 42, 43, 44, 45, 46, 47]);
const SORTS = [0, 4, 5];
const MAX_PAGES = 60;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function get(url) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) return r.json();
    await r?.body?.cancel();
    if (r && r.status !== 429 && r.status < 500) return null;
    await wait(Math.min(30000, 3000 * (attempt + 1)));
  }
  throw new Error(`rate limited: ${url}`);
}

const found = new Map();
for (const sort of SORTS) {
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ Category: 1, SalesTypeFilter: 2, CreatorName: 'Roblox', CreatorType: 'User', IncludeNotForSale: true, Limit: 30, SortType: sort, Cursor: cursor });
    const data = await get(`https://catalog.roblox.com/v1/search/items/details?${q}`);
    if (!data) break;
    for (const d of data.data) {
      const kind = ['LimitedUnique', 'Limited'].find((k) => d.itemRestrictions?.includes(k));
      if (d.itemType === 'Asset' && kind && d.creatorTargetId === 1 && TYPES.has(d.assetType) && Date.parse(d.itemCreatedUtc) < CUTOFF) {
        found.set(d.id, { id: d.id, name: d.name.replace(/\s+/g, ' ').trim(), type: d.assetType, unique: kind === 'LimitedUnique', created: d.itemCreatedUtc.slice(0, 10), description: (d.description ?? '').trim() });
      }
    }
    cursor = data.nextPageCursor ?? '';
    if (!cursor) break;
    await wait(700);
  }
  console.log(`sort ${sort}: ${found.size}`);
}
const known = new Map(JSON.parse(await readFile(file, 'utf8').catch(() => '[]')).map((i) => [i.id, i]));
const save = () => writeFile(file, `[\n${[...found.values()].filter((i) => 'stock' in i).sort((a, b) => a.id - b.id).map((i) => `  ${JSON.stringify(i)}`).join(',\n')}\n]\n`);
let n = 0;
for (const item of found.values()) {
  const old = known.get(item.id);
  if (old) Object.assign(item, { stock: old.stock, price: old.price, average: old.average });
  else {
    const data = await get(`https://economy.roblox.com/v1/assets/${item.id}/resale-data`);
    if (!data) continue;
    Object.assign(item, { stock: data.assetStock ?? data.sales ?? null, price: data.originalPrice ?? null, average: data.recentAveragePrice ?? null });
    await wait(250);
  }
  if (++n % 50 === 0) {
    await save();
    console.log(`${n}/${found.size}`);
  }
}
await save();
console.log(`${n} limiteds`);
