import { ASSET_TYPES, PACKAGE_BASE } from './avatar.js';
import { slug } from './games.js';
import { productUrl } from './productpages.js';
import { render } from './templates.js';

const RESULTS = 30;
const RECENT = 50;
const PACKAGE = 32;
const PLACE = 9;
const GROUPS = {
  Accessories: [8, 41, 42, 43, 44, 45, 46, 47],
  Clothing: [2, 11, 12],
  BodyParts: [PACKAGE, 17, 18, 27, 28, 29, 30, 31],
  AvatarAnimations: [48, 50, 51, 52, 53, 54, 55],
};

const PRODUCTS = { 21: 'badge', 34: 'pass' };

export function createCollections({ products, db, info, market, games, avatars, thumbnails, templates, page, json, html, www, itemFavorites, picture, profileUrl }) {
  const q = { user: db.prepare('SELECT id, username FROM users WHERE id = ?') };

  async function owned(userId) {
    const out = new Map();
    for (const item of market.inventory(userId)) {
      if (item.kind === 'asset') {
        out.set(item.copyId ? `copy:${item.copyId}` : item.id, item);
        continue;
      }
      if (item.type === 'BodyParts') out.set(PACKAGE_BASE + item.id, { id: PACKAGE_BASE + item.id, name: item.name, type: PACKAGE, bundle: item.id });
      for (const part of (await info.bundle(item.id))?.items ?? []) if (!out.has(part.id)) out.set(part.id, part);
    }
    return [...out.values()];
  }

  const row = (item) => {
    const place = item.type === PLACE;
    const limited = Boolean(item.limited);
    const price = limited && !item.onSale ? item.best : item.price ?? 0;
    const url = item.placeId ? productUrl(www, item) : place ? `${www}/games/${item.id}/${slug(item.name)}` : item.bundle ? `${www}/bundles/${item.bundle}/${slug(item.name)}` : `${www}/catalog/${item.id}/${slug(item.name)}`;
    return {
      Item: { AssetId: item.id, UniverseId: place ? item.id : null, Name: item.name, AbsoluteUrl: url, AudioUrl: null, AssetType: item.type },
      Creator: item.groupId ? { Id: item.groupId, Name: item.groupName, Type: 2, CreatorProfileLink: `${www}/groups/${item.groupId}/${slug(item.groupName)}` } : { Id: item.creatorId ?? 1, Name: item.creatorName ?? 'RYZON', Type: 1, CreatorProfileLink: profileUrl(item.creatorId ?? 1) },
      Product: place ? null : { Id: item.id, PriceInRobux: price || null, IsForSale: limited ? item.onSale || item.best !== null : !item.offSale, IsPublicDomain: false, IsResellable: limited, IsLimited: limited && !item.unique, IsLimitedUnique: limited && item.unique, SerialNumber: item.serial ?? null, IsRental: false, BcRequirement: 0, NoPriceText: item.offSale ? null : price === null ? 'No Resellers' : price ? null : 'Free', IsFree: price === 0 && !item.offSale },
      PrivateServer: null,
      Thumbnail: { Final: true, Url: item.bundle ? picture({ kind: 'bundle', id: item.bundle }, 150) : picture({ kind: 'asset', id: item.id }, 150), RetryUrl: null, IsApproved: true },
      UserItem: { UserAsset: item.copyId ? { Id: item.copyId, SerialNumber: item.serial } : null, IsItemOwned: true, ItemOwnedCount: 1, IsRentalExpired: false },
      AssetRestrictionIcon: limited ? { CssTag: item.unique ? 'limited-unique' : 'limited' } : null,
    };
  };
  const asPlace = (g) => ({ id: g.id, name: g.name, type: PLACE, creatorId: g.creatorId, creatorName: g.creatorName });

  async function inventory(params) {
    const target = q.user.get(Number(params.get('userid')) || 0);
    const type = Number(params.get('assettypeid')) || 0;
    if (!target) return { isValid: false, IsValid: false, Data: 'The user does not exist.' };
    const size = Math.min(100, Math.max(1, Math.floor(Number(params.get('itemsperpage')) || RESULTS)));
    const current = Math.max(1, Math.floor(Number(params.get('cursor')) || Number(params.get('pagenumber')) || 1));
    const tab = String(params.get('placetab') ?? '');
    const list = type === PLACE ? (['', 'Created', 'MyGames'].includes(tab) ? games.createdBy(target.id).map(asPlace) : []) : PRODUCTS[type] ? products.owned(target.id, PRODUCTS[type]) : (await owned(target.id)).filter((i) => i.type === type);
    const more = current * size < list.length;
    return {
      isValid: true, IsValid: true,
      Data: { TotalItems: list.length, Start: (current - 1) * size, End: Math.min(list.length, current * size), Page: current, nextPageCursor: more ? String(current + 1) : null, previousPageCursor: current > 1 ? String(current - 1) : null, ItemsPerPage: size, PageType: 'inventory', Items: list.slice((current - 1) * size, current * size).map(row) },
    };
  }

  async function favorites(params) {
    const target = q.user.get(Number(params.get('userid')) || 0);
    const type = Number(params.get('assettypeid')) || 0;
    if (!target) return { isValid: false, IsValid: false, Data: 'The user does not exist.' };
    const size = Math.min(100, Math.max(1, Math.floor(Number(params.get('itemsperpage')) || RESULTS)));
    const current = Math.max(1, Math.floor(Number(params.get('pagenumber')) || 1));
    const list = type === PLACE ? games.favoritesOf(target.id, 1000).map(asPlace) : itemFavorites(target.id).map((id) => market.find('asset', id)).filter((i) => i?.type === type);
    return { isValid: true, IsValid: true, Data: { TotalItems: list.length, Start: (current - 1) * size, End: Math.min(list.length, current * size), Page: current, ItemsPerPage: size, PageType: 'favorites', Items: list.slice((current - 1) * size, current * size).map(row) } };
  }

  async function recent(userId, name) {
    const kind = ['All', 'Outfits', ...Object.keys(GROUPS)].find((k) => k.toLowerCase() === name.toLowerCase());
    const outfits = () => avatars.outfits(userId).map((o) => ({ id: o.id, name: o.name, type: 'Outfit' }));
    if (kind === 'Outfits') return outfits();
    const items = (await owned(userId)).filter((i) => (kind === 'All' ? i.type in ASSET_TYPES || i.type === PACKAGE : GROUPS[kind]?.includes(i.type))).map((i) => ({ id: i.id, name: i.name, type: 'Asset', assetType: { id: i.type, name: i.type === PACKAGE ? 'Package' : ASSET_TYPES[i.type] } }));
    return items.slice(0, RECENT);
  }

  async function handle(req, res, lower, user, params) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const list = /^\/users\/(\d+)\/(inventory|favorites)$/.exec(lower);
    if (list) {
      const target = q.user.get(Number(list[1]));
      if (!target) return false;
      const t = templates.pages[list[2]];
      const own = target.id === user.id;
      const title = list[2] === 'inventory' ? 'Inventory' : 'Favorites';
      html(res, 200, page(req, user, { ...t, title, path: `/users/${target.id}/${list[2]}` }, render(t.content, { heading: own ? `My ${title}` : `${target.username}'s ${title}`, ownerId: target.id, isOwn: own ? 'true' : 'false' })));
      return true;
    }
    if (lower === '/users/inventory' || lower === '/users/favorites' || lower === '/my/stuff.aspx') {
      res.writeHead(302, { Location: `/users/${user.id}/${lower === '/users/favorites' ? 'favorites' : 'inventory'}` });
      res.end();
      return true;
    }
    if (lower === '/users/inventory/list-json' || lower === '/users/favorites/list-json') {
      json(res, 200, await (lower.includes('inventory') ? inventory : favorites)(params));
      return true;
    }
    const pack = /^\/catalog\/(\d+)(\/.*)?$/.exec(lower);
    if (pack && Number(pack[1]) > PACKAGE_BASE && market.find('bundle', Number(pack[1]) - PACKAGE_BASE)) {
      res.writeHead(302, { Location: `/bundles/${Number(pack[1]) - PACKAGE_BASE}${pack[2] ?? ''}` });
      res.end();
      return true;
    }
    if (lower === '/my/avatar' || lower === '/my/character.aspx') {
      const t = templates.pages.avatar;
      html(res, 200, page(req, user, { ...t, path: '/my/avatar' }, render(t.content, { userId: user.id, username: user.username, avatarImage: `/avatar-thumbnail/image?userId=${user.id}&width=352&height=352&format=png&v=${thumbnails.look(user.id)}` })));
      return true;
    }
    if (lower === '/outfits/download') {
      const id = Number(params.get('useroutfitid')) || 0;
      if (!avatars.ownsOutfit(user.id, id)) return false;
      const image = await thumbnails.outfit(id, 352);
      if (!image) return false;
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Content-Disposition': `attachment; filename="outfit-${id}.png"`, 'Cache-Control': 'no-store' });
      res.end(image);
      return true;
    }
    return false;
  }

  return { handle, recent };
}
