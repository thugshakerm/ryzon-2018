import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createEconomy, fee, nextAverage, saleFee } from '../src/economy.js';
import { createMarket } from '../src/market.js';
import { createTrading } from '../src/trading.js';

const DAY = 24 * 60 * 60 * 1000;
const LIMITEDS = [
  { id: 100, name: 'Dominus', type: 8, unique: true, stock: 300, price: 50, average: 90 },
  { id: 101, name: 'Valkyrie', type: 8, unique: false, stock: 300, price: 20, average: 40 },
];

function setup(options = {}) {
  const db = openDb(':memory:');
  for (const id of [1, 2, 3, 4, 5]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, robux, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, 1000, '2018-01-01')").run(id, `user_${id}`);
  const clock = { at: 100 * DAY };
  const economy = createEconomy({ db, now: () => clock.at, limiteds: LIMITEDS, ...options });
  const sellOut = (id) => [1, 2, 3].map((u) => economy.buyNew(u, economy.item(id), economy.item(id).price).asset);
  return { db, clock, economy, sellOut, total: () => db.prepare('SELECT SUM(robux) AS n FROM users').get().n };
}

const offers = (a, aItems, aRobux, b, bItems, bRobux) => [
  { AgentID: a, OfferList: aItems.map((UserAssetID) => ({ UserAssetID })), OfferRobux: aRobux },
  { AgentID: b, OfferList: bItems.map((UserAssetID) => ({ UserAssetID })), OfferRobux: bRobux },
];

test('fees and the recent average price follow the marketplace rules', () => {
  assert.equal(saleFee(1), 1);
  assert.equal(saleFee(100), 30);
  assert.equal(fee(0), 0);
  assert.equal(fee(11), 4);
  assert.equal(nextAverage(null, 80), 80);
  assert.equal(nextAverage(100, 200), 110);
  assert.equal(nextAverage(100, 50), 95);
});

test('limiteds sell out with serials and only then can be resold', () => {
  const { economy, sellOut } = setup();
  const [first] = [economy.buyNew(1, economy.item(100), 50).asset];
  assert.equal(economy.toggleSale(1, { assetId: first, itemId: 100, sell: true, price: 80 }), false);
  assert.equal(economy.buyNew(1, economy.item(100), 50).error, 'You already own this item.');
  assert.equal(economy.buyNew(2, economy.item(100), 49).price, 50);
  economy.buyNew(2, economy.item(100), 50);
  economy.buyNew(3, economy.item(100), 50);
  assert.equal(economy.item(100).onSale, false);
  assert.ok(economy.buyNew(4, economy.item(100), 50).error);
  assert.deepEqual([1, 2, 3].map((u) => economy.owned(u, 100)[0].serial), [1, 2, 3]);
  assert.deepEqual(sellOut(101).length, 3);
  assert.equal(economy.owned(1, 101)[0].serial, null);
  assert.equal(economy.balance(1), 1000 - 50 - 20);
});

test('a resale moves the copy, holds the seller payment and takes the fee', () => {
  const { economy, sellOut, clock } = setup();
  const [mine] = sellOut(100);
  assert.equal(economy.toggleSale(2, { assetId: mine, itemId: 100, sell: true, price: 200 }), false);
  assert.equal(economy.toggleSale(1, { assetId: mine, itemId: 100, sell: true, price: 200 }), true);
  assert.equal(economy.item(100).best, 200);
  assert.ok(economy.buyCopy(1, mine, 200, 1).error);
  assert.equal(economy.buyCopy(4, mine, 150, 1).price, 200);
  assert.ok(economy.buyCopy(4, mine, 200, 3).error);
  assert.equal(economy.buyCopy(4, mine, 200, 1).seller, 'user_1');
  assert.ok(economy.buyCopy(5, mine, 200, 1).error);
  assert.equal(economy.owned(4, 100)[0].serial, 1);
  assert.equal(economy.balance(4), 800);
  assert.equal(economy.balance(1), 950);
  assert.equal(economy.summary(1, 'day').pending, 140);
  clock.at += 3 * 60000;
  economy.settle();
  economy.settle();
  assert.equal(economy.balance(1), 1090);
  assert.equal(economy.summary(1, 'day').pending, 0);
  assert.equal(economy.item(100).average, 200);
  assert.equal(economy.chart(100)[0].volume, 1);
});

test('a purchase without enough Robux changes nothing', () => {
  const { db, economy, sellOut } = setup();
  const [mine] = sellOut(100);
  economy.toggleSale(1, { assetId: mine, itemId: 100, sell: true, price: 5000 });
  assert.equal(economy.buyCopy(4, mine, 5000, 1).shortfall, 4000);
  assert.equal(economy.balance(4), 1000);
  assert.equal(economy.owned(1, 100).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM resales').get().n, 0);
});

test('a trade swaps items and Robux once, with the fee', () => {
  const { economy, sellOut, total } = setup();
  const [a] = sellOut(100);
  const [, b] = sellOut(101);
  const before = total();
  const sent = economy.sendTrade(1, 2, offers(1, [a], 20, 2, [b], 0));
  assert.ok(sent.id, sent.error);
  assert.equal(economy.inbound(2), 1);
  assert.ok(economy.acceptTrade(1, sent.id).error);
  assert.ok(economy.acceptTrade(3, sent.id).error);
  assert.equal(economy.acceptTrade(2, sent.id).error, undefined);
  assert.ok(economy.acceptTrade(2, sent.id).error);
  assert.equal(economy.asset(a).userId, 2);
  assert.equal(economy.asset(b).userId, 1);
  assert.equal(total(), before - 6);
  assert.equal(economy.trades(1, 'completed', 20, 0).total, 1);
  assert.equal(economy.inbound(2), 0);
});

test('trades refuse bad offers', () => {
  const { economy, sellOut } = setup();
  const [a, b, c] = sellOut(100);
  const send = (...x) => economy.sendTrade(1, 2, offers(...x)).error;
  assert.ok(send(1, [], 0, 2, [b], 0));
  assert.ok(send(1, [a], 0, 2, [c], 0));
  assert.ok(send(1, [a, a], 0, 2, [b], 0));
  assert.ok(send(1, [a], -5, 2, [b], 0));
  assert.ok(send(1, [a], 900, 2, [b], 0));
  assert.ok(send(1, [a], 1.5, 2, [b], 0));
  assert.ok(economy.sendTrade(1, 1, offers(1, [a], 0, 1, [a], 0)).error);
  assert.ok(economy.sendTrade(1, 2, null).error);
  economy.setMembership(2, 0);
  assert.ok(send(1, [a], 0, 2, [b], 0));
});

test('a trade whose item has moved is rejected, and old trades expire', () => {
  const { economy, sellOut, clock } = setup();
  const [a, b, c] = sellOut(100);
  const one = economy.sendTrade(1, 2, offers(1, [a], 0, 2, [b], 0)).id;
  const two = economy.sendTrade(1, 3, offers(1, [a], 0, 3, [c], 0)).id;
  assert.equal(economy.acceptTrade(3, two).error, undefined);
  assert.equal(economy.getTrade(2, one).items.find((i) => i.assetId === a).missing, true);
  assert.ok(economy.acceptTrade(2, one).error);
  assert.equal(economy.getTrade(1, one).status, 'Rejected');
  assert.equal(economy.asset(b).userId, 2);
  const three = economy.sendTrade(1, 2, offers(1, [c], 0, 2, [b], 0)).id;
  clock.at += 5 * DAY;
  assert.ok(economy.acceptTrade(2, three).error);
  assert.equal(economy.getTrade(1, three).status, 'Expired');
});

test('a counter offer closes the first trade', () => {
  const { economy, sellOut } = setup();
  const [a, b] = sellOut(100);
  const first = economy.sendTrade(1, 2, offers(1, [a], 0, 2, [b], 0)).id;
  assert.ok(economy.sendTrade(1, 2, offers(1, [a], 0, 2, [b], 0), first).error);
  assert.equal(economy.getTrade(1, first).status, 'Open');
  assert.ok(economy.sendTrade(2, 1, offers(2, [b], 0, 1, [a], 10), first).id);
  assert.equal(economy.getTrade(1, first).status, 'Countered');
  assert.equal(economy.trades(1, 'inbound', 20, 0).total, 1);
  assert.equal(economy.getTrade(3, first), null);
});

test('members get the join bonus once and the stipend daily', () => {
  const { economy, clock } = setup();
  economy.visit(4);
  economy.visit(4);
  assert.equal(economy.balance(4), 1115);
  clock.at += DAY;
  economy.visit(4);
  assert.equal(economy.balance(4), 1130);
  economy.setMembership(5, 0);
  economy.visit(5);
  assert.equal(economy.balance(5), 1000);
});

test('the trade and sale endpoints answer in the shapes the pages read', async () => {
  const { db, clock, economy, sellOut } = setup();
  const [a, b] = sellOut(100);
  const assets = Array.from({ length: 25 }, (_, i) => ({ id: 500 + i, name: `<${i}>`, type: 8 }));
  const market = createMarket({ db, now: () => clock.at, wardrobe: { assets, bundles: [] }, economy });
  const removed = [];
  const sent = [];
  let csrf = true;
  const user = (id) => ({ id, username: `user_${id}` });
  const trading = createTrading({
    market, avatars: { remove: (...x) => removed.push(x) }, messages: { notify: (...x) => sent.push(x) }, user: (id) => (id <= 5 && id > 0 ? user(id) : undefined), cdn: (sub) => `http://${sub}.cdn.test`, www: 'http://www.test', version: '1', image: () => 'face',
    names: { link: (i) => `/catalog/${i.id}`, picture: () => 'pic', profileUrl: (id) => `/users/${id}/profile` }, json: (res, status, body) => Object.assign(res, { body }), html: (res, status, body) => Object.assign(res, { body }),
    csrfOk: () => csrf, form: async (req) => new URLSearchParams(Object.entries(req.form).map(([k, v]) => [k.toLowerCase(), String(v)])), templates: { pages: { money: { pageCss: '', content: '<div id="InventoryItemTemplate"></div><div id="RobuxTemplate"' } } },
  });
  const call = async (id, method, address, form = {}) => {
    const url = new URL(address, 'http://www.test');
    const res = {};
    await trading.handle({ method, form }, res, url.pathname.toLowerCase(), user(id), new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v])));
    return res.body;
  };
  assert.equal((await call(1, 'POST', '/asset/toggle-sale', { assetId: 100, userAssetId: a, price: 75, sell: true })).isValid, true);
  const list = await call(4, 'GET', '/asset/resellers?productId=100&startIndex=0&maxRows=10');
  assert.deepEqual([list.data.Resellers[0].Price, list.data.Resellers[0].SerialNumber, list.data.TotalAvailable, list.data.AreMoreAvailable], [75, 1, 3, false]);
  trading.purchase(user(4), economy.item(100), { price: 75, copy: a, seller: 1 });
  assert.deepEqual(removed, [[1, 100]]);
  const sales = await call(4, 'GET', '/asset/100/sales-data');
  assert.equal(sales.data.HundredEightyDaySalesChart, `${100 * DAY},75`);
  const shelf = JSON.parse((await call(4, 'GET', '/Trade/InventoryHandler.ashx?userid=2&page=1&filter=0')).data);
  assert.equal(shelf.InventoryItems[0].UserAssetID, b);
  const TradeJSON = JSON.stringify({ AgentOfferList: offers(4, [a], 0, 2, [b], 0) });
  const made = await call(4, 'POST', '/Trade/TradeHandler.ashx', { cmd: 'send', PartnerID: 2, TradeJSON });
  assert.equal(made.success, true, made.msg);
  const id = JSON.parse(made.data).TradeID;
  const row = JSON.parse(JSON.parse((await call(2, 'POST', '/My/Money.aspx/GetMyItemTrades', { statustype: 'inbound', startindex: 0 })).d).Data[0]);
  assert.deepEqual([row.TradePartner, row.TradeSessionID, row.Status], ['user_4', id, 'Open']);
  const pulled = JSON.parse((await call(2, 'POST', '/Trade/TradeHandler.ashx', { cmd: 'pull', TradeID: id })).data);
  assert.equal(pulled.IsActive, true);
  assert.equal(pulled.AgentOfferList.find((o) => o.AgentID === 4).OfferList[0].Name, 'Dominus');
  assert.equal((await call(3, 'POST', '/Trade/TradeHandler.ashx', { cmd: 'pull', TradeID: id })).success, false);
  csrf = false;
  assert.equal(await call(2, 'POST', '/Trade/TradeHandler.ashx', { cmd: 'maketrade', TradeID: id }), undefined);
  csrf = true;
  assert.equal((await call(2, 'POST', '/Trade/TradeHandler.ashx', { cmd: 'maketrade', TradeID: id })).success, true);
  assert.equal(economy.asset(b).userId, 4);
  assert.equal(sent.length, 2);
  for (const { id: plain } of assets) assert.equal(market.buy(5, market.find('asset', plain), 0).price, 0);
  const history = async (form) => JSON.parse((await call(5, 'POST', '/My/Money.aspx/GetMyTransactions', form)).d);
  const first = await history({ transactiontype: 'purchase', startindex: 0 });
  assert.equal(first.Data.length, 20);
  assert.equal(JSON.parse(first.Data[0]).Item_Name, '&lt;24&gt;');
  assert.equal((await history({ transactiontype: 'purchase', startindex: 20 })).Data.length, 5);
  assert.equal((await history({ transactiontype: 'sale', startindex: 0 })).Data.length, 0);
  const summary = JSON.parse((await call(1, 'POST', '/My/Money.aspx/GetSummary', { timeperiod: 'constructor' })).d);
  assert.equal(summary.HasCurrencyOperationError, true);
  assert.match(await call(4, 'GET', '/Trade/TradeWindow.aspx?TradePartnerID=2'), /user_2's Inventory/);
  assert.match(await call(4, 'GET', '/Trade/TradeWindow.aspx?TradePartnerID=99'), /could not be found/);
});
