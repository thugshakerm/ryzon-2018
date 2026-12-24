import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createEconomy } from '../src/economy.js';
import { createMarket } from '../src/market.js';
import { createCopyAdmin } from '../src/admincopy.js';
import { createCopier, parseItems, references } from '../src/copier.js';
import { createRoblox } from '../src/roblox.js';

const xml = (...ids) => Buffer.from(`<roblox>${ids.map((id) => `<url>rbxassetid://${id}</url>`).join('')}</roblox>`);
const ITEMS = {
  10: { name: 'Plain Hat', type: 8, price: 50, offSale: false, limited: '' },
  11: { name: 'Old Hat', type: 8, price: null, offSale: true, limited: '' },
  12: { name: 'Dominus <b>', type: 8, price: null, offSale: false, limited: 'limitedu', original: 13337, quantity: 2600, lowest: 900000 },
  13: { name: 'Picture', type: 1, price: null, offSale: true, limited: '' },
  14: { name: 'New Hat', type: 8, price: 5, offSale: false, limited: '' },
  15: { name: 'Layered Shirt', type: 64, price: 5, offSale: false, limited: '' },
};
const FILES = { 10: xml(101, 102), 101: Buffer.from('version 2.00\n'), 11: xml(), 12: xml(103), 13: Buffer.from('png'), 14: xml(104), 104: Buffer.from('version 7.00\nx') };

function setup() {
  const db = openDb(':memory:');
  for (const [id, name] of [[1, 'Boss'], [2, 'Buyer']]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, name);
  const now = () => 5000;
  const economy = createEconomy({ db, now, limiteds: [], startingRobux: 0, membership: 1, pendingMinutes: 3, stockScale: 0.01, trading: { allowed: () => true, quality: () => 0 } });
  db.prepare('UPDATE users SET robux = 100000').run();
  const market = createMarket({ db, now, wardrobe: { assets: [{ id: 500, name: 'Site Hat', type: 8 }], bundles: [{ id: 600, name: 'Site Package', kind: 'BodyParts', items: [1, 2] }] }, prices: {}, economy });
  const logged = [];
  const shots = [];
  const roblox = {
    item: async (kind, id) => (ITEMS[id] ? { kind, id, description: 'From Roblox', creator: 'ROBLOX', lowest: null, quantity: null, favorites: 7, created: 0, ...ITEMS[id] } : null),
    search: async () => ({ items: [{ kind: 'asset', id: 10, typeName: 'Hat', usable: true, creator: 'ROBLOX', created: 0, lowest: null, ...ITEMS[10] }], next: 'more' }),
  };
  const make = () => createCopier({
    db, now, roblox, market, economy, assets: { get: async (id) => FILES[id] ?? null }, thumbnails: { item: async (item, size) => shots.push([item.id, size]) },
    info: { put() {}, bundle: async () => null }, log: (...x) => logged.push(x), used: (id) => (id === 77 ? 'My Place' : null),
  });
  return { db, economy, market, copier: make(), make, logged, shots, roblox };
}

test('IDs and links are read, and links inside files are followed', () => {
  const { items, unknown } = parseItems('10, https://www.roblox.com/catalog/12/Dominus rbxassetid://13\nhttps://www.roblox.com/bundles/192/Korblox bundle:5 10 nonsense');
  assert.deepEqual(items.map((i) => `${i.kind}:${i.id}`), ['asset:10', 'asset:12', 'asset:13', 'bundle:192', 'bundle:5']);
  assert.deepEqual(unknown, ['nonsense']);
  assert.deepEqual(references(Buffer.from('<roblox>http://www.roblox.com/asset/?id=5 rbxassetid://6 rbxassetid://5</roblox>')), [5, 6]);
  assert.deepEqual(references(Buffer.from('version 2.00 rbxassetid://6')), []);
});

test('items keep their price, off sale and limited status', async () => {
  const { copier, market, economy, logged, shots } = setup();
  assert.deepEqual(copier.enqueue([{ kind: 'asset', id: 10 }, { kind: 'asset', id: 11 }, { kind: 'asset', id: 12 }, { kind: 'asset', id: 13 }], {}, 1), { queued: 4, skipped: 0 });
  await copier.idle();
  assert.deepEqual(copier.counts(), { waiting: 0, working: 0, done: 4, failed: 0 });
  assert.equal(market.find('asset', 10).price, 50);
  assert.equal(market.find('asset', 11).offSale, true);
  assert.equal(copier.find('asset', 13).kind, 'file');
  assert.equal(market.find('asset', 13), null);
  const limited = economy.item(12);
  assert.deepEqual([limited.price, limited.stock, limited.unique], [13337, 26, true]);
  assert.deepEqual(copier.find('asset', 10).source.missing, [102]);
  assert.equal(logged.length, 4);
  assert.ok(shots.some(([id]) => id === 10));
  assert.deepEqual(copier.enqueue([{ kind: 'asset', id: 10 }], {}, 1), { queued: 0, skipped: 1 });
});

test('what 2018 cannot show, and IDs that are taken, are refused with a reason', async () => {
  const { copier } = setup();
  copier.enqueue([14, 15, 77, 999].map((id) => ({ kind: 'asset', id })), { mode: 'sale', price: 5 }, 1);
  await copier.idle();
  const notes = Object.fromEntries(copier.jobs(10, 0).map((j) => [j.itemId, j.note]));
  assert.match(notes[14], /newer format/);
  assert.match(notes[15], /didn't exist in 2018/);
  assert.match(notes[77], /My Place/);
  assert.match(notes[999], /no item/);
  assert.equal(copier.retry(), 4);
  await copier.idle();
  assert.equal(copier.counts().failed, 4);
});

test('copies survive a restart, and can be edited, made limited and removed', async () => {
  const { copier, make, market, economy } = setup();
  copier.enqueue([{ kind: 'asset', id: 10 }], { mode: 'sale', price: 70 }, 1);
  await copier.idle();
  market.add(2, market.find('asset', 10));
  const again = make();
  assert.equal(market.find('asset', 10).price, 70);
  again.edit('asset', 10, { name: 'Better Hat', description: 'x', price: null });
  assert.deepEqual([market.find('asset', 10).name, market.find('asset', 10).offSale], ['Better Hat', true]);
  assert.deepEqual(again.makeLimited(10, { unique: true, price: 500, stock: 3 }), { owners: 1 });
  assert.equal(economy.owned(2, 10).length, 1);
  assert.match(again.remove('asset', 10), /own copies/);
  again.enqueue([{ kind: 'asset', id: 11 }], {}, 1);
  await again.idle();
  assert.equal(again.remove('asset', 11), null);
  assert.equal(market.find('asset', 11), null);
});

test('the admin pages queue what was ticked or pasted and escape names', async () => {
  const { copier, make, roblox, economy, market } = setup();
  const plain = (...x) => x.flat(3).join(' ');
  const logged = [];
  const admin = createCopyAdmin({ copier, market, roblox, economy, www: 'http://www.t', log: (...x) => logged.push(x), ui: { table: (h, rows, none) => plain(rows) || none, field: plain, text: plain, select: (n) => n, small: plain, action: plain, pager: () => '', person: (_, n) => n ?? '', when: String } });
  const act = (text) => admin.post('/admin/copy/set', new URLSearchParams(text), { id: 1 });
  const state = (word) => admin.states(new Map([['items', word]]))[word].here;
  assert.match((await admin.results(new Map([['type', 'hats']]))).html, /Plain Hat/);
  assert.match(admin.show(2, new Map([['type', 'hats']]))[1], /menu-link active" data-type=hats/);
  assert.equal(act('mode=sale').success, false);
  assert.equal(act('mode=same&items=asset-10').success, false);
  assert.equal(act('mode=sale&items=asset-10&price=x').success, false);
  assert.equal(act('mode=limited&items=asset-10&price=0').success, false);
  assert.equal(state('asset-10').state, '');
  assert.equal(act('mode=sale&items=asset-10&price=75').success, true);
  assert.equal(act('mode=sale&items=asset-10&price=75').success, false);
  await copier.idle();
  assert.deepEqual([state('asset-10').mode, state('asset-10').price], ['sale', 75]);
  assert.equal(act('mode=off&items=asset-10').success, true);
  assert.equal(state('asset-10').mode, 'off');
  assert.equal(act('mode=sale&items=asset-10&price=20').success, true);
  assert.equal(act('mode=limitedu&items=asset-10&price=500').success, false);
  assert.equal(act('mode=limitedu&items=asset-10&price=500&stock=25').success, true);
  assert.deepEqual([state('asset-10').mode, state('asset-10').price, state('asset-10').stock], ['limitedu', 500, 25]);
  assert.equal(act('mode=sale&items=asset-10&price=5').success, false);
  assert.equal(act('mode=off&items=asset-10').success, true);
  assert.equal(state('asset-10').live, false);
  assert.equal(act('mode=limitedu&items=asset-10&price=600&stock=40').success, true);
  assert.deepEqual([state('asset-10').live, economy.item(10).price, economy.item(10).stock], [true, 600, 40]);
  assert.deepEqual([state('asset-500').state, state('asset-500').mode], ['site', 'sale']);
  assert.equal(act('mode=sale&items=asset-500,bundle-600&price=30').success, true);
  assert.equal(act('mode=limited&items=bundle-600&price=30&stock=9').success, false);
  assert.deepEqual([market.find('asset', 500).price, market.find('bundle', 600).price, market.find('bundle', 600).items.length], [30, 30, 2]);
  assert.match(copier.remove('asset', 500), /came with the site/);
  assert.equal(act('mode=limited&items=asset-500&price=300&stock=9').success, true);
  market.put({ kind: 'bundle', id: 600, name: 'Site Package', type: 'BodyParts', price: 0, items: [1, 2] });
  make();
  assert.equal(market.find('bundle', 600).price, 30);
  assert.equal(economy.item(500).stock, 9);
  logged.length = 0;
  assert.equal(admin.post('/admin/copy/paste', new URLSearchParams('mode=same&ids=what'), { id: 1 }).success, false);
  assert.equal(admin.post('/admin/copy/paste', new URLSearchParams('mode=same&price=abc&ids=12'), { id: 1 }).success, false);
  assert.equal(admin.post('/admin/copy/paste', new URLSearchParams('mode=same&ids=12'), { id: 1 }).success, true);
  await copier.idle();
  assert.match(admin.progress().html, /Dominus &lt;b&gt;/);
  assert.match(admin.show(2, new URLSearchParams('view=copied'))[1], /Dominus &lt;b&gt;/);
  assert.equal(admin.post('/admin/copy/asset/10/edit', new URLSearchParams('name=New&description=&price=0'), { id: 1 }).success, true);
  assert.equal(admin.post('/admin/copy/asset/10/remove', new URLSearchParams(), { id: 1 }).success, true);
  assert.equal(logged.length, 2);
  assert.equal(admin.post('/admin/copy/nothing', new URLSearchParams(), { id: 1 }), null);
});

test('Roblox answers are read, limits are waited out, and a refusal is not an error', async () => {
  let calls = 0;
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body, body: { cancel: async () => {} } });
  const data = [
    { id: 1, itemType: 'Asset', assetType: 8, name: 'A', creatorName: 'ROBLOX', price: 5, itemRestrictions: ['LimitedUnique'], lowestResalePrice: 80, itemCreatedUtc: '2010-01-01T00:00:00Z' },
    { id: 2, itemType: 'Asset', assetType: 8, name: 'B', creatorName: 'X', price: 5, itemRestrictions: [], itemCreatedUtc: '2023-01-01T00:00:00Z' },
    { id: 3, itemType: 'Bundle', bundleType: 1, name: 'C', creatorName: 'ROBLOX', priceStatus: 'Off Sale', itemRestrictions: [], itemCreatedUtc: '2016-01-01T00:00:00Z' },
  ];
  const roblox = createRoblox({ gap: 0, wait: 1, fetchImpl: async () => (calls++ ? answer(200, { data, nextPageCursor: null }) : answer(429)) });
  const { items } = await roblox.search({ old: true });
  assert.deepEqual(items.map((i) => [i.id, i.kind, i.limited, i.offSale]), [[1, 'asset', 'limitedu', false], [3, 'bundle', '', true]]);
  assert.equal(calls, 2);
  assert.equal((await createRoblox({ gap: 0, fetchImpl: async () => answer(400) }).search({})).refused, true);
  await assert.rejects(createRoblox({ gap: 0, wait: 0, fetchImpl: async () => answer(429) }).search({}), /limiting/);
  const before = calls;
  await roblox.search({ old: true });
  assert.equal(calls, before);
  await assert.rejects(roblox.search({ type: 'gear' }, AbortSignal.abort()));
  assert.equal(calls, before);
  await roblox.warm([{ old: true }]);
  assert.equal(calls, before);
  const db = openDb(':memory:');
  const saved = createRoblox({ db, gap: 0, wait: 1, calm: 1, fetchImpl: async () => answer(200, { data, nextPageCursor: null }) });
  await saved.warm([{ type: 'hats' }]);
  const offline = createRoblox({ db, gap: 0, wait: 0, fetchImpl: async () => answer(429) });
  assert.equal((await offline.search({ type: 'hats' })).items.length, 3);
});
