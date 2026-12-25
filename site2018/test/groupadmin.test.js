import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createEconomy } from '../src/economy.js';
import { createGroupAdmin } from '../src/groupadmin.js';
import { createGroupFunds } from '../src/groupfunds.js';
import { createGroups } from '../src/groups.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);

function setup(t, { approval = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groupadmin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, robux INTEGER NOT NULL DEFAULT 0); INSERT INTO users (id, username) VALUES (1, 'Owner'), (2, 'Member'), (3, 'Admin'), (4, 'Stranger')");
  const groups = createGroups({ db, now: () => 1000, dir });
  const { id } = groups.create(1, { name: '<Club>', description: 'About & us', approval: false }, PNG);
  for (const user of [2, 3]) groups.join(id, user);
  groups.changeRole(id, 1, 3, groups.roles(id).find((r) => r.rank === 254).id);
  if (approval) groups.configure(id, 1, { approval: true });
  const user = (n) => db.prepare('SELECT id, username FROM users WHERE id = ?').get(n);
  const economy = createEconomy({ db, now: () => 1000 });
  const funds = createGroupFunds({ db, now: () => 1000, groups, economy });
  economy.attach(funds);
  const admin = createGroupAdmin({
    funds, itemUrl: (i) => `/catalog/${i.itemId}`, groups, template: { pageScripts: '' }, version: 'v', findUser: user, csrfOk: () => true, form: async (req) => new URLSearchParams(req.body), page: (req, who, options, body) => body,
    html: (res, status, body) => Object.assign(res, { status, body }), json: (res, status, body) => Object.assign(res, { status, body }),
    image: () => '/head', profileUrl: (n) => `/users/${n}/profile`, emblem: () => '/emblem', address: (g) => `/groups/${g.id}`,
  });
  const call = async (as, method, address, body = {}) => {
    const res = {};
    const url = new URL(`http://x${address}`);
    res.handled = await admin.handle({ method, body }, res, url.pathname.toLowerCase(), user(as), new URLSearchParams([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v])));
    return res;
  };
  const view = (as) => {
    const res = {};
    admin.show({}, res, user(as), admin.managed(user(as), id));
    return res.body;
  };
  return { groups, id, call, view, admin, user, db };
}

test('the owner gets every tab, a ranked member only theirs and others none', (t) => {
  const { view, admin, user, id } = setup(t);
  const tabs = (html) => [...html.matchAll(/id="(\w+)Tab"/g)].map((m) => m[1]);
  assert.deepEqual(tabs(view(1)), ['members', 'groupInfo', 'settings', 'relationship', 'roles', 'revenue', 'payouts']);
  assert.deepEqual(tabs(view(3)), ['members', 'relationship']);
  for (const who of [2, 4]) assert.equal(admin.managed(user(who), id), null);
  assert.ok(view(1).includes('&lt;Club&gt;') && !view(1).includes('<Club>'));
});

test('members are searched, and only lower ranks can be kicked or changed', async (t) => {
  const { call, id, groups } = setup(t);
  const found = await call(1, 'GET', `/groups/${id}/groupmembers-html?username=memb`);
  assert.ok(found.body.includes('title="Member"') && !found.body.includes('title="Admin"><'));
  const seen = (await call(3, 'GET', `/groups/${id}/groupmembers-html`)).body;
  assert.deepEqual([...seen.matchAll(/exile-user" data-user-id="(\d+)"/g)].map((m) => m[1]), ['2']);
  assert.equal((await call(2, 'GET', `/groups/${id}/groupmembers-html`)).handled, false);
  const top = groups.roles(id).find((r) => r.rank === 254).id;
  const rank = (as) => call(as, 'POST', `/groups/api/change-member-rank?groupId=${id}&newRoleSetId=${top}&targetUserId=2`);
  assert.equal((await rank(3)).body.success, false);
  assert.equal((await rank(1)).body.success, true);
});

test('join requests are answered one by one or all together', async (t) => {
  const { call, id, groups } = setup(t, { approval: true });
  groups.join(id, 4);
  assert.ok((await call(3, 'GET', `/groups/${id}/joinrequests-html`)).body.includes('data-rbx-join-request="4"'));
  assert.equal((await call(2, 'POST', `/group/handle-join-request?groupId=${id}`, { groupjoinrequestid: '4', accept: 'true' })).body.success, false);
  assert.equal((await call(3, 'POST', `/group/handle-join-request?groupId=${id}`, { groupjoinrequestid: '4', accept: 'false' })).body.success, true);
  assert.equal(groups.roleOf(id, 4), null);
  groups.join(id, 4);
  assert.equal((await call(3, 'POST', '/group/handle-all-join-requests', { groupid: String(id), 'groupjoinrequestids[]': '4', accept: 'true' })).body.success, true);
  assert.equal(groups.roleOf(id, 4).rank, 1);
});

test('groups become allies when both ask, and enemies only when both allow it', async (t) => {
  const { call, id, groups } = setup(t);
  const other = groups.create(4, { name: 'Rivals', description: '', approval: false }, PNG).id;
  const relate = (as, group, name, kind) => call(as, 'POST', '/group/relate', { groupid: String(group), name, kind });
  assert.equal((await relate(2, id, 'Rivals', 'ally')).body.success, false);
  assert.equal((await relate(1, id, 'Rivals', 'ally')).body.success, true);
  assert.deepEqual([groups.related(id, 'ally').length, groups.related(other, 'ask').length], [0, 1]);
  assert.equal((await relate(4, other, '<Club>', 'ally')).body.success, true);
  assert.deepEqual([groups.related(id, 'ally')[0].name, groups.related(other, 'ally')[0].name], ['Rivals', '<Club>']);
  assert.match((await relate(1, id, 'Rivals', 'enemy')).body.message, /allow enemy/);
  assert.equal((await call(1, 'POST', '/group/unrelate', { groupid: String(id), otherid: String(other) })).body.success, true);
  assert.equal(groups.related(other, 'ally').length, 0);
  for (const [as, group] of [[1, id], [4, other]]) await call(as, 'POST', '/group/update-group-settings', { groupid: String(group), approvalrequired: 'false', enemiesallowed: 'true' });
  assert.equal((await relate(1, id, 'Rivals', 'enemy')).body.success, true);
  assert.equal(groups.related(other, 'enemy').length, 1);
});

test('only people who may spend the funds can see sales, search members and pay out', async (t) => {
  const { call, id, db } = setup(t);
  db.prepare('UPDATE groups SET funds = 500 WHERE id = ?').run(id);
  const pay = (as, to, kind = 'one-time-payout/false') => call(as, 'POST', `/groups/${id}/${kind}`, { percentages: JSON.stringify(to) });
  for (const who of [2, 3, 4]) {
    assert.equal((await pay(who, { [who]: 100 })).status, 400);
    assert.equal((await call(who, 'GET', `/groups/${id}/search-members/mem`)).handled, false);
    assert.equal((await call(who, 'GET', `/currency/line-items/${id}/0`)).handled, false);
  }
  assert.deepEqual((await call(1, 'GET', `/groups/${id}/search-members/mem`)).body, [{ UserId: 2, UserName: 'Member' }]);
  assert.equal((await pay(1, { 2: 120 })).body.success, true);
  assert.equal(db.prepare('SELECT robux FROM users WHERE id = 2').get().robux, 120);
  assert.match((await pay(1, { 2: 381 })).body.message, /do not have that much/);
  assert.equal((await pay(1, { 2: 25 }, 'recurring-payout')).body.success, true);
  assert.equal((await call(1, 'GET', `/groups/${id}/one-time-payout/false`)).handled, false);
});
