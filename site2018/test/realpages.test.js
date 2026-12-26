import { createSocial } from '../src/gameservices.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createMarket } from '../src/market.js';
import { createRealPages } from '../src/realpages.js';

const wardrobe = {
  assets: [{ id: 10, name: 'Red Cap', type: 8 }, { id: 11, name: 'Blue Cap', type: 8 }, { id: 12, name: 'Sword', type: 19 }],
  bundles: [{ id: 5, name: 'Knight', kind: 'BodyParts', items: [21] }],
};

function setup() {
  const db = openDb(':memory:');
  for (const id of [7, 8]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user_${id}`);
  const now = () => 1000;
  const market = createMarket({ db, now, wardrobe });
  const social = createSocial(db, now);
  const games = { presence: () => ({ online: true, placeId: 0, name: '' }) };
  const json = (res, status, body) => Object.assign(res, { status, body });
  const real = createRealPages({ db, now, templates: { pages: {} }, site: { origin: (s) => `http://${s}.test` }, games, social, market, avatars: { remove: () => true }, settings: { canMessage: () => true }, json, csrfOk: () => true, form: async (req) => new URLSearchParams(req.form), image: () => 'picture' });
  const call = async (method, address, form) => {
    const url = new URL(address, 'http://www.test');
    const res = {};
    const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
    const handled = await real[method]({ form }, res, url, url.pathname.toLowerCase(), params, { id: 7, robux: 0 });
    return handled ? res.body : handled;
  };
  return { real, market, call };
}

test('getting an item adds it once and refuses a changed price', async () => {
  const { market, call } = setup();
  const buy = (id, price = 0) => call('post', `/API/Item.ashx?rqtype=purchase&productID=${id}&expectedPrice=${price}`);
  assert.equal((await buy(10, 5)).showDivID, 'PriceChangedView');
  assert.equal((await buy(10)).AssetName, 'Red Cap');
  assert.equal((await buy(10)).showDivID, 'TransactionFailureView');
  assert.equal((await buy(999)).showDivID, 'TransactionFailureView');
  assert.equal((await buy(500000000005)).AssetName, 'Knight');
  assert.deepEqual(market.inventory(7).map((i) => i.id).sort(), [10, 5]);
  assert.equal((await call('post', '/catalog/10/delete')).success, true);
  assert.equal(market.owns(7, market.find('asset', 10)), false);
});

test('catalog filters, searches and sorts by favorites', () => {
  const { real, market } = setup();
  const names = (p) => real.catalogItems(new Map(Object.entries(p))).Items.map((i) => i.Name);
  assert.deepEqual(names({ category: '5' }), ['Sword']);
  assert.deepEqual(names({ category: '1', keyword: 'cap' }), ['Red Cap', 'Blue Cap']);
  assert.deepEqual(names({ category: '2' }), []);
  assert.equal(real.toggleFavorite(8, 11), true);
  assert.deepEqual(names({ category: '11', sorttype: '1' }), ['Blue Cap', 'Red Cap']);
  assert.equal(real.toggleFavorite(8, 12345), false);
  assert.deepEqual(real.recommendations(8, 10, 5).data.map((r) => r.Item.Name), ['Blue Cap']);
  market.economy.add({ id: 90, name: 'Dominus', type: 8, unique: true, price: 40, stock: 3 });
  assert.deepEqual(names({ category: '2' }), ['Dominus']);
  assert.deepEqual(names({ category: '1', pxmin: '10' }), ['Dominus']);
  assert.equal(names({ category: '1', sorttype: '5' })[0], 'Dominus');
  market.economy.configure(90, { onSale: false });
  assert.deepEqual(names({ category: '1', pxmin: '10' }), []);
});

test('catalog option ids are strings with a default category', async () => {
  const { call } = setup();
  const options = await call('get', '/catalog/search-options');
  const known = options.Categories.map((c) => c.Category.Data);
  assert.ok(known.every((id) => typeof id === 'string'));
  for (const id of ['DefaultCategoryId', 'AllCategoriesId', 'GearCategoryId']) assert.ok(known.includes(String(options[id])));
});

test('people search needs three letters and treats wildcards literally', async () => {
  const { call } = setup();
  assert.equal((await call('get', '/search/users/results?keyword=us')).TotalResults, 0);
  assert.equal((await call('get', '/search/users/results?keyword=user_')).TotalResults, 2);
  assert.equal((await call('get', '/search/users/results?keyword=%25%25%25')).TotalResults, 0);
  const found = await call('get', '/search/users/relationships?userIds=8&userIds=9');
  assert.equal(found.PlayerRelationships[0].FriendshipStatus, 'NoFriendship');
});

test('blocking works both ways and not on yourself', async () => {
  const { real, call } = setup();
  assert.equal((await call('post', '/userblock/blockuser', { blockeeid: '7' })).success, false);
  assert.equal((await call('post', '/userblock/blockuser', { blockeeid: '8' })).success, true);
  assert.equal(real.blockedEither(8, 7), true);
  await call('post', '/userblock/unblockuser', { blockeeid: '8' });
  assert.equal(real.blockedEither(8, 7), false);
});
