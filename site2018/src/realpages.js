import { hasModel, isAnimation } from './thumbnails.js';
import { escapeHtml, render } from './templates.js';
import { ASSET_TYPES, PACKAGE_BASE as BUNDLE_PRODUCT } from './avatar.js';
import { slug } from './games.js';
import { TYPE_NAMES, typeLabel } from './market.js';
import { productUrl } from './productpages.js';
import { wholeFrom } from './numbers.js';

const DECAL = 13;
const PER_PAGE = 8;
const RESULTS = 42;
const MAX_KEYWORD = 50;
const PEOPLE = 12;

const CATEGORY = {
  0: null, 1: null, 2: null, 3: [2, 11, 12], 4: [17, 18, 'BodyParts'], 5: [19], 11: [8, 41, 42, 43, 44, 45, 46, 47], 12: ['AvatarAnimations'],
};
const SUBCATEGORY = {
  9: [8], 10: [18], 11: ['BodyParts'], 12: [11], 13: [2], 14: [12], 15: [17], 19: CATEGORY[11], 20: [41], 21: [42], 22: [43], 23: [44], 24: [45], 25: [46], 26: [47], 27: ['AvatarAnimations'],
};
const MENU = [
  [1, 'All Categories', []],
  [0, 'Featured', [[19, 'Featured Accessories'], [27, 'Featured Animations'], [10, 'Featured Faces'], [11, 'Featured Packages']]],
  [2, 'Collectibles', []],
  [3, 'Clothing', [[12, 'Shirts'], [13, 'T-Shirts'], [14, 'Pants']]],
  [4, 'Body Parts', [[15, 'Heads'], [10, 'Faces'], [11, 'Packages']]],
  [5, 'Gear', [[5, 'All Gear']]],
  [11, 'Accessories', [[9, 'Hats'], [20, 'Hair'], [21, 'Face'], [22, 'Neck'], [23, 'Shoulder'], [24, 'Front'], [25, 'Back'], [26, 'Waist']]],
  [12, 'Avatar Animations', []],
];
const SORTS = [[0, 'Relevance', false], [1, 'Most Favorited', false], [2, 'Bestselling', false], [3, 'Recently Updated', false], [4, 'Price (Low to High)', true], [5, 'Price (High to Low)', true]];
const BADGES = { 1: ['Administrator', 'administrator'], 2: ['Friendship', 'friendship'], 6: ['Homestead', 'homestead'], 12: ['Veteran', 'veteran'] };
const YEAR = 365 * 24 * 60 * 60 * 1000;

const bool = (v) => (v ? 'true' : 'false');
const ids = (url, name) => {
  const out = [];
  for (const [k, v] of url.searchParams) if (k.toLowerCase().replace('[]', '') === name) out.push(...v.split(',').map(Number));
  return [...new Set(out)].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
};

export function createRealPages({ creations = { find: () => null }, staff = { rank: () => 0, takedown: () => null, terminated: () => false, terminatedIds: () => [] }, products, groupPages, db, now, templates, site, games, social, avatars, market, purchase = (user, item, { price }) => market.buy(user.id, item, price), settings, page, cards, friendTile, image, json, html, csrfOk, form, version, count, day, short, info }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS item_favorites (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, item_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS profile_items (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, item_id)) WITHOUT ROWID;
  `);
  const q = {
    named: db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE'),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    people: db.prepare("SELECT id, username FROM users WHERE username LIKE ? ESCAPE '\\' AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY LENGTH(username), username COLLATE NOCASE LIMIT ? OFFSET ?"),
    peopleCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\' AND id NOT IN (SELECT value FROM json_each(?))"),
    favorite: db.prepare('INSERT OR IGNORE INTO item_favorites (user_id, item_id, created_at) VALUES (?, ?, ?)'),
    unfavorite: db.prepare('DELETE FROM item_favorites WHERE user_id = ? AND item_id = ?'),
    favorited: db.prepare('SELECT 1 FROM item_favorites WHERE user_id = ? AND item_id = ?'),
    favorites: db.prepare('SELECT COUNT(*) AS n FROM item_favorites WHERE item_id = ?'),
    favoritesOf: db.prepare('SELECT item_id AS id FROM item_favorites WHERE user_id = ? ORDER BY created_at DESC, item_id'),
    collect: db.prepare('INSERT OR IGNORE INTO profile_items (user_id, item_id, created_at) VALUES (?, ?, ?)'),
    uncollect: db.prepare('DELETE FROM profile_items WHERE user_id = ? AND item_id = ?'),
    collected: db.prepare('SELECT item_id AS id FROM profile_items WHERE user_id = ? ORDER BY created_at DESC, item_id'),
  };
  const www = site.origin('www');
  const picture = (i, size) => `${www}/${i.kind === 'bundle' ? 'bundle-thumbnail/image?bundleId' : 'asset-thumbnail/image?assetId'}=${i.id}&width=${size}&height=${size}&format=png`;
  const link = (i) => i.kind === 'pass' || (i.type === 21 && i.placeId) ? productUrl(www, i) : `${www}/${i.kind === 'bundle' ? 'bundles' : 'catalog'}/${i.id}/${slug(i.name)}`;
  const productId = (i) => (i.kind === 'bundle' ? BUNDLE_PRODUCT + i.id : i.id);
  const byProduct = (id) => (id > BUNDLE_PRODUCT ? market.find('bundle', id - BUNDLE_PRODUCT) : market.find('asset', id));
  const profileUrl = (id) => `${www}/users/${id}/profile`;
  const pattern = (word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`;
  const blockedEither = (a, b) => social.isBlocked(a, b) || social.isBlocked(b, a);

  function profile(req, user, target) {
    const t = templates.pages.profile;
    const own = user.id === target.id;
    const friends = social.friends(target.id);
    const friend = social.isFriend(user.id, target.id);
    const incoming = social.requests(user.id).some((f) => f.id === target.id);
    const sent = social.sent(user.id).some((f) => f.id === target.id);
    const playing = games.presence(target.id).placeId;
    const joinable = !own && playing && settings.canFollowIntoGame(user.id, target.id);
    const worn = avatars.get(target.id).assets;
    const created = games.createdBy(target.id).filter((g) => !staff.takedown(g.id));
    const favorites = games.favoritesOf(target.id);
    const earned = [staff.rank(target.id) > 0 && 1, friends.length >= 20 && 2, created.some((g) => g.visits >= 100) && 6, now() - Date.parse(target.created_at) > YEAR && 12].filter(Boolean);
    const pages = [];
    for (let i = 0; i < Math.max(1, worn.length); i += PER_PAGE) {
      pages.push(`<ul class=accoutrement-items-container>${worn.slice(i, i + PER_PAGE).map((a) => render(t.wornItem, { itemUrl: link({ kind: 'asset', ...a }), itemName: a.name, itemImage: picture({ kind: 'asset', id: a.id }, 100) })).join('')}</ul>`);
    }
    const slides = created.map((g, i) => render(t.slideItem, {
      index: i, position: i + 1, active: i ? '' : ' active', placeId: g.id, gameImage: `${www}/asset-thumbnail/image?assetId=${g.id}&width=420&height=420&format=png`,
      gameName: g.name, gameDescription: g.description, playing: count(g.players), visits: short(g.visits),
    })).join('');
    const grid = created.map((g, i) => `<div class=game-container data-index=${i} ng-class="{'shown': ${i} < visibleItems}">${cards([g])}</div>`).join('');
    const section = friends.length
      ? `<div class="section home-friends"><div class=container-header><h3>Friends (${count(friends.length)})</h3><a href=${www}/users/${target.id}/friends class="btn-secondary-xs btn-fixed-width btn-more">See All</a></div><div class=section-content><ul class="hlist friend-list">${friends.slice(0, 9).map((f) => friendTile(f)).join('')}</ul></div></div>` : '';
    const liked = favorites.length
      ? `<div class="container-list favorite-games-container"><div class=container-header><h3>Favorite Games</h3><a href="${www}/users/${target.id}/favorites#!/places" class="btn-secondary-xs btn-fixed-width btn-more">See All</a></div><ul class="hlist game-cards">${cards(favorites.slice(0, 6))}</ul></div>` : '';
    const content = render(t.content, {
      profileId: target.id, profileName: target.username, pastNames: '', pastNamesJson: '""',
      friendCount: friends.length, followerCount: social.followers(target.id).length, followingCount: social.following(target.id).length,
      requestId: incoming ? target.id : 0, areFriends: bool(friend), requestIncoming: bool(incoming), requestSent: bool(sent),
      mayInvite: bool(!own && !friend && !incoming && !sent), mayFollow: bool(!own), isFollowing: bool(social.isFollowing(user.id, target.id)),
      canMessage: bool(!own && settings.canMessage(user.id, target.id)), canJoin: bool(joinable), canTrade: bool(!own && !market.economy.mayTrade(user.id, target.id)), mayBlock: bool(!own), showMore: 'true', isBlocked: bool(social.isBlocked(user.id, target.id)),
      isOwn: bool(own), statusUrl: '/home/updatestatus', statusText: target.status ?? '', playingPlaceId: playing || 0,
      headshot: image('headshot', target.id, 150), presence: presenceDot(target.id), chatDisabled: bool(settings.choice(user.id, 'app-chat-privacy') === 'NoOne'), avatarImage: image('avatar', target.id, 352),
      about: target.about ?? '', wornCount: worn.length, wornPages: pages.join(''), friends: section + liked,
      badges: earned.length ? render(t.badges, { badgeItems: earned.map((id) => render(t.badgeItem, { badgeId: id, badgeName: BADGES[id][0], badgeIcon: BADGES[id][1] })).join('') }) : '',
      joined: day(Date.parse(target.created_at)), placeVisits: count(created.reduce((n, g) => n + g.visits, 0)),
      creations: created.length ? render(t.creations, { gridItems: grid, gameCount: created.length, slides }) : `<div class="section-content-off">${escapeHtml(target.username)} has no creations.</div>`,
    });
    return page(req, user, { ...t, title: `${target.username} - Profile`, path: `/users/${target.id}/profile` }, content);
  }

  function makerOf(item) {
    if (item.groupId) return { id: item.groupId, name: item.groupName, url: `${www}/groups/${item.groupId}/${slug(item.groupName)}` };
    const id = item.creatorId ?? 1;
    return { id, name: item.creatorId ? q.user.get(id)?.username ?? item.creatorName : 'RYZON', url: profileUrl(id) };
  }
  const madeBy = (item) => ({ Name: makerOf(item).name, CreatorProfileLink: makerOf(item).url });
  const priceText = (n) => Number(n).toLocaleString('en-US');
  const robux = (n) => (n > 0 ? `<div class="icon-text-wrapper clearfix icon-robux-price-container"><span class="icon-robux"></span><span class="text-robux-lg">${priceText(n)}</span></div>` : '<span class="text-robux-lg">Free</span>');
  const priceArea = (first, label, price, button, note = '') => `<div class="clearfix price-container"><div class="price-container-text">${first ? `<div class="item-first-line">${first}</div>` : ''}${label ? `<div class="text-label field-label price-label">${label}</div>` : ''}<div class="price-info">${price}</div></div><div class="action-button">${button}</div>${note}</div>`;
  const buyButton = (free, disabled) => `<button type="button" class="btn-fixed-width-lg btn-primary-lg${disabled ? '' : ' PurchaseButton'}" ${disabled ? 'disabled' : `data-button-type="main" data-button-action="${free ? 'get' : 'buy'}" data-se="item-buyforrobux"`}>${free ? 'Get' : 'Buy'}</button>`;
  const editButton = '<a href="/my/avatar" class="btn-fixed-width-lg btn-control-lg">Edit Avatar</a>';

  function priceBox(item, owned, resale, mine) {
    const count = item.limited ? owned.length : Number(owned);
    const have = count > 1 ? `Item Owned (${count})` : count ? 'Item Owned' : '';
    if (item.limited && !item.onSale) {
      const note = '<div class="item-note has-price-label">See more <a id="resellersLink" class="text-link">Resellers</a></div>';
      return resale ? priceArea(have, 'Best Price', robux(resale.price), mine ? editButton : buyButton(false, false), note) : priceArea(have || 'No one is currently selling this item.', '', '', count ? editButton : buyButton(false, true));
    }
    if (count) return priceArea(have, '', '', item.type === DECAL ? '' : editButton);
    if (item.offSale) return priceArea('This item is not currently for sale.', '', '', buyButton(false, true));
    return priceArea('', 'Price', robux(item.price ?? 0), buyButton(!item.price, false));
  }

  const entry = (id, label, hidden) => `<li${hidden ? ' class="hidden"' : ''}><a id="${id}" href="javascript:void(0)">${label}</a></li>`;

  function itemMenu(user, item, copies, owned, wearing) {
    const bundle = item.kind === 'bundle';
    const forSale = copies.filter((c) => c.price !== null);
    const idle = copies.filter((c) => c.price === null);
    const shown = Boolean(q.collected.all(user.id).some((r) => r.id === item.id));
    const edit = creations.find(item.id) && creations.mayManage(creations.find(item.id), user.id) ? `<li><a href="/build/${item.id}/update">Configure</a></li>` : '';
    const list = owned ? [
      bundle || item.type === DECAL ? '' : `<li><a class="toggle-wear" data-toggle="${wearing ? 'True' : 'False'}" href="javascript:void(0)">${wearing ? 'Take Off' : 'Wear'}</a></li>`,
      item.limited && !item.onSale ? entry('sell', 'Sell', !idle.length) + entry('take-off-sale', 'Take Off Sale', !forSale.length) : '',
      bundle ? '' : `<li><a class="toggle-profile" data-toggle="${shown ? 'True' : 'False'}" href="javascript:void(0)">${shown ? 'Remove from Profile' : 'Add to Profile'}</a></li>`,
      entry('delete-item', 'Delete'),
    ] : [];
    const report = bundle ? '' : `<li><a id="report-item" class="abuse-report-modal" href="${www}/abusereport/asset?id=${item.id}&amp;RedirectUrl=${encodeURIComponent(link(item))}">Report Item</a></li>`;
    if (!list.length && !report) return '';
    const options = (rows) => rows.map((c) => `<option value="${c.id}">${c.serial ? `#${priceText(c.serial)}` : 'N/A'}</option>`).join('');
    const serials = (rows) => `<div class="form-group${item.unique && rows.length > 1 ? '' : ' hidden'}"><div class="rbx-select-group"><label class="text-label">Serial Number</label><select class="input-field select-option rbx-select serial-dropdown">${options(rows)}</select></div></div>`;
    const name = escapeHtml(item.name);
    const coin = '<span class="icon-robux-16x16"></span>';
    const dialogs = item.limited && owned ? `<div id="sell-modal-content" class="sell-modal hidden">${serials(idle)}<div class="form-group price-form"><input type="text" class="form-control input-field sell-price" placeholder="Price (minimum 1)" maxlength="9" autocomplete="off"><p class="form-control-label invisible">Price is invalid</p></div><div class="text-label commission-label" data-rate="0.3">Marketplace fee (at 30%):${coin}<span class="text-robux commission"></span></div><div class="text-label after-commission-label">You get:${coin}<span class="text-robux after-commission"></span></div></div>`
      + `<div id="take-off-sale-modal-content" class="hidden"><p>Are you sure you want to take the item off sale?</p>${serials(forSale)}</div>`
      + `<div id="confirm-sell-modal" class="sell-modal hidden"><p class="below-market-warning" data-low-price-warning-percentage="10">${name}'s recent average price is ${coin}<span class="text-robux average-price"></span>.</p><p>Are you sure you want to sell ${name} for ${coin}<span class="text-robux attempted-sell-price"></span>?</p></div>` : '';
    return `<div id="item-context-menu"><a class="rbx-menu-item item-context-menu" data-toggle="popover" data-bind="popover-content"><span class="icon-more"></span></a><div class="rbx-popover-content" data-toggle="popover-content"><ul class="dropdown-menu" role="menu">${edit}${list.join('')}${report}</ul></div></div>${dialogs}`;
  }

  async function lookup(kind, id) {
    const known = market.find(kind, id);
    if (known || kind === 'bundle') return known;
    const found = await info.asset(id);
    return found && ASSET_TYPES[found.type] ? { kind, id, name: found.name, type: found.type, typeName: TYPE_NAMES[found.type] ?? ASSET_TYPES[found.type].replace(/([a-z])([A-Z])/g, '$1 $2'), offSale: true } : null;
  }

  const ANIMATION_ICONS = { 53: 'run', 55: 'walk', 50: 'fall', 52: 'jump', 54: 'swim', 48: 'climb', 51: 'idle' };
  const movingUrl = (id) => `/asset-thumbnail-animated/json?assetId=${id}`;

  function movingViewer(html, item, parts) {
    const icons = item.type === 'AvatarAnimations' ? ['run', 'walk', 'fall', 'jump', 'swim', 'climb', 'idle'].map((icon) => parts.find((x) => ANIMATION_ICONS[x.type] === icon)).filter(Boolean) : [];
    if (!isAnimation(item) && !icons.length) return html;
    const url = movingUrl(icons[0]?.id ?? item.id);
    const buttons = icons.map((x, n) => `<button type="button" class="bundle-animation-btn btn-control-md${n ? '' : ' selected'}" title="${escapeHtml(x.name)}" data-index="${n}" data-name="${escapeHtml(x.name)}" data-three-dee-type="animated" data-static-url="" data-animated-asset-url="${movingUrl(x.id)}"><span class="animation-icon icon-${ANIMATION_ICONS[x.type]}-animation"></span></button>`).join('');
    return html
      .replace(/(class="asset-thumb-container[^"]*) three-dee-static"/, '$1 three-dee-animated"')
      .replace(/(\s)three-dee-static(\s+)data-3dtype="static"(\s+)data-url="[^"]*"/, '$1three-dee-animated$2data-3dtype="animated"$3data-url=""')
      .replace(/<span class="thumbnail-span"(?: data-3d-url="[^"]*")?/, `<span class="thumbnail-span" data-animated-asset-url="${url}"`)
      .replace(/(<span class="thumbnail-span-original hidden") data-3d-url="[^"]*"/, `$1 data-animated-asset-url="${url}"`)
      .replace('three-dee-static-icon', 'three-dee-animated-icon')
      .replace('<div class="asset-status-icon">', `${buttons && `<div class="bundle-animation-btn-container">${buttons}</div>`}<div class="asset-status-icon">`);
  }

  async function detail(req, user, item) {
    const bundle = item.kind === 'bundle';
    const t = templates.pages[bundle ? 'bundle' : item.limited ? 'itemgear' : 'item'];
    const copies = market.copies(user.id, item);
    const owned = item.limited ? copies.length > 0 : market.owns(user.id, item);
    const wearing = new Set(avatars.get(user.id).assets.map((a) => a.id));
    const parts = bundle ? ((await info.bundle(item.id))?.items ?? []).map((a) => ({ kind: 'asset', ...a, typeName: TYPE_NAMES[a.type] ?? ASSET_TYPES[a.type] })) : [];
    const total = q.favorites.get(item.id).n;
    const avatar = site.origin('avatar');
    const worn = bundle ? parts.length > 0 && parts.every((p) => wearing.has(p.id)) : wearing.has(item.id);
    const resale = item.limited && !item.onSale ? market.economy.resellers(item.id, 0, 1)[0] ?? null : null;
    const content = movingViewer(render(hasModel(item) ? t.content : t.content.replace(/<button class="enable-three-dee[^>]*><\/button>/, ''), {
      itemId: item.id, itemName: item.name, assetType: bundle ? 'Bundle' : item.typeName, assetTypeId: item.type, productId: productId(item), price: resale ? resale.price : item.price ?? 0,
      creatorName: resale ? resale.owner : makerOf(item).name, creatorId: resale ? resale.userId : makerOf(item).id, creatorUrl: makerOf(item).url, userId: user.id, currentTime: new Date(now()).toISOString(), signedOut: 'False', balance: user.robux,
      wearUrl: `${avatar}/v1/avatar/${bundle ? 'bundles' : 'assets'}/${item.id}/wear`, removeUrl: `${avatar}/v1/avatar/assets/${item.id}/remove`,
      itemUrl: link(item), itemImage: picture(item, 420), thumbnailUrl: picture(item, 420), threeDeeUrl: hasModel(item) ? `${www}/${item.kind}-thumbnail-3d/json?${item.kind}Id=${item.id}` : '', menuShown: ' menu-shown', menu: itemMenu(user, item, copies, owned, worn),
      equipped: worn ? ' equipped' : '', isUnique: bool(item.unique), bestAssetId: resale?.id ?? '', membership: market.economy.membershipOf(user.id),
      restriction: item.unique ? 'Serialized limited release, resellable.' : 'Discontinued item, resellable.', restrictionTag: item.unique ? 'limited-unique' : 'limited',
      priceBox: priceBox(item, item.limited ? copies : owned, resale, resale?.userId === user.id), itemDescription: item.description ?? '', typeName: typeLabel(item), favorites: total, favoritesText: short(total),
      favorited: q.favorited.get(user.id, item.id) ? 'favorited' : '',
      parts: parts.map((p) => render(templates.pages.bundle.part, { itemUrl: link(p), itemImage: picture(p, 110), itemName: p.name, typeName: p.typeName })).join(''),
    }), item, parts);
    const by = resale ? content.replace(`class="text-name">${escapeHtml(resale.owner)}</a>`, 'class="text-name">RYZON</a>') : content;
    const bound = by.replace('id="item-container"', `id="item-container" data-delete-url="/${bundle ? 'bundles' : 'catalog'}/${item.id}/delete" data-delete-id="${item.id}"`);
    return page(req, user, { ...t, pageScripts: `${t.pageScripts}${templates.itemMenu}`, title: item.name, path: link(item).slice(www.length) }, bound);
  }

  const restriction = (item) => (item.limited ? { CssTag: item.unique ? 'limited-unique' : 'limited', TooltipText: item.unique ? 'Serialized limited release, resellable.' : 'Discontinued item, resellable.' } : null);
  const currentPrice = (item) => (item.limited && !item.onSale ? item.best : item.offSale ? null : item.price ?? 0);
  function cardPrice(item) {
    if (item.limited && !item.onSale) return { Price: item.original ?? item.price, BestPrice: item.best, NoPriceText: item.best === null ? 'No Resellers' : null, HasSecondaryInfo: Boolean(item.best !== null && (item.original ?? item.price)), Remaining: null };
    return { Price: item.price ?? 0, BestPrice: null, NoPriceText: item.offSale ? 'Offsale' : item.price ? null : 'Free', HasSecondaryInfo: Boolean(item.limited), Remaining: item.limited ? item.remaining : null };
  }

  const listed = (item) => ({
    Name: item.name, AbsoluteUrl: link(item), Thumbnail: { Final: true, Url: picture(item, 150), RetryUrl: null }, ...cardPrice(item),
    Creator: madeBy(item), AssetStatusIcon: null, AssetRestrictionIcon: restriction(item), IsFree: !item.limited && !item.price && !item.offSale,
  });

  function catalogItems(params) {
    const category = Number(params.get('category')) || 0;
    const subcategory = Number(params.get('subcategory')) || 0;
    const wanted = SUBCATEGORY[subcategory] ?? (category in CATEGORY ? CATEGORY[category] : null);
    const keyword = String(params.get('keyword') ?? '').trim().slice(0, MAX_KEYWORD);
    const current = wholeFrom(params.get('pagenumber'), 1);
    const creator = String(params.get('creatorname') ?? '').trim();
    const creatorId = Number(params.get('creatorid')) || 0;
    const group = String(params.get('creatortype') ?? '').toLowerCase() === 'group';
    const owner = creatorId || (!creator ? 0 : creator.toLowerCase() === 'roblox' ? 1 : q.named.get(creator)?.id ?? -1);
    let list = market.all({ keyword, filter: wanted, collectible: category === 2 });
    if (owner || group) list = list.filter((i) => Boolean(i.groupId) === group && makerOf(i).id === owner);
    if (Number(params.get('sorttype')) === 1) {
      const n = new Map(list.map((i) => [i, i.kind === 'asset' ? q.favorites.get(i.id).n : 0]));
      list = [...list].sort((a, b) => n.get(b) - n.get(a));
    }
    const sort = Number(params.get('sorttype'));
    if (String(params.get('includenotforsale') ?? '').toLowerCase() !== 'true') list = list.filter((i) => !i.offSale);
    if (sort === 3) list = [...list].sort((a, b) => (b.added ?? 0) - (a.added ?? 0));
    const minimum = Number(params.get('pxmin')) || 0;
    const maximum = Number(params.get('pxmax')) || 0;
    const kind = Number(params.get('currencytype')) || 0;
    if (kind === 5) list = list.filter((i) => currentPrice(i) === 0);
    if (minimum > 0 || maximum > 0) list = list.filter((i) => currentPrice(i) !== null && currentPrice(i) >= minimum && (!maximum || currentPrice(i) <= maximum));
    if (sort === 2) list = [...list].sort((a, b) => (b.sold ?? 0) - (a.sold ?? 0));
    if (sort === 4 || sort === 5) {
      const value = (i) => currentPrice(i) ?? (sort === 4 ? Infinity : -1);
      list = [...list].sort((a, b) => (sort === 4 ? value(a) - value(b) : value(b) - value(a)) || 0);
    }
    return {
      Items: list.slice((current - 1) * RESULTS, current * RESULTS).map(listed), TotalResults: list.length, ResultsPerPage: RESULTS, PageNumber: current, PageHash: '', Keyword: keyword,
      IsAlternateResult: false, IsCreatorAGroup: group, IsValidCreatorName: true, CreatorName: creator,
    };
  }

  const searchOptions = {
    RobloxUserId: 1, RobloxUserName: 'RYZON', DefaultCurrencyId: 0, FreeFilterId: 5, CustomRobuxFilterId: 3, RobuxFilterId: 1, DefaultCategoryId: 0, AllCategoriesId: 1, DefaultCreatorId: 0,
    GearCategoryId: 5, DefaultGearSubcategoryId: 5, DefaultSortTypeId: 0, DefaultSortAggregationId: 3, CategoriesWithCreatorFilters: '1,3,4,5,11', AddGearImageUrl: '',
    PriceFilters: [{ Data: '0', Description: 'Any Price', ExcludePriceSorts: false }, { Data: '3', Description: 'Robux', ExcludePriceSorts: false }, { Data: '5', Description: 'Free', ExcludePriceSorts: true }],
    Categories: MENU.map(([Data, Description, subs]) => ({ Category: { Data: String(Data), Description, SecondarySortOrder: 0 }, Subcategories: subs.length ? subs.map(([id, name]) => ({ Data: String(id), Description: name })) : null })),
    CreatorFilters: [{ Data: '0', Description: 'All Creators', IsSelected: true }, { Data: '1', Description: 'RYZON', IsSelected: false }],
    Genres: null,
    SortMenus: [{ Sorts: SORTS.map(([Data, Description, IsPriceRelated]) => ({ Data: String(Data), Description, IsPriceRelated, HasSubMenu: false })) }, { Sorts: [] }],
  };

  function relationships(user, list) {
    const names = (id) => (social.isFriend(user.id, id) ? 'Friends' : social.requests(user.id).some((f) => f.id === id) ? 'PendingOnCurrentUser' : social.sent(user.id).some((f) => f.id === id) ? 'PendingOnOtherUser' : 'NoFriendship');
    return {
      PlayerPresences: list.map((id) => {
        const p = games.presence(id);
        const joinable = id !== user.id && Boolean(p.placeId) && settings.canFollowIntoGame(user.id, id);
        return { UserId: id, IsOnline: Boolean(p.online), InGame: Boolean(p.placeId), InStudio: p.type === 3, LastLocation: p.location, AbsolutePlaceUrl: p.placeId ? `${www}/games/${p.placeId}/${slug(p.name)}` : null, AllowedToFollowInGame: joinable, FollowToGameScript: joinable ? `Roblox.GameLauncher.followPlayerIntoGame(${id})` : '' };
      }),
      PlayerRelationships: list.map((id) => ({ UserId: id, FriendshipStatus: names(id), IsFollowed: social.isFollowing(user.id, id) })),
    };
  }

  function presenceDot(id) {
    const p = games.presence(id);
    return p.type ? `<span class="avatar-status profile-avatar-status ${['', 'icon-online', 'icon-game', 'icon-studio'][p.type]}" title="${escapeHtml(p.location)}"></span>` : '';
  }

  const peopleMeta = (user, keyword) => ({
    Keyword: keyword, KeywordMinLength: 3, MaxRows: PEOPLE, CurrentUserId: user.id, InApp: false, InAndroidApp: false, IniOSApp: false, IsPhone: false, IsTablet: false, IsGuest: false, IsChatDisabledByPrivacySetting: settings.choice(user.id, 'app-chat-privacy') === 'NoOne',
    FriendshipStatusValues: ['NoFriendship', 'PendingOnOtherUser', 'PendingOnCurrentUser', 'Friends'],
    Links: { Search: '/search/users/results', RelationAndPresence: '/search/users/relationships', Presence: '/search/users/presence', Friendship: '/search/users/relationships', Avatars: '/search/users/avatar', AddFriend: '/api/friends/sendfriendrequest', AcceptFriendRequest: '/api/friends/acceptfriendrequest' },
  });

  function people(params) {
    const keyword = String(params.get('keyword') ?? '').trim().slice(0, MAX_KEYWORD);
    const start = wholeFrom(params.get('startindex'), 0);
    const rows = Math.min(100, Math.max(1, Math.floor(Number(params.get('maxrows')) || PEOPLE)));
    const like = pattern(keyword);
    const gone = JSON.stringify(staff.terminatedIds());
    const found = keyword.length >= 3;
    return {
      Keyword: keyword, StartIndex: start, MaxRows: rows, TotalResults: found ? q.peopleCount.get(like, gone).n : 0,
      UserSearchResults: found ? q.people.all(like, gone, rows, start).map((u) => ({ UserId: u.id, Name: u.username, UserProfilePageUrl: profileUrl(u.id), PreviousUserNamesCsv: '', PrimaryGroup: '', PrimaryGroupUrl: '', IsOnline: Boolean(games.presence(u.id).online), LastLocation: '' })) : [],
    };
  }

  const card = (i) => ({ AssetSeoUrl: link(i), Name: i.name, Thumbnail: { Final: true, Url: picture(i, 110), RetryUrl: null }, AssetRestrictionIcon: restriction(i) });

  function collection(userId) {
    const own = market.distinct(userId);
    const chosen = q.collected.all(userId).map((r) => own.find((i) => i.kind === 'asset' && i.id === r.id)).filter(Boolean);
    return chosen.length ? chosen : own;
  }

  async function get(req, res, url, lower, params, user) {
    const member = /^\/users\/(\d+)\/profile$/.exec(lower);
    if (member) {
      const target = q.user.get(Number(member[1]));
      return target && (!staff.terminated(target.id) || staff.rank(user.id)) ? (html(res, 200, profile(req, user, target)), true) : false;
    }
    const item = /^\/(catalog|bundles|library)\/(\d+)(?:\/.*)?$/.exec(lower);
    if (item) {
      const found = await lookup(item[1] === 'bundles' ? 'bundle' : 'asset', Number(item[2]));
      return found ? (html(res, 200, await detail(req, user, found)), true) : false;
    }
    if (lower === '/catalog' || lower === '/catalog/browse.aspx') {
      const t = templates.pages.catalog;
      html(res, 200, page(req, user, { ...t, pageScripts: `${t.pageScripts}<script src=/pages/stick.js></script>`, title: 'Catalog', path: '/catalog' }, render(t.content, { splash: 'False' })));
      return true;
    }
    if (lower === '/search/users' || lower === '/search/groups') {
      const t = templates.pages[lower === '/search/users' ? 'usersearch' : 'groupsearch'];
      html(res, 200, page(req, user, { ...t, title: lower === '/search/users' ? 'Search Players' : 'Group Search', path: lower }, render(t.content, {})));
      return true;
    }
    if (lower === '/notification-stream') {
      html(res, 200, page(req, user, { ...templates.pages.usersearch, title: 'Notifications', path: lower, pageCss: `<link rel=stylesheet href=${site.cdnOrigin('static')}/css/page___2300bb5e77d5a582807589699c6213cc_m.css/fetch>`, pageScripts: '', pageTemplates: '' }, '<div class=notification-page></div>'));
      return true;
    }
    const answers = {
      '/catalog/meta-data': () => ({ BuyRobuxUrl: `${www}/upgrades/robux`, CatalogUrl: `${www}/catalog/`, NumberOfSplashResultsToDisplay: 5, IsPhone: false }),
      '/catalog/search-options': () => searchOptions,
      '/catalog/items': () => catalogItems(params),
      '/search/users/metadata': () => peopleMeta(user, String(params.get('keyword') ?? '').slice(0, MAX_KEYWORD)),
      '/search/users/results': () => people(params),
      '/search/users/relationships': () => relationships(user, ids(url, 'userids')),
      '/search/users/presence': () => ({ PlayerPresences: relationships(user, ids(url, 'userids')).PlayerPresences }),
      '/search/users/avatar': () => ({ PlayerAvatars: ids(url, 'userids').filter((id) => q.user.get(id)).map((id) => ({ UserId: id, Thumbnail: { Final: true, Url: image('headshot', id, 150), RetryUrl: null } })) }),
      '/search/groups/list-json': () => groupPages.search(params),
      '/users/profile/playerassets-json': () => {
        const type = Number(params.get('assettypeid'));
        const id = Number(params.get('userid'));
        const list = type === 21 ? products.owned(id, 'badge') : market.distinct(id).filter((i) => i.type === type);
        return { Title: { 10: 'Models', 11: 'Clothing', 21: 'Player Badges' }[type] ?? 'Items', Assets: list.slice(0, 6).map(card), AssetTypeInventoryUrl: `${www}/users/${id}/inventory`, IsSeeAllHeaderButtonVisible: list.length > 6 };
      },
      '/users/profile/playergroups-json': () => groupPages.ofProfile(Number(params.get('userid'))),
      '/users/profile/robloxcollections-json': () => ({ CollectionsItems: collection(Number(params.get('userid'))).slice(0, 6).map(card) }),
      '/users/profile/profileheader-json': () => ({ CanMessage: Number(params.get('userid')) !== user.id }),
    };
    if (!answers[lower]) return false;
    json(res, 200, answers[lower]());
    return true;
  }

  function takeOff(userId, item) {
    const gone = item.kind === 'bundle' ? item.items ?? [] : [item.id];
    for (const id of gone) if (!market.owns(userId, { ...item, kind: 'asset', id }) && !market.inventory(userId).some((i) => i.items?.includes(id))) avatars.remove(userId, id);
  }

  async function post(req, res, url, lower, params, user) {
    const remove = /^\/(catalog|bundles)\/(\d+)\/delete$/.exec(lower);
    if (remove) {
      const item = market.find(remove[1] === 'bundles' ? 'bundle' : 'asset', Number(remove[2]));
      if (!item) return false;
      if (!csrfOk(req, res)) return true;
      market.remove(user.id, item);
      takeOff(user.id, item);
      json(res, 200, { success: true });
      return true;
    }
    if (lower === '/api/item.ashx' && params.get('rqtype') === 'purchase') {
      if (!csrfOk(req, res)) return true;
      const item = byProduct(Number(params.get('productid')));
      const failed = (title, errorMsg) => json(res, 200, { statusCode: 500, showDivID: 'TransactionFailureView', title, errorMsg });
      if (!item) failed('Error', 'This item is not available.');
      else {
        const price = Number(params.get('expectedprice'));
        const copy = item.limited ? Number(params.get('userassetid')) || 0 : 0;
        if (!copy && market.owns(user.id, item)) failed('Item Owned', 'You already own this item.');
        else {
          const answer = purchase(user, item, { price, copy, seller: Number(params.get('expectedsellerid')) || 0 });
          if (answer.shortfall) json(res, 200, { statusCode: 500, showDivID: 'InsufficientFundsView', title: 'Insufficient Funds', shortfallPrice: answer.shortfall, currentPrice: price, currentCurrency: 1, source: 'item' });
          else if ('price' in answer && answer.error) json(res, 200, { statusCode: 500, showDivID: 'PriceChangedView', title: 'Item Price Has Changed', expectedPrice: price, currentPrice: answer.price, expectedCurrency: 1, currentCurrency: 1, balanceAfterSale: market.economy.balance(user.id) - answer.price, AssetID: item.id });
          else if (answer.error) failed('Error', answer.error);
          else {
            json(res, 200, { statusCode: 200, Price: answer.price, AssetID: item.id, AssetName: item.name, AssetType: item.typeName, AssetIsWearable: item.type !== DECAL, SellerName: answer.seller ?? makerOf(item).name, TransactionVerb: 'bought', IsMultiPrivateSale: Boolean(copy) });
          }
        }
      }
      return true;
    }
    if (lower === '/asset/toggle-profile') {
      if (!csrfOk(req, res)) return true;
      const f = await form(req);
      const item = market.find('asset', Number(f.get('assetid')));
      const add = f.get('addtoprofile') === 'true';
      const ok = Boolean(item) && (!add || market.owns(user.id, item));
      if (ok && add) q.collect.run(user.id, item.id, now());
      else if (ok) q.uncollect.run(user.id, item.id);
      json(res, 200, { isValid: ok });
      return true;
    }
    if (lower === '/userblock/blockuser' || lower === '/userblock/unblockuser') {
      if (!csrfOk(req, res)) return true;
      const id = Number((await form(req)).get('blockeeid'));
      const known = Number.isSafeInteger(id) && id !== user.id && Boolean(q.user.get(id));
      const ok = known && (lower.endsWith('/unblockuser') ? social.unblock(user.id, id) || !social.isBlocked(user.id, id) : social.block(user.id, id));
      json(res, 200, { success: ok });
      return true;
    }
    return false;
  }

  return {
    get,
    post,
    lookup,
    blockedEither,
    catalogItems,
    favoritesOf: (userId) => q.favoritesOf.all(userId).map((r) => r.id),
    toggleFavorite(userId, id) {
      if (!market.find('asset', id)) return false;
      if (!q.unfavorite.run(userId, id).changes) q.favorite.run(userId, id, now());
      return true;
    },
    recommendations(assetTypeId, contextId, n) {
      const list = market.all({ filter: [assetTypeId] }).filter((i) => i.id !== contextId);
      const from = list.length ? contextId % list.length : 0;
      return { data: [...list.slice(from), ...list.slice(0, from)].slice(0, n).map((i) => ({ Item: { Name: i.name, AbsoluteUrl: link(i), Price: currentPrice(i) }, Creator: madeBy(i), Product: { PriceInRobux: currentPrice(i), NoPriceText: currentPrice(i) === null ? 'No Resellers' : currentPrice(i) ? null : 'Free', IsFree: currentPrice(i) === 0 }, Thumbnail: { Final: true, Url: picture(i, 150), RetryUrl: null }, AssetRestrictionIcon: restriction(i) })) };
    },
    names: { link, picture, profileUrl },
  };
}
