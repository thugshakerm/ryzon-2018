import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const reference = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'reference');
const file = path.join(reference, 'prices.json');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const read = async (name, fallback) => JSON.parse(await readFile(path.join(reference, name), 'utf8').catch(() => fallback));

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

const wardrobe = await read('wardrobe.json', '{}');
const prices = await read('prices.json', '{"assets":{},"bundles":{}}');
const save = () => writeFile(file, `${JSON.stringify(prices, null, 1)}\n`);
let n = 0;
for (const { id } of wardrobe.bundles) {
  if (id in prices.bundles) continue;
  const data = await get(`https://catalog.roblox.com/v1/bundles/${id}/details`);
  prices.bundles[id] = data?.product?.priceInRobux ?? null;
  await wait(300);
}
await save();
for (const { id } of wardrobe.assets) {
  if (id in prices.assets) continue;
  const data = await get(`https://economy.roblox.com/v2/assets/${id}/details`);
  prices.assets[id] = data?.PriceInRobux ?? null;
  if (++n % 50 === 0) {
    await save();
    console.log(n);
  }
  await wait(300);
}
await save();
console.log(`${Object.keys(prices.assets).length} items, ${Object.keys(prices.bundles).length} bundles`);
