import { escapeHtml } from './templates.js';
import { slug } from './games.js';

const PAGE = 42;
export const CATEGORIES = [
  ['featured', 'Featured', null],
  ['hats', 'Hats', [8]],
  ['hair', 'Hair', [41]],
  ['faceaccessories', 'Face Accessories', [42]],
  ['neck', 'Neck', [43]],
  ['shoulder', 'Shoulder', [44]],
  ['front', 'Front', [45]],
  ['back', 'Back', [46]],
  ['waist', 'Waist', [47]],
  ['clothing', 'Clothing', [2, 11, 12]],
  ['heads', 'Heads', [17]],
  ['faces', 'Faces', [18]],
  ['gear', 'Gear', [19]],
  ['bundles', 'Bundles', 'BodyParts'],
  ['animations', 'Animations', 'AvatarAnimations'],
];
export const TYPE_NAMES = { 2: 'T-Shirt', 8: 'Hat', 11: 'Shirt', 12: 'Pants', 17: 'Head', 18: 'Face', 19: 'Gear', 41: 'Hair Accessory', 42: 'Face Accessory', 43: 'Neck Accessory', 44: 'Shoulder Accessory', 45: 'Front Accessory', 46: 'Back Accessory', 47: 'Waist Accessory' };

export function createMarket({ db, now, wardrobe }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, item_id)
    ) WITHOUT ROWID;
  `);
  const q = {
    add: db.prepare('INSERT OR IGNORE INTO inventory (user_id, kind, item_id, created_at) VALUES (?, ?, ?, ?)'),
    drop: db.prepare('DELETE FROM inventory WHERE user_id = ? AND kind = ? AND item_id = ?'),
    has: db.prepare('SELECT 1 FROM inventory WHERE user_id = ? AND kind = ? AND item_id = ?'),
    of: db.prepare('SELECT kind, item_id AS id FROM inventory WHERE user_id = ? ORDER BY created_at DESC, item_id'),
  };
  const items = new Map();
  for (const a of wardrobe.assets) items.set(`asset:${a.id}`, { kind: 'asset', id: a.id, name: a.name, type: a.type, typeName: TYPE_NAMES[a.type] ?? 'Item' });
  for (const b of wardrobe.bundles) items.set(`bundle:${b.id}`, { kind: 'bundle', id: b.id, name: b.name, type: b.kind, typeName: b.kind === 'AvatarAnimations' ? 'Animation Package' : 'Bundle', items: b.items });
  const all = [...items.values()];

  const matches = (item, filter) => filter === null || (Array.isArray(filter) ? filter.includes(item.type) : item.type === filter);

  return {
    all({ keyword = '', filter = null }) {
      const word = keyword.trim().toLowerCase();
      return all.filter((i) => (filter === null || filter.includes(i.type)) && (!word || i.name.toLowerCase().includes(word)));
    },
    find: (kind, id) => items.get(`${kind}:${id}`) ?? null,
    search({ category = 'featured', keyword = '', page = 1, from = all }) {
      const filter = (CATEGORIES.find(([id]) => id === category) ?? CATEGORIES[0])[2];
      const word = keyword.trim().toLowerCase();
      let list = from.filter((i) => matches(i, filter) && (!word || i.name.toLowerCase().includes(word)));
      if (filter === null && !word && from === all) {
        const seen = new Map();
        const rank = new Map(list.map((i) => {
          const n = seen.get(i.type) ?? 0;
          seen.set(i.type, n + 1);
          return [i, n];
        }));
        list = list.sort((a, b) => rank.get(a) - rank.get(b));
      }
      return { items: list.slice((page - 1) * PAGE, page * PAGE), total: list.length, pages: Math.max(1, Math.ceil(list.length / PAGE)) };
    },
    add: (userId, item) => q.add.run(userId, item.kind, item.id, now()),
    remove: (userId, item) => q.drop.run(userId, item.kind, item.id),
    owns: (userId, item) => Boolean(q.has.get(userId, item.kind, item.id)),
    inventory: (userId) => q.of.all(userId).map((r) => items.get(`${r.kind}:${r.id}`)).filter(Boolean),
  };
}

export function createMarketPages({ market, page, json, html, csrfOk, version, css, www, avatarOrigin, userById }) {
  const image = (i, size) => `${www}/${i.kind === 'bundle' ? `bundle-thumbnail/image?bundleId` : 'asset-thumbnail/image?assetId'}=${i.id}&width=${size}&height=${size}&format=png`;
  const link = (i) => `/${i.kind === 'bundle' ? 'bundles' : 'catalog'}/${i.id}/${slug(i.name)}`;
  const head = `<link rel=stylesheet href=/pages/extra.css?v=${version}>`;
  const tile = (i) => `<div class="CatalogItemOuter BigOuter"><div class="SmallCatalogItemView BigView"><div class="CatalogItemInner BigInner"><div class="roblox-item-image image-large"><a class=item-image-wrapper href="${link(i)}"><img loading=lazy width=110 height=110 alt="${escapeHtml(i.name)}" src="${escapeHtml(image(i, 110))}"></a></div><div id=textDisplay><div class="CatalogItemName"><a class=name href="${link(i)}">${escapeHtml(i.name)}</a></div><div class=robux-price>Free</div></div></div></div></div>`;

  function listing(req, user, params, { title, base, from, note }) {
    const category = CATEGORIES.some(([id]) => id === params.get('category')) ? params.get('category') : 'featured';
    const keyword = String(params.get('keyword') ?? '').slice(0, 50);
    const current = Math.max(1, Math.floor(Number(params.get('page')) || 1));
    const found = market.search({ category, keyword, page: current, ...(from ? { from } : {}) });
    const href = (c, n = 1) => escapeHtml(`${base}?category=${c}${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}${n > 1 ? `&page=${n}` : ''}`);
    const nav = CATEGORIES.map(([id, name]) => `<li><a class="assetTypeFilter${id === category ? ' selected' : ''}" href="${href(id)}">${from && id === 'featured' ? 'All' : name}</a></li>`).join('');
    const pager = found.pages > 1 ? `<div class=catalog-pager>${current > 1 ? `<a class=btn-control-sm href="${href(category, current - 1)}">Previous</a>` : ''}<span>Page ${current} of ${found.pages}</span>${current < found.pages ? `<a class=btn-control-sm href="${href(category, current + 1)}">Next</a>` : ''}</div>` : '';
    const content = `${head}<div id=catalog class=creator-page><h1>${escapeHtml(title)}</h1><form class=catalog-search action="${base}"><input type=hidden name=category value="${category}"><input class="form-control input-field" name=keyword maxlength=50 placeholder=Search aria-label=Search value="${escapeHtml(keyword)}"><button class=btn-secondary-sm>Search</button></form><div class=catalog-columns><div class=left-nav-menu><h2>Category</h2><ul>${nav}</ul></div><div class=right-content>${found.items.map(tile).join('') || `<p class=empty-note>${escapeHtml(note)}</p>`}<div class=clear></div>${pager}</div></div></div>`;
    return page(req, user, { title, pageName: 'Catalog', path: base, pageCss: css }, content);
  }

  function detail(req, user, item) {
    const owned = market.owns(user.id, item);
    const parts = item.items?.length && item.kind === 'bundle' ? item.items.map((id) => market.find('asset', id)).filter(Boolean) : [];
    const content = `${head}<div class="row page-content item-page"><div class="section-content item-top"><div class=item-picture><img alt="${escapeHtml(item.name)}" src="${escapeHtml(image(item, 420))}"></div><div class=item-info><h2>${escapeHtml(item.name)}</h2><div class=text-label>By <a class=text-name href=/users/1/profile>ROBLOX</a></div><hr><dl><dt class=text-label>Price</dt><dd class=text-lead>Free</dd><dt class=text-label>Type</dt><dd>${escapeHtml(item.typeName)}</dd></dl>
<div class=item-actions data-item-kind=${item.kind} data-item-id=${item.id} data-avatar="${escapeHtml(avatarOrigin)}"><button type=button class=btn-buy-md data-item-action=get${owned ? ' hidden' : ''}>Get</button><button type=button class=btn-primary-md data-item-action=wear${owned ? '' : ' hidden'}>Wear</button><button type=button class=btn-control-md data-item-action=delete${owned ? '' : ' hidden'}>Delete from Inventory</button><p class="text-error form-message" role=alert></p></div></div></div>
${parts.length ? `<h3>Included</h3><div class=section-content>${parts.map(tile).join('')}<div class=clear></div></div>` : ''}</div><script src=/pages/forms.js?v=${version} defer></script>`;
    return page(req, user, { title: item.name, pageName: 'CatalogItem', path: link(item), pageCss: css }, content);
  }

  return async function handle(req, res, lower, user, params) {
    const item = /^\/(catalog|bundles)\/(\d+)(?:\/(.*))?$/.exec(lower);
    const found = item && market.find(item[1] === 'bundles' ? 'bundle' : 'asset', Number(item[2]));
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/catalog' || lower === '/catalog/browse.aspx') return html(res, 200, listing(req, user, params, { title: 'Catalog', base: '/catalog', note: 'No items found.' })), true;
      if (found) return html(res, 200, detail(req, user, found)), true;
      const inventory = /^\/users\/(\d+)\/inventory$/.exec(lower);
      const owner = inventory && userById(Number(inventory[1]));
      if (owner) return html(res, 200, listing(req, user, params, { title: owner.id === user.id ? 'My Inventory' : `${owner.username}'s Inventory`, base: `/users/${owner.id}/inventory`, from: market.inventory(owner.id), note: 'There are no items here yet.' })), true;
      return false;
    }
    if (req.method !== 'POST' || !found || !['get', 'delete'].includes(item[3])) return false;
    if (!csrfOk(req, res)) return true;
    market[item[3] === 'get' ? 'add' : 'remove'](user.id, found);
    json(res, 200, { success: true });
    return true;
  };
}
