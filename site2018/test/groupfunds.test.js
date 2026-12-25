import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createEconomy } from '../src/economy.js';
import { createGroupFunds } from '../src/groupfunds.js';
import { createGroups } from '../src/groups.js';
import { createProducts } from '../src/products.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groupfunds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  const clock = { at: 1e12 };
  const now = () => clock.at;
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, robux INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES (1, 'Owner', 0), (2, 'Ann', 0), (3, 'Bob', 0), (4, 'Buyer', 1000)");
  const groups = createGroups({ db, now, dir });
  const economy = createEconomy({ db, now, pendingMinutes: 3 });
  const funds = createGroupFunds({ db, now, groups, economy, pendingMinutes: 3 });
  economy.attach(funds);
  const { id } = groups.create(1, { name: 'Shirt Club', description: '', approval: false }, PNG);
  for (const user of [2, 3]) groups.join(id, user);
  const shirt = { kind: 'asset', id: 50, name: 'Shirt', price: 100, groupId: id, creatorId: 2 };
  const robux = (user) => db.prepare('SELECT robux FROM users WHERE id = ?').get(user).robux;
  const sell = () => economy.buyPlain(4, shirt, 100, () => {}, 2);
  const settle = () => {
    clock.at += 4 * 60000;
    economy.settle();
  };
  const give = (amount) => db.prepare('UPDATE groups SET funds = ? WHERE id = ?').run(amount, id);
  return { db, clock, groups, economy, funds, id, robux, sell, settle, give, now };
}

test('a sale is pending first, then goes to the group and not to whoever uploaded it', (t) => {
  const { funds, id, robux, sell, settle, economy } = setup(t);
  assert.equal(sell().price, 100);
  assert.deepEqual([robux(4), robux(2), funds.balance(id)], [900, 0, 0]);
  assert.deepEqual(funds.summary(id, 'day'), { itemSaleRobux: 0, pendingRobux: 70, groupPayoutRobux: 0 });
  assert.equal(funds.sales(id, 0, 5)[0].username, 'Buyer');
  settle();
  settle();
  assert.deepEqual([robux(2), funds.balance(id)], [0, 70]);
  assert.deepEqual(funds.summary(id, 'day'), { itemSaleRobux: 70, pendingRobux: 0, groupPayoutRobux: 0 });
  assert.equal(economy.history(4, 'purchase', 5, 0).rows[0].groupId, id);
  assert.equal(economy.history(2, 'sale', 5, 0).total, 0);
});

test('recurring payouts split each sale, and whoever has left gets nothing', (t) => {
  const { funds, groups, id, robux, sell, settle, economy } = setup(t);
  assert.equal(funds.setRecurring(id, 1, '{"2":"50","3":"25"}'), null);
  sell();
  settle();
  assert.deepEqual([robux(2), robux(3), funds.balance(id)], [35, 17, 18]);
  assert.deepEqual(funds.summary(id, 'week'), { itemSaleRobux: 70, pendingRobux: 0, groupPayoutRobux: -52 });
  assert.equal(economy.summary(2, 'day').grouppayout, 35);
  assert.equal(economy.history(2, 'grouppayout', 5, 0).rows[0].groupId, id);
  groups.leave(id, 3);
  assert.deepEqual(funds.payees(id).map((p) => p.username), ['Ann']);
  sell();
  settle();
  assert.deepEqual([robux(3), funds.balance(id)], [17, 53]);
  assert.equal(funds.setRecurring(id, 1, '{}'), null);
  assert.deepEqual(funds.payees(id), []);
});

test('leaving and coming back does not bring an old share back', (t) => {
  const { funds, groups, id } = setup(t);
  funds.setRecurring(id, 1, '{"2":"50","3":"10"}');
  groups.leave(id, 2);
  groups.join(id, 2);
  groups.exile(id, 1, 3, false);
  groups.join(id, 3);
  assert.deepEqual(funds.payees(id), []);
});

test('one-time payouts by amount and percentage never spend more than the group has', (t) => {
  const { funds, id, robux, give } = setup(t);
  give(1000);
  assert.equal(funds.payOnce(id, 1, '{"2":"300","3":"200"}', false), null);
  assert.deepEqual([robux(2), robux(3), funds.balance(id)], [300, 200, 500]);
  assert.equal(funds.payOnce(id, 1, '{"2":"10","1":"90"}', true), null);
  assert.deepEqual([robux(2), robux(1), funds.balance(id)], [350, 450, 0]);
  give(100);
  const before = [1, 2, 3].map(robux);
  const refused = [
    ['{"2":"60","3":"41"}', false, /do not have that much/],
    ['{"2":"60","3":"41"}', true, /cannot be over 100/],
    ['{"2":"-50"}', false, /Invalid input/],
    ['{"2":"1.5"}', false, /Invalid input/],
    ['{"2":"9007199254740991","3":"9007199254740991"}', false, /do not have that much/],
    ['{"2":"0"}', false, /positive amount/],
    ['{}', false, /at least one member/],
    ['{"4":"10"}', false, /members of this group/],
    ['nonsense', false, /Invalid input/],
    ['null', false, /at least one member/],
    [JSON.stringify(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i + 1, 1]))), false, /maximum members/],
  ];
  for (const [entries, share, reason] of refused) assert.match(funds.payOnce(id, 1, entries, share), reason);
  assert.match(funds.setRecurring(id, 1, '{"2":"60","3":"41"}'), /cannot be over 100/);
  assert.deepEqual([[1, 2, 3].map(robux), funds.balance(id)], [before, 100]);
});

test('spending needs the permission, which only the owner starts with', (t) => {
  const { funds, groups, id, give, robux } = setup(t);
  give(100);
  const admin = groups.roles(id).find((r) => r.rank === 254);
  groups.changeRole(id, 1, 3, admin.id);
  for (const who of [2, 3, 4]) {
    assert.match(funds.payOnce(id, who, `{"${who}":"10"}`, false), /permission/);
    assert.match(funds.setRecurring(id, who, `{"${who}":"10"}`), /permission/);
  }
  assert.ok(groups.can(id, 3, 'CanCreateItems') && !groups.can(id, 2, 'CanCreateItems'));
  groups.saveRoles(id, 1, groups.roles(id).filter((r) => r.rank < 255).map((r) => ({ id: r.id, name: r.name, description: r.description, rank: r.rank, permissions: r.rank === 254 ? ['CanViewWall', 'CanSpendGroupFunds'] : ['CanViewWall'] })));
  assert.equal(funds.payOnce(id, 3, '{"3":"10"}', false), null);
  assert.equal(robux(3), 10);
});

test('groups made before funds existed gain them, and their admins do not get to spend', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groupfunds-old-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, robux INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES (1, 'Owner', 0), (2, 'Admin', 0)");
  const old = createGroups({ db, now: () => 1, dir });
  const { id } = old.create(1, { name: 'Old Group', description: '', approval: false }, PNG);
  old.join(id, 2);
  old.changeRole(id, 1, 2, old.roles(id).find((r) => r.rank === 254).id);
  db.exec('UPDATE group_roles SET permissions = 511 WHERE rank >= 254; ALTER TABLE groups DROP COLUMN funds; ALTER TABLE groups DROP COLUMN funds_public');
  const groups = createGroups({ db, now: () => 1, dir });
  assert.deepEqual([groups.get(id).funds, groups.can(id, 1, 'CanSpendGroupFunds'), groups.can(id, 2, 'CanSpendGroupFunds'), groups.can(id, 2, 'CanChangeRank')], [0, true, false, true]);
});

test('a priced pass pays its creator, or the group whose game it is in', (t) => {
  const { db, economy, funds, groups, id, robux, settle, now } = setup(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'passes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const places = { 1: { id: 1, creatorId: 2, groupId: null, creatorName: 'Ann' }, 2: { id: 2, creatorId: 2, groupId: id, creatorName: 'Shirt Club' } };
  const mayManage = (place, user) => (place.groupId ? groups.can(place.groupId, user, 'CanManageGroupGames') : place.creatorId === user);
  const products = createProducts({ db, now, dir, ownerOf: (n) => places[n], mayManage });
  assert.ok(products.create({ id: 2 }, { kind: 'pass', place: places[2], name: 'VIP' }).error);
  const make = (user, place) => {
    const made = products.create({ id: user }, { kind: 'pass', place: places[place], name: 'VIP' }).id;
    assert.deepEqual(products.configure(made, { name: 'VIP', description: '', active: true, price: '100' }), { id: made });
    return products.find(made);
  };
  const buy = (pass, price = 100) => economy.buyPass(4, pass, price, () => products.give(4, pass.id));
  const own = make(2, 1);
  const shared = make(1, 2);
  assert.equal(shared.creatorName, 'Shirt Club');
  assert.equal(products.mayManage(shared, 2), false);
  assert.deepEqual(products.createdBy(1, 'pass'), []);
  assert.equal(buy(own, 0).price, 100);
  assert.deepEqual([buy(own).price, buy(shared).price, robux(4)], [100, 100, 800]);
  assert.equal(buy(own).owned, true);
  assert.equal(robux(4), 800);
  settle();
  assert.deepEqual([robux(2), funds.balance(id)], [70, 70]);
  for (const price of ['-1', '1.5', 'free', '1e99']) assert.match(products.configure(own.id, { name: 'VIP', active: true, price }).error, /whole number/);
});
