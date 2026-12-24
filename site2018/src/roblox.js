import { ASSET_TYPES } from './avatar.js';
import { TYPE_NAMES } from './market.js';

const CATALOG = 'https://catalog.roblox.com/v1';
const ECONOMY = 'https://economy.roblox.com';
export const FILE_TYPES = { 1: 'Image', 3: 'Audio', 4: 'Mesh', 10: 'Model', 13: 'Decal', 24: 'Animation', 40: 'Mesh Part' };
const BUNDLES = { 1: 'BodyParts', 2: 'AvatarAnimations' };
const BUNDLE_NAMES = { BodyParts: 'Package', AvatarAnimations: 'Animation Package' };
const PAGES = 3;
const FULL = 6;
const FRESH = 10 * 60 * 1000;
const STALE = 24 * 60 * 60 * 1000;
const BUSY = 'Roblox is limiting how fast we can look things up. Try again in a minute.';
const DOWN = "Roblox isn't answering right now. Try again in a minute.";
const BY_PLAYERS = new Set(['clothing', 'shirts', 'tshirts', 'pants']);

export const SEARCHES = {
  all: ['Everything', 1, 0],
  collectibles: ['Collectibles', 1, 0],
  clothing: ['Clothing', 3, 0],
  body: ['Body Parts', 18, 0],
  accessories: ['Accessories', 11, 0],
  hats: ['Hats', 11, 54],
  hair: ['Hair', 18, 20],
  faces: ['Faces', 18, 10],
  heads: ['Heads', 18, 15],
  face: ['Face accessories', 11, 21],
  neck: ['Neck accessories', 11, 22],
  shoulder: ['Shoulder accessories', 11, 23],
  front: ['Front accessories', 11, 24],
  back: ['Back accessories', 11, 25],
  waist: ['Waist accessories', 11, 26],
  gear: ['Gear', 11, 5],
  shirts: ['Shirts', 3, 56],
  tshirts: ['T-Shirts', 3, 55],
  pants: ['Pants', 3, 57],
  packages: ['Packages', 18, 37],
  animations: ['Animation packages', 12, 38],
};
export const ORDERS = { 0: 'Relevance', 1: 'Most Favorited', 2: 'Bestselling', 3: 'Recently Updated', 4: 'Price (Low to High)', 5: 'Price (High to Low)' };

const whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);

export const itemType = (kind, type) => (kind === 'bundle' ? BUNDLE_NAMES[type] : TYPE_NAMES[type] ?? ASSET_TYPES[type] ?? FILE_TYPES[type]) ?? 'Not in 2018';
export const wearable = (kind, type) => (kind === 'bundle' ? Object.hasOwn(BUNDLE_NAMES, type) : Object.hasOwn(ASSET_TYPES, type));

function listing(d) {
  const kind = d.itemType === 'Bundle' ? 'bundle' : 'asset';
  const type = kind === 'bundle' ? BUNDLES[d.bundleType] ?? '' : d.assetType;
  const marks = d.itemRestrictions ?? [];
  const limited = marks.includes('LimitedUnique') || (marks.includes('Collectible') && d.totalQuantity > 0) ? 'limitedu' : marks.includes('Limited') ? 'limited' : '';
  const free = d.priceStatus === 'Free';
  const offSale = !limited && !free && (d.isOffSale === true || d.priceStatus === 'Off Sale' || !Number.isSafeInteger(d.price));
  return {
    kind, id: d.id, name: String(d.name ?? ''), description: String(d.description ?? ''), type, typeName: itemType(kind, type), usable: wearable(kind, type),
    creator: String(d.creatorName ?? ''), creatorId: d.creatorTargetId ?? 0, price: offSale ? null : whole(d.price), offSale, limited,
    lowest: whole(d.lowestResalePrice ?? d.lowestPrice), quantity: whole(d.totalQuantity), favorites: whole(d.favoriteCount), created: Date.parse(d.itemCreatedUtc ?? '') || null,
  };
}

export function createRoblox({ fetchImpl = fetch, gap = 600, wait = 2500, tries = 3, patience = 8, calm = 9000, db = null } = {}) {
  const urgent = [];
  const patient = [];
  let running = false;
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));

  async function request(url, tries) {
    let last = 0;
    for (let attempt = 0; attempt < tries; attempt++) {
      if (attempt) await pause(wait * attempt);
      try {
        const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        last = r.status;
        if (r.ok) return await r.json();
        await r.body?.cancel();
        if (last !== 429 && last < 500) return null;
      } catch {
        last = 0;
      }
    }
    throw new Error(last === 429 ? BUSY : DOWN);
  }

  async function run() {
    if (running) return;
    running = true;
    while (urgent.length || patient.length) {
      const hurried = urgent.length > 0;
      const job = urgent.shift() ?? patient.shift();
      await request(job.url, hurried ? tries : patience).then(job.done, job.fail);
      if (gap) await pause(gap);
    }
    running = false;
  }

  db?.exec('CREATE TABLE IF NOT EXISTS roblox_pages (url TEXT PRIMARY KEY, at INTEGER NOT NULL, answer TEXT NOT NULL) WITHOUT ROWID');
  const q = db && {
    get: db.prepare('SELECT at, answer FROM roblox_pages WHERE url = ?'),
    put: db.prepare('INSERT OR REPLACE INTO roblox_pages (url, at, answer) VALUES (?, ?, ?)'),
    trim: db.prepare('DELETE FROM roblox_pages WHERE at < ? OR url IN (SELECT url FROM roblox_pages ORDER BY at DESC LIMIT -1 OFFSET 600)'),
  };
  const facts = new Map();
  const recent = new Map();
  const going = new Map();
  const kept = (url) => {
    const row = q ? q.get.get(url) : recent.get(url);
    return row && Date.now() - row.at < STALE ? { at: row.at, answer: q ? JSON.parse(row.answer) : row.answer } : null;
  };
  let touched = 0;

  async function ask(url, turns) {
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      let reset = 0;
      touched = Date.now();
      try {
        const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        status = r.status;
        if (r.ok) {
          const answer = await r.json();
          if (q) {
            q.trim.run(Date.now() - STALE);
            q.put.run(url, Date.now(), JSON.stringify(answer));
          } else recent.set(url, { at: Date.now(), answer });
          return answer;
        }
        reset = Number(r.headers?.get('retry-after') ?? r.headers?.get('x-ratelimit-reset')) || 0;
        await r.body?.cancel();
      } catch {
        status = 0;
      }
      if (status && status !== 429 && status < 500) return null;
      if (attempt >= turns) throw new Error(status === 429 ? BUSY : DOWN);
      await pause(attempt < 2 ? wait * (attempt * 2 + 1) / 4 : Math.min(20000, Math.max(reset * 1000, wait * 2)));
    }
  }

  function fetchPage(url, turns = tries) {
    if (!going.has(url)) going.set(url, ask(url, turns).finally(() => going.delete(url)));
    return going.get(url);
  }

  async function browse(url, signal) {
    signal?.throwIfAborted();
    const known = kept(url);
    if (!known) return fetchPage(url);
    if (Date.now() - known.at > FRESH) fetchPage(url, 0).catch(() => {});
    return known.answer;
  }

  let warming = false;
  async function warm(wishes) {
    if (warming) return;
    warming = true;
    for (const wish of wishes) {
      const url = address(wish).url;
      if (kept(url)) continue;
      do await pause(calm); while (Date.now() - touched < calm);
      await fetchPage(url, 0).catch(() => {});
    }
    warming = false;
  }

  const get = (url, now = true) => new Promise((done, fail) => {
    (now ? urgent : patient).push({ url, done, fail });
    run();
  });

  function address({ type = 'all', sale = 'any', order = 0, keyword = '', creator = '', min = null, max = null, old = false, cursor = '' }) {
    const [, category, subcategory] = SEARCHES[type] ?? SEARCHES.all;
    const params = new URLSearchParams({ Category: category, Limit: 30, SortType: order });
    if (subcategory) params.set('Subcategory', subcategory);
    if (keyword) params.set('Keyword', keyword);
    const maker = creator || (old && !BY_PLAYERS.has(type) ? 'Roblox' : '');
    if (maker) params.set('CreatorName', maker);
    if (min !== null) params.set('MinPrice', min);
    if (max !== null) params.set('MaxPrice', max);
    if (sale === 'limited') params.set('SalesTypeFilter', 2);
    if (sale === 'any' || sale === 'off') params.set('IncludeNotForSale', 'true');
    if (cursor) params.set('Cursor', cursor);
    return { params, url: `${CATALOG}/search/items/details?${params}` };
  }

  async function search(wish, signal) {
    const { sale = 'any', old = false, cursor = '' } = wish;
    const keep = { any: () => true, sale: (i) => !i.offSale, off: (i) => i.offSale, limited: (i) => i.limited }[sale];
    const items = [];
    let next = cursor;
    for (let page = 0; page < PAGES && items.length < FULL; page++) {
      const answer = await browse(address({ ...wish, cursor: next }).url, signal);
      if (!answer) return { items, next: null, refused: true };
      items.push(...(answer.data ?? []).map(listing).filter((i) => i.usable && keep(i) && (!old || (i.created !== null && i.created < Date.UTC(2019, 0, 1)))));
      next = answer.nextPageCursor ?? null;
      if (!next) break;
    }
    for (const i of items) {
      facts.delete(`${i.kind}:${i.id}`);
      facts.set(`${i.kind}:${i.id}`, i);
      if (facts.size > 5000) facts.delete(facts.keys().next().value);
    }
    const seen = new Set();
    return { items: items.filter((i) => !seen.has(`${i.kind}:${i.id}`) && seen.add(`${i.kind}:${i.id}`)), next };
  }

  async function asset(id, now = true) {
    const d = await get(`${ECONOMY}/v2/assets/${id}/details`, now);
    if (!d) return null;
    const type = Number(d.AssetTypeId);
    const extra = wearable('asset', type) ? await get(`${CATALOG}/catalog/items/${id}/details?itemType=Asset`, now) : null;
    const found = listing({ ...extra, id, itemType: 'Asset', assetType: type, name: d.Name, description: d.Description, creatorName: d.Creator?.Name, creatorTargetId: d.Creator?.CreatorTargetId });
    found.created = Date.parse(d.Created) || null;
    if (!extra) {
      found.limited = d.IsLimitedUnique ? 'limitedu' : d.IsLimited ? 'limited' : '';
      found.offSale = !found.limited && !d.IsForSale;
      found.price = found.offSale ? null : whole(d.PriceInRobux) ?? 0;
    }
    if (found.limited) {
      const resale = await get(`${ECONOMY}/v1/assets/${id}/resale-data`, now);
      found.original = whole(d.PriceInRobux) || whole(resale?.originalPrice) || found.price;
      found.average = whole(resale?.recentAveragePrice);
      found.quantity = whole(resale?.assetStock) || found.quantity || whole(resale?.sales);
    }
    return found;
  }

  async function bundle(id, now = true) {
    const d = await get(`${CATALOG}/bundles/${id}/details`, now);
    if (!d) return null;
    const extra = await get(`${CATALOG}/catalog/items/${id}/details?itemType=Bundle`, now);
    const type = String(d.bundleType ?? '');
    const kind = Object.keys(BUNDLES).find((k) => BUNDLES[k] === type);
    const found = listing({ ...extra, id, itemType: 'Bundle', bundleType: Number(kind), name: d.name, description: d.description });
    found.creator ||= String(d.creator?.name ?? '');
    if (!extra) {
      found.offSale = !d.product?.isForSale;
      found.price = found.offSale ? null : whole(d.product?.priceInRobux) ?? 0;
    }
    return found;
  }

  return { search, warm, known: (kind, id) => facts.get(`${kind}:${id}`) ?? null, item: (kind, id, now) => (kind === 'bundle' ? bundle(id, now) : asset(id, now)) };
}
