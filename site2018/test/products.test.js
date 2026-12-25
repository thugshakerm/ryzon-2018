import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createProducts } from '../src/products.js';
import { createProductServices } from '../src/productservices.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('x')]);

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'products-'));
  const db = openDb(':memory:');
  for (const id of [7, 8]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user_${id}`);
  fs.writeFileSync(path.join(dir, '3.rbxlx'), '<roblox></roblox>');
  fs.writeFileSync(path.join(dir, '3.json'), JSON.stringify({ name: 'Obby', creatorId: 7, creatorName: 'user_7' }));
  const products = createProducts({ db, now: () => 5000, dir: path.join(dir, 'pictures'), taken: (id) => id === 1900000001 });
  const place = { id: 3, creatorId: 7 };
  return { dir, db, products, place, owner: { id: 7 } };
}

test('only the place owner creates badges and passes, and ids skip catalog items', () => {
  const { products, place, owner } = setup();
  assert.match(products.create({ id: 8 }, { kind: 'badge', place, name: 'A' }).error, /your places/);
  assert.match(products.create(owner, { kind: 'constructor', place, name: 'A' }).error, /Unknown/);
  assert.match(products.create(owner, { kind: 'badge', place, name: ' ' }).error, /needs a name/);
  const { id } = products.create(owner, { kind: 'badge', place, name: 'Winner' });
  assert.equal(id, 1900000002);
  assert.equal(products.find(id, 'pass'), null);
  assert.equal(products.find(id).typeName, 'Badge');
  assert.ok(products.give(8, id));
  assert.equal(products.give(8, id), false);
  assert.deepEqual(products.stats(id), { total: 1, recent: 1 });
  assert.match(products.setPicture(id, Buffer.from('nope')).error, /PNG/);
  products.setPicture(id, PNG);
  assert.deepEqual(products.picture(id), PNG);
  assert.ok(products.take(8, id));
  assert.equal(products.owned(8, 'badge').length, 0);
});

test('game servers award badges and read ownership, prices and places', async () => {
  const { dir, products, place, owner } = setup();
  const badge = products.create(owner, { kind: 'badge', place, name: 'Winner' }).id;
  const pass = products.create(owner, { kind: 'pass', place, name: 'VIP' }).id;
  const held = new Set();
  let user = null;
  const out = (res, status, body) => ({ status, body });
  const services = createProductServices({
    products, places: dir, json: out, text: out, denied: () => ({ status: 403 }), csrfOk: () => true, session: () => ({ user }), fromServer: (req) => Boolean(req.server), readBody: async (req) => req.form ?? '',
    shop: { find: async (id) => (id === 10 ? { id, name: 'Cap', type: 8 } : id === 11 ? { id, name: 'Old Cap', type: 8, offSale: true } : null), owns: (u, id) => held.has(`${u}:${id}`), buy: (u, item) => (held.add(`${u}:${item.id}`), { price: 0 }), buyPass: (u, item) => (item.price > 100 ? { error: 'Insufficient Funds', shortfall: 1 } : (products.give(u, item.id), { price: item.price })) },
    param: (url, name) => new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v])).get(name.toLowerCase()) ?? null,
    integer: (v, or) => (v === null || v === '' || !Number.isSafeInteger(Number(v)) ? or : Number(v)),
    userById: { get: (id) => (id === 7 || id === 8 ? { id, username: `user_${id}` } : undefined) },
  });
  const api = (method, address, more = {}) => {
    const url = new URL(address, 'http://api.test');
    return services.api({ method, headers: {}, ...more }, {}, url, url.pathname.toLowerCase());
  };
  const award = `/assets/award-badge?userId=8&badgeId=${badge}&placeId=3`;
  assert.equal((await api('POST', award)).status, 403);
  assert.equal((await api('POST', award.replace('placeId=3', 'placeId=4'), { server: true })).body, '0');
  assert.equal((await api('POST', award, { server: true })).body, 'user_8 won user_7\'s "Winner" award!');
  assert.equal((await api('POST', award, { server: true })).body, '0');
  assert.equal((await api('GET', `/ownership/hasasset?userId=8&assetId=${badge}`)).body, 'true');
  assert.equal((await api('GET', `/marketplace/game-pass-product-info?gamePassId=${pass}`)).body.IsForSale, true);
  assert.equal((await api('GET', '/marketplace/productinfo?assetId=10')).body.Name, 'Cap');
  assert.equal((await api('GET', '/marketplace/productinfo?assetId=3')).body.AssetTypeId, 9);
  assert.equal((await api('GET', '/marketplace/productinfo?assetId=99')).status, 400);
  assert.deepEqual((await api('GET', '/universes/get-universe-places?placeid=3&page=1')).body, { FinalPage: true, RootPlace: 3, Places: [{ PlaceId: 3, Name: 'Obby' }], PageSize: 100 });
  const buy = (id, price = 0) => api('POST', '/marketplace/purchase', { form: `productId=${id}&purchasePrice=${price}` });
  assert.equal((await buy(pass)).status, 401);
  user = { id: 8 };
  assert.equal((await buy(pass, 5)).body.status, 'PriceMismatch');
  assert.equal((await buy(pass)).body.success, true);
  assert.equal((await buy(pass)).body.status, 'AlreadyOwned');
  assert.equal((await buy(10)).body.success, true);
  assert.equal((await buy(11)).body.status, 'NotForSale');
  assert.equal((await buy(badge)).body.status, 'NotForSale');
  const items = (await services.inventory({ method: 'GET' }, {}, `/v1/users/8/items/gamepass/${pass}`)).body.data;
  assert.deepEqual(items, [{ type: 'GamePass', id: pass, name: 'VIP', instanceId: pass }]);
  assert.equal((await services.inventory({ method: 'GET' }, {}, `/v1/users/8/items/badge/${pass}`)).status, 404);
  assert.equal(services.badges({ method: 'GET' }, {}, `/v1/badges/${badge}`).body.statistics.awardedCount, 1);
});
