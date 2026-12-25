import { placeInfo } from './gameservices.js';

const CREATED = '2018-12-01T00:00:00Z';
const PER_PAGE = 100;

export function createProductServices({ products, shop, places, json, text, denied, param, integer, session, csrfOk, fromServer, readBody, userById }) {
  const page = (data) => ({ previousPageCursor: null, nextPageCursor: null, data });
  const stamp = (ms) => new Date(ms).toISOString();
  const bad = (res) => json(res, 400, { errors: [{ code: 0, message: 'BadRequest' }] });
  const gone = (res, message) => json(res, 404, { errors: [{ code: 1, message }] });

  const info = (o) => ({
    TargetId: o.id, ProductType: 'User Product', AssetId: o.id, ProductId: o.productId ?? 0, Name: o.name, Description: o.description ?? '', AssetTypeId: o.type,
    Creator: { Id: o.creatorId, Name: o.creatorName, CreatorType: o.creatorType ?? 'User', CreatorTargetId: o.creatorId }, IconImageAssetId: o.icon ?? 0, Created: o.created ?? CREATED, Updated: o.updated ?? CREATED,
    PriceInRobux: o.free ? o.price ?? 0 : null, PriceInTickets: null, Sales: o.sales ?? 0, IsNew: false, IsForSale: Boolean(o.free), IsPublicDomain: Boolean(o.free && !o.price), IsLimited: Boolean(o.limited && !o.unique), IsLimitedUnique: Boolean(o.limited && o.unique), Remaining: o.limited && o.free ? o.remaining : null, MinimumMembershipLevel: 0, ContentRatingTypeId: 0,
  });
  const ofProduct = (p) => info({
    ...p, creatorId: p.groupId ?? p.creatorId, creatorType: p.groupId ? 'Group' : 'User', productId: p.kind === 'pass' ? p.id : 0, icon: products.icon(p.id) ? p.id : 0, created: stamp(p.created), updated: stamp(p.updated), sales: products.stats(p.id).total, free: p.kind === 'pass' && p.active,
  });

  async function describe(id) {
    const product = products.find(id);
    if (product) return ofProduct(product);
    const place = placeInfo(places, id);
    if (place) return info({ id, name: place.name, description: place.description, type: 9, creatorId: place.groupId ?? place.creatorId, creatorName: place.creatorName, creatorType: place.groupId ? 'Group' : 'User' });
    const item = await shop.find(id);
    return item ? info({ id, productId: id, name: item.name, description: item.description, type: item.type, creatorId: item.groupId ?? item.creatorId ?? 1, creatorName: item.groupName ?? item.creatorName ?? 'RYZON', creatorType: item.groupId ? 'Group' : 'User', icon: 0, free: !item.offSale && (!item.limited || item.onSale), price: item.price, limited: item.limited, unique: item.unique, remaining: item.remaining, sales: item.sold }) : null;
  }

  function badge(b) {
    const { total, recent } = products.stats(b.id);
    const place = placeInfo(places, b.placeId);
    return {
      id: b.id, name: b.name, description: b.description, displayName: b.name, displayDescription: b.description, enabled: b.active, iconImageId: b.id, displayIconImageId: b.id, created: stamp(b.created), updated: stamp(b.updated),
      statistics: { pastDayAwardedCount: recent, awardedCount: total, winRatePercentage: 0 }, awardingUniverse: { id: b.placeId, name: place?.name ?? '', rootPlaceId: b.placeId },
    };
  }

  const owns = (userId, id) => products.owns(userId, id) || shop.owns(userId, id);

  async function purchase(req, res, url) {
    const user = session(req).user;
    if (!user) return json(res, 401, { success: false, status: 'Unauthorized' });
    if (req.headers.origin && !csrfOk(req, res)) return undefined;
    const raw = await readBody(req, 64 * 1024, true);
    let fields;
    try {
      fields = new URLSearchParams(Object.entries(JSON.parse(raw)).map(([k, v]) => [k.toLowerCase(), String(v)]));
    } catch {
      fields = new URLSearchParams([...new URLSearchParams(raw)].map(([k, v]) => [k.toLowerCase(), v]));
    }
    const id = integer(fields.get('productid') ?? param(url, 'productId'), 0);
    const price = Number(fields.get('purchaseprice') ?? param(url, 'purchasePrice') ?? 0);
    const product = products.find(id, 'pass');
    const item = product ? null : await shop.find(id);
    if (!(product ? product.active : item && !item.offSale && (!item.limited || item.onSale))) return json(res, 200, { success: false, status: 'NotForSale' });
    if (price !== ((product ?? item).price ?? 0)) return json(res, 200, { success: false, status: 'PriceMismatch' });
    if (owns(user.id, id)) return json(res, 200, { success: false, status: 'AlreadyOwned' });
    const answer = product ? shop.buyPass(user.id, product, price) : shop.buy(user.id, item, price);
    if (answer.error) return json(res, 200, { success: false, status: answer.shortfall ? 'InsufficientFunds' : answer.owned ? 'AlreadyOwned' : 'Error' });
    return json(res, 200, { success: true, status: 'Bought', receipt: '' });
  }

  async function api(req, res, url, lp) {
    if (lp === '/marketplace/purchase' || lp === '/marketplace/submitpurchase') return req.method === 'POST' ? purchase(req, res, url) : false;
    if (lp === '/assets/award-badge' && req.method === 'POST') {
      if (!fromServer(req)) return denied(res);
      const form = new URLSearchParams(await readBody(req, 64 * 1024, true));
      const value = (name) => integer(param(url, name) ?? form.get(name), 0);
      const found = products.find(value('badgeId'), 'badge');
      const winner = userById.get(value('userId'));
      if (!found?.active || !winner || found.placeId !== value('placeId')) return text(res, 200, '0');
      return text(res, 200, products.give(winner.id, found.id) ? `${winner.username} won ${found.creatorName}'s "${found.name}" award!` : '0');
    }
    if (req.method !== 'GET') return false;
    if (lp === '/marketplace/productinfo' || lp === '/marketplace/productdetails') {
      const found = await describe(integer(param(url, 'assetId') ?? param(url, 'productId'), 0));
      return found ? json(res, 200, found) : bad(res);
    }
    if (lp === '/marketplace/game-pass-product-info') {
      const found = products.find(integer(param(url, 'gamePassId'), 0), 'pass');
      return found ? json(res, 200, { ...ofProduct(found), ProductType: 'Game Pass' }) : bad(res);
    }
    if (lp === '/ownership/hasasset') return text(res, 200, String(owns(integer(param(url, 'userId'), 0), integer(param(url, 'assetId'), 0))));
    if (lp === '/universes/get-universe-places') {
      const place = placeInfo(places, integer(param(url, 'placeId') ?? param(url, 'universeId'), 0));
      if (!place) return bad(res);
      const list = [place].map((p) => ({ PlaceId: p.id, Name: p.name }));
      const current = Math.max(1, integer(param(url, 'page'), 1));
      return json(res, 200, { FinalPage: current * PER_PAGE >= list.length, RootPlace: place.id, Places: list.slice((current - 1) * PER_PAGE, current * PER_PAGE), PageSize: PER_PAGE });
    }
    return false;
  }

  function badges(req, res, lp) {
    if (req.method !== 'GET') return false;
    const one = /^\/v1\/badges\/(\d+)$/.exec(lp);
    if (one) {
      const found = products.find(Number(one[1]), 'badge');
      return found ? json(res, 200, badge(found)) : gone(res, 'Badge is invalid or does not exist.');
    }
    const game = /^\/v1\/universes\/(\d+)\/badges$/.exec(lp);
    if (game) return json(res, 200, page(products.ofPlace(Number(game[1]), 'badge').map(badge)));
    const user = /^\/v1\/users\/(\d+)\/badges$/.exec(lp);
    return user ? json(res, 200, page(products.owned(Number(user[1]), 'badge').map(badge))) : false;
  }

  async function inventory(req, res, lp) {
    const held = req.method === 'GET' && /^\/v1\/users\/(\d+)\/items\/(badge|gamepass|asset)\/(\d+)$/.exec(lp);
    if (!held) return false;
    const [userId, id] = [Number(held[1]), Number(held[3])];
    const kind = { badge: 'badge', gamepass: 'pass' }[held[2]];
    const product = kind ? products.find(id, kind) : null;
    if (kind && !product) return gone(res, `The specified ${held[2] === 'badge' ? 'badge' : 'game pass'} does not exist!`);
    const item = product ?? (await shop.find(id));
    const type = { badge: 'Badge', gamepass: 'GamePass', asset: 'Asset' }[held[2]];
    return json(res, 200, page(item && owns(userId, id) ? [{ type, id, name: item.name, instanceId: id }] : []));
  }

  function legacy(req, res, url, lp) {
    if (req.method !== 'GET') return false;
    if (lp === '/game/badge/hasbadge.ashx') return text(res, 200, products.owns(integer(param(url, 'UserID'), 0), integer(param(url, 'BadgeID'), 0)) ? 'Success' : 'Failure');
    if (lp === '/game/badge/isbadgedisabled.ashx') {
      const found = products.find(integer(param(url, 'BadgeID'), 0), 'badge');
      return text(res, 200, found?.active && found.placeId === integer(param(url, 'PlaceID'), 0) ? '0' : '1');
    }
    if (lp === '/game/gamepass/gamepasshandler.ashx') return text(res, 200, `<Value Type="boolean">${products.owns(integer(param(url, 'UserID'), 0), integer(param(url, 'PassID'), 0))}</Value>`);
    return false;
  }

  return { api, badges, inventory, legacy };
}
