import { ASSET_TYPES } from './avatar.js';
import { TYPE_NAMES } from './market.js';

const CATALOG = 'https://catalog.roblox.com/v1';
const ECONOMY = 'https://economy.roblox.com';
export const FILE_TYPES = { 1: 'Image', 3: 'Audio', 4: 'Mesh', 10: 'Model', 13: 'Decal', 24: 'Animation', 40: 'Mesh Part' };
const BUNDLES = { 1: 'BodyParts', 2: 'AvatarAnimations' };
const BUNDLE_NAMES = { BodyParts: 'Package', AvatarAnimations: 'Animation Package' };
const PAGES = 4;

export const SEARCHES = {
  all: ['Everything', 1, 0],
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
export const SALES = { any: 'Any', sale: 'On sale', off: 'Off sale', limited: 'Limited' };
export const ORDERS = { 0: 'Relevance', 1: 'Most favorited', 2: 'Bestselling', 3: 'Newest', 4: 'Cheapest first', 5: 'Priciest first' };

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

export function createRoblox({ fetchImpl = fetch, gap = 600, wait = 2500, tries = 3, patience = 8 } = {}) {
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
    throw new Error(last === 429 ? 'Roblox is limiting how fast we can look things up. Try again in a minute.' : "Roblox isn't answering right now. Try again in a minute.");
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

  const get = (url, now = true) => new Promise((done, fail) => {
    (now ? urgent : patient).push({ url, done, fail });
    run();
  });

  async function search({ type = 'all', sale = 'any', order = 0, keyword = '', creator = '', min = null, max = null, old = false, cursor = '' }) {
    const [, category, subcategory] = SEARCHES[type] ?? SEARCHES.all;
    const params = new URLSearchParams({ Category: category, Limit: 30, SortType: order });
    if (subcategory) params.set('Subcategory', subcategory);
    if (keyword) params.set('Keyword', keyword);
    if (creator) params.set('CreatorName', creator);
    if (min !== null) params.set('MinPrice', min);
    if (max !== null) params.set('MaxPrice', max);
    if (sale === 'limited') params.set('SalesTypeFilter', 2);
    if (sale === 'any' || sale === 'off') params.set('IncludeNotForSale', 'true');
    const keep = { any: () => true, sale: (i) => !i.offSale && !i.limited, off: (i) => i.offSale, limited: (i) => i.limited }[sale];
    const items = [];
    let next = cursor;
    for (let page = 0; page < PAGES && items.length < 15; page++) {
      if (next) params.set('Cursor', next);
      const answer = await get(`${CATALOG}/search/items/details?${params}`);
      if (!answer) return { items, next: null, refused: true };
      items.push(...(answer.data ?? []).map(listing).filter((i) => keep(i) && (!old || (i.created !== null && i.created < Date.UTC(2019, 0, 1)))));
      next = answer.nextPageCursor ?? null;
      if (!next) break;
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

  return { search, item: (kind, id, now) => (kind === 'bundle' ? bundle(id, now) : asset(id, now)) };
}
