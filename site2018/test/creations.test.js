import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { createAssetReview } from '../src/assetreview.js';
import { createCreations } from '../src/creations.js';
import { openDb } from '../src/db.js';
import { createEconomy } from '../src/economy.js';
import { createMarket } from '../src/market.js';
import { decodePng, encodePng } from '../src/png.js';

const picture = (width, height) => encodePng({ width, height, channels: 4, data: Buffer.alloc(width * height * 4, 200) });
const SHIRT = picture(585, 559);

function setup() {
  const db = openDb(':memory:');
  for (const [id, name] of [[1, 'RYZON'], [2, 'Maker'], [3, 'Buyer']]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, robux, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, 1000, '2018-01-01')").run(id, name);
  const clock = { at: 5000 };
  const now = () => clock.at;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creations-'));
  const economy = createEconomy({ db, now, limiteds: [], startingRobux: 0, membership: 1, pendingMinutes: 3 });
  const market = createMarket({ db, now, wardrobe: { assets: [{ id: 500, name: 'Site Hat', type: 8 }], bundles: [] }, prices: {}, economy });
  const review = createAssetReview({ db, now, vendorDir: dir, placeholder: Buffer.alloc(1) });
  const make = () => createCreations({ db, now, dir, origin: 'http://www.test', review, taken: (id) => id === 1800000001 });
  const creations = make();
  creations.attach(market);
  const decide = (id, state) => review.decide(review.of('creation', id).id, state, 1, 'Spam');
  return { db, clock, economy, market, review, creations, make, decide, maker: { id: 2, username: 'Maker' } };
}

test('a shirt stays hidden until it is approved, then sells and pays its creator', () => {
  const { creations, market, economy, decide, maker, clock } = setup();
  const { id } = creations.create(maker, { type: 11, name: 'Cool <Shirt>', member: true }, SHIRT);
  assert.equal(id, 1800000004);
  assert.equal(market.find('asset', id), null);
  assert.equal(creations.asset(id), null);
  assert.equal(creations.asset(id - 1), null);
  assert.equal(creations.icon(id - 1), null);
  assert.equal(creations.info(id), null);
  assert.equal(creations.asset(42), undefined);

  assert.match(creations.configure(creations.find(id), { name: 'Cool', sell: true, price: '4', member: true }).error, /at least 5/);
  assert.match(creations.configure(creations.find(id), { name: 'Cool', sell: true, price: '100', member: false }).error, /Builders Club/);
  assert.equal(creations.configure(creations.find(id), { name: 'Cool', description: 'Nice', sell: true, price: '100', member: true }).id, id);
  assert.equal(market.find('asset', id), null);

  decide(id, 'Completed');
  const item = market.find('asset', id);
  assert.deepEqual([item.name, item.typeName, item.price, item.offSale, item.creatorId], ['Cool', 'Shirt', 100, false, 2]);
  assert.match(String(creations.asset(id)), new RegExp(`class="Shirt".*ShirtTemplate.*id=${id - 1}<`));
  assert.equal(decodePng(creations.asset(id - 1)).width, 585);
  assert.ok(market.owns(2, item));

  assert.equal(market.buy(3, item, 100).price, 100);
  assert.equal(economy.balance(3), 900);
  assert.equal(economy.balance(2), 1000);
  clock.at += 4 * 60000;
  economy.settle();
  assert.equal(economy.balance(2), 1070);
  assert.equal(creations.sales(id), 1);

  decide(id, 'Blocked');
  assert.equal(market.find('asset', id), null);
  assert.equal(creations.asset(id), null);
});

test('uploads are checked', () => {
  const { creations, maker } = setup();
  const attempt = (o, file = SHIRT) => creations.create(maker, { type: 11, name: 'A', member: true, ...o }, file).error;
  assert.match(attempt({}, picture(100, 100)), /585 pixels wide/);
  assert.match(attempt({}, Buffer.from('hello')), /PNG/);
  assert.match(attempt({ name: ' ' }), /needs a name/);
  assert.match(attempt({ member: false }), /Builders Club/);
  assert.match(attempt({ type: 8 }), /Choose/);
  assert.equal(attempt({ type: 2, member: false }, picture(64, 64)), undefined);
  for (let i = 0; i < 29; i++) assert.equal(attempt({ type: 13 }, picture(8, 8)), undefined);
  assert.match(attempt({ type: 13 }, picture(8, 8)), /too much/);
});

test('decals are free to copy, are not worn and stay out of the catalog', () => {
  const { creations, market, decide, maker, make } = setup();
  const { id } = creations.create(maker, { type: 13, name: 'Sign', member: false }, picture(2000, 1000));
  creations.configure(creations.find(id), { name: 'Sign', sell: true, price: '', member: false });
  decide(id, 'Completed');
  assert.equal(decodePng(creations.icon(id)).width, 1024);
  assert.equal(market.find('asset', id).price, 0);
  assert.equal(market.all({}).some((i) => i.id === id), false);
  assert.equal(market.all({ filter: [13] }).length, 1);
  market.take('asset', id);
  make().attach(market);
  assert.equal(market.find('asset', id).name, 'Sign');
});

test('palette and grey PNGs are read', () => {
  const crcless = (type, data) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    return out;
  };
  const build = (kind, bits, rows, ...extra) => {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(4, 0);
    head.writeUInt32BE(1, 4);
    head[8] = bits;
    head[9] = kind;
    return Buffer.concat([encodePng({ width: 1, height: 1, channels: 3, data: Buffer.alloc(3) }).subarray(0, 8), crcless('IHDR', head), ...extra, crcless('IDAT', deflateSync(Buffer.from([0, ...rows]))), crcless('IEND', Buffer.alloc(0))]);
  };
  const indexed = decodePng(build(3, 2, [0b00011000], crcless('PLTE', Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9])), crcless('tRNS', Buffer.from([0]))));
  assert.deepEqual([...indexed.data], [1, 2, 3, 0, 4, 5, 6, 255, 7, 8, 9, 255, 1, 2, 3, 0]);
  assert.deepEqual([...decodePng(build(0, 1, [0b10100000])).data.subarray(0, 8)], [255, 255, 255, 255, 0, 0, 0, 255]);
});
