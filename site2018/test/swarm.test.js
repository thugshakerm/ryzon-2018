import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createEconomy } from '../src/economy.js';
import { createSocial } from '../src/gameservices.js';
import { createGroups } from '../src/groups.js';
import { wholeFrom } from '../src/numbers.js';
import { clip, isVisible } from '../src/text.js';

function users(count = 4) {
  const db = openDb(':memory:');
  for (let id = 1; id <= count; id++) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, robux, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, 10000, '2018-01-01')").run(id, `user_${id}`);
  return db;
}

test('paging numbers are always whole and in range', () => {
  assert.equal(wholeFrom('1e300', 0), 1e9);
  assert.equal(wholeFrom('Infinity', 0), 1e9);
  assert.equal(wholeFrom('2.5', 1, 10, 100), 2);
  assert.equal(wholeFrom('junk', 1, 10, 100), 10);
  assert.equal(wholeFrom('-4', 1), 1);
});

test('text needs something visible and never ends in half an emoji', () => {
  assert.equal(isVisible('\u200b\u200b \u3164'), false);
  assert.equal(isVisible('a\u200b'), true);
  assert.equal(clip('ab😀', 3), 'ab');
  assert.equal(clip('ab😀', 4), 'ab😀');
});

test('old website blocks move over and end what was between the players', () => {
  const db = users();
  createSocial(db, () => 1);
  db.exec("CREATE TABLE user_blocks (user_id INTEGER, blocked_id INTEGER); INSERT INTO user_blocks VALUES (1, 2)");
  const link = db.prepare('INSERT INTO friend_links (user_id, kind, other_id, created_at) VALUES (?, ?, ?, 1)');
  link.run(2, 'follow', 1);
  link.run(2, 'request', 1);
  link.run(3, 'follow', 1);
  const social = createSocial(db, () => 1);
  assert.equal(social.isBlocked(1, 2), true);
  assert.deepEqual(social.followers(1).map((u) => u.id), [3]);
  assert.deepEqual(social.requests(1), []);
  assert.equal(social.request(2, 1), false);
  assert.equal(social.follow(2, 1), false);
  createSocial(db, () => 1);
});

test('blocking announces a request it removes, and closed accounts get no requests', () => {
  const said = [];
  const social = createSocial(users(), () => 1, (...a) => said.push(a), (id) => id === 4);
  social.request(2, 1);
  social.block(1, 2);
  assert.deepEqual(said.at(-1), ['FriendshipDeclined', 1, 2]);
  assert.equal(social.request(1, 4), false);
});

test('creators pay nothing for their own item, and limiteds still on sale cannot be traded', () => {
  const db = users();
  const economy = createEconomy({ db, now: () => Date.UTC(2018, 5, 1), limiteds: [], stipends: [0, 0, 0, 0] });
  economy.setMembership(1, 1);
  economy.setMembership(2, 1);
  const before = economy.balance(1);
  const pass = { id: 77, name: 'Pass', price: 500, creatorId: 1, groupId: null };
  assert.equal(economy.buyPass(1, pass, 500, () => true).price, 0);
  assert.equal(economy.balance(1), before);
  assert.equal(economy.passSales(77), 0);
  economy.buyPass(3, pass, 500, () => true);
  assert.equal(economy.passSales(77), 1);

  for (const id of [500, 501]) economy.add({ id, type: 8, unique: true, price: 10, stock: 5, name: `Hat ${id}` });
  const mine = economy.buyNew(1, economy.item(500), 10).asset;
  const theirs = economy.buyNew(2, economy.item(500), 10).asset;
  const offers = [{ AgentID: 1, OfferList: [{ UserAssetID: mine }], OfferRobux: 0 }, { AgentID: 2, OfferList: [{ UserAssetID: theirs }], OfferRobux: 0 }];
  assert.ok(economy.sendTrade(1, 2, offers).error);
  economy.configure(500, { onSale: false });
  assert.ok(economy.sendTrade(1, 2, offers).id);

  economy.toggleSale(2, { assetId: theirs, itemId: 500, sell: true, price: 50 });
  assert.ok(economy.buyCopy(3, theirs, 50, 2, 501).error);
  assert.equal(economy.buyCopy(3, theirs, 50, 2, 500).price, 50);

  economy.award(1, 500);
  assert.equal(economy.owned(1, 500).length, 2);
  economy.discard(1, 500);
  assert.deepEqual(economy.owned(1, 500).map((a) => a.id), [mine]);
});

test('opening a group admits those waiting, and owning one needs Builders Club', () => {
  const db = users();
  const clubs = { 1: 1 };
  const groups = createGroups({ db, now: () => 1, dir: '/nonexistent', membershipOf: (id) => clubs[id] ?? 0 });
  db.prepare("INSERT INTO groups (id, name, owner_id, approval, created_at) VALUES (9, 'Club', 1, 1, 0)").run();
  const role = db.prepare('INSERT INTO group_roles (id, group_id, name, rank, permissions) VALUES (?, 9, ?, ?, 0)');
  role.run(1, 'Member', 1);
  role.run(2, 'Owner', 255);
  db.prepare('INSERT INTO group_members (group_id, user_id, role_id, joined_at) VALUES (9, 1, 2, 0)').run();
  groups.join(9, 2);
  assert.equal(groups.roleOf(9, 2), null);
  groups.configure(9, 1, { approval: false });
  assert.equal(groups.roleOf(9, 2)?.name, 'Member');
  assert.equal(groups.requested(9, 2), false);
  assert.equal(groups.transfer(9, 1, 'user_2'), false);
  groups.leave(9, 1);
  assert.equal(groups.claim(9, 2), false);
  clubs[2] = 1;
  assert.equal(groups.claim(9, 2), true);
});
