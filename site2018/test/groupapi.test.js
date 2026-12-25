import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createGroupApi } from '../src/groupapi.js';
import { createGroups } from '../src/groups.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groupapi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); INSERT INTO users VALUES (1, 'Owner'), (2, 'Member'), (3, 'Admin'), (4, 'Stranger')");
  const groups = createGroups({ db, now: () => 1000, dir });
  const { id } = groups.create(1, { name: 'Club', description: 'About us', approval: false }, PNG);
  for (const user of [2, 3]) groups.join(id, user);
  groups.changeRole(id, 1, 3, groups.roles(id).find((r) => r.rank === 254).id);
  const shouts = [];
  const user = (n) => db.prepare('SELECT id, username FROM users WHERE id = ?').get(n);
  const place = { id: 9, name: 'Club Place', description: '', created: 0, updated: 0, visits: 5, up: 3, down: 1, players: 2 };
  const api = createGroupApi({
    games: { game: (n) => (n === 9 ? place : null), ofGroup: () => [place] }, funds: { payees: () => [{ id: 2, username: 'Member', percentage: 40 }], balance: () => 500, summary: () => ({ itemSaleRobux: 70 }) }, groups, membershipOf: () => 1, findUser: user, csrfOk: () => true, readBody: async (req) => req.body, image: (kind, n) => `/${kind}/${n}`, emblem: (g) => `/emblem/${g.id}`,
    setting: () => 'Friends', onShout: (by, g) => shouts.push(g.status), www: '', json: (res, status, body) => Object.assign(res, { status, body: JSON.parse(JSON.stringify(body)) }),
  });
  const call = async (as, method, address, body, sub = 'groups') => {
    const res = {};
    await api({ method, body }, res, sub, new URL(`http://x${address}`), user(as));
    return res;
  };
  return { groups, id, call, shouts };
}

test('a group and the viewer’s place in it are described the way the page reads them', async (t) => {
  const { id, call } = setup(t);
  const group = (await call(4, 'GET', `/v1/groups/${id}`)).body;
  assert.deepEqual([group.name, group.owner.username, group.memberCount, group.publicEntryAllowed, group.shout], ['Club', 'Owner', 3, true, null]);
  const stranger = (await call(4, 'GET', `/v1/groups/${id}/membership`)).body;
  assert.equal(stranger.userRole.role.rank, 0);
  assert.deepEqual([stranger.permissions.groupPostsPermissions.viewWall, stranger.permissions.groupPostsPermissions.postToWall], [true, false]);
  const admin = (await call(3, 'GET', `/v1/groups/${id}/membership`)).body;
  assert.deepEqual([admin.userRole.role.rank, admin.permissions.groupMembershipPermissions.removeMembers, admin.canConfigure], [254, true, false]);
  const roles = (await call(4, 'GET', `/v1/groups/${id}/roles`)).body.roles;
  assert.deepEqual(roles.map((r) => [r.name, r.memberCount]), [['Guest', 0], ['Member', 1], ['Admin', 1], ['Owner', 1]]);
  assert.deepEqual((await call(4, 'GET', `/v1/groups/${id}/roles/${roles[1].id}/users?limit=100`)).body.data.map((m) => m.username), ['Member']);
  assert.equal((await call(4, 'GET', '/v1/groups/99')).status, 404);
});

test('the wall pages by cursor and only the author or someone above them deletes a post', async (t) => {
  const { id, call } = setup(t);
  assert.equal((await call(4, 'POST', `/v1/groups/${id}/wall/posts`, { body: 'hi' })).status, 403);
  assert.equal((await call(2, 'POST', `/v1/groups/${id}/wall/posts`, { body: '  ' })).status, 400);
  const posts = [];
  for (const [who, text] of [[2, 'one'], [3, 'two'], [1, 'three']]) posts.push((await call(who, 'POST', `/v1/groups/${id}/wall/posts`, { body: text })).body);
  assert.equal(posts[1].poster.role.name, 'Admin');
  const first = (await call(4, 'GET', `/v2/groups/${id}/wall/posts?limit=2`)).body;
  assert.deepEqual(first.data.map((p) => p.body), ['three', 'two']);
  const rest = (await call(4, 'GET', `/v2/groups/${id}/wall/posts?limit=2&cursor=${first.nextPageCursor}`)).body;
  assert.deepEqual([rest.data.map((p) => p.body), rest.nextPageCursor], [['one'], null]);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/wall/posts/${posts[1].id}`)).status, 403);
  assert.equal((await call(3, 'DELETE', `/v1/groups/${id}/wall/posts/${posts[2].id}`)).status, 403);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/wall/posts/${posts[0].id}`)).status, 200);
  assert.equal((await call(1, 'DELETE', `/v1/groups/${id}/wall/posts/${posts[1].id}`)).status, 200);
});

test('members join, set a primary group, are exiled with their posts, and leave', async (t) => {
  const { groups, id, call } = setup(t);
  assert.equal((await call(4, 'POST', `/v1/groups/${id}/users`, {})).status, 200);
  await call(4, 'POST', `/v1/groups/${id}/wall/posts`, { body: 'spam' });
  assert.equal((await call(4, 'POST', '/v1/user/groups/primary', { groupId: id })).status, 200);
  assert.equal((await call(1, 'GET', '/v1/users/4/groups/primary/role')).body.group.id, id);
  assert.equal((await call(4, 'DELETE', '/v1/user/groups/primary')).status, 200);
  assert.equal((await call(1, 'GET', '/v1/users/4/groups/primary/role')).body, null);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/users/4`)).status, 403);
  assert.equal((await call(3, 'DELETE', `/v1/groups/${id}/users/1`)).status, 403);
  assert.equal((await call(3, 'DELETE', `/v1/groups/${id}/users/4`)).status, 200);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/wall/users/4/posts`)).status, 403);
  assert.equal((await call(3, 'DELETE', `/v1/groups/${id}/wall/users/4/posts`)).status, 200);
  assert.equal(groups.wall(id, 0, 1).total, 0);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/users/2`)).status, 200);
  assert.equal(groups.roleOf(id, 2), null);
  groups.configure(id, 1, { approval: true });
  await call(2, 'POST', `/v1/groups/${id}/users`, {});
  assert.equal((await call(2, 'GET', `/v1/groups/${id}/membership`)).body.isPendingJoin, true);
  assert.equal((await call(2, 'DELETE', `/v1/groups/${id}/join-requests/users/2`)).status, 200);
  assert.equal(groups.requested(id, 2), false);
});

test('only people with the permission shout, and pictures come back per target', async (t) => {
  const { id, call, shouts } = setup(t);
  assert.equal((await call(2, 'PATCH', `/v1/groups/${id}/status`, { message: 'no' })).status, 403);
  assert.equal((await call(3, 'PATCH', `/v1/groups/${id}/status`, { message: 'hello' })).body.poster.username, 'Admin');
  assert.equal((await call(3, 'PATCH', `/v1/groups/${id}/status`, { message: '' })).body.body, '');
  assert.deepEqual(shouts, ['hello']);
  const icons = (await call(2, 'GET', `/v1/groups/icons?groupIds=${id},99`, null, 'thumbnails')).body.data;
  assert.deepEqual(icons.map((i) => [i.state, i.imageUrl]), [['Completed', `/emblem/${id}`], ['Error', null]]);
});

test('funds and payouts are private until the group shows them, and sales always need the permission', async (t) => {
  const { groups, id, call } = setup(t);
  const money = (as, what) => call(as, 'GET', `/v1/groups/${id}/${what}`, undefined, 'economy');
  assert.equal((await money(1, 'currency')).body.robux, 500);
  assert.equal((await money(2, 'currency')).status, 403);
  assert.deepEqual((await call(2, 'GET', `/v1/groups/${id}/payouts`)).body.data, []);
  groups.configure(id, 1, { showFunds: true, showGames: false });
  assert.equal((await money(2, 'currency')).body.robux, 500);
  assert.equal((await call(2, 'GET', `/v1/groups/${id}/payouts`)).body.data[0].percentage, 40);
  assert.equal((await money(2, 'revenue/summary/day')).status, 403);
  assert.equal((await money(1, 'revenue/summary/day')).body.itemSaleRobux, 70);
  assert.equal((await money(1, 'revenue/summary/decade')).status, 404);
});

test('group games are listed with their players and votes unless the group hides them', async (t) => {
  const { groups, id, call } = setup(t);
  const list = async () => (await call(4, 'GET', `/v2/groups/${id}/games`, undefined, 'games')).body.data;
  assert.deepEqual((await list()).map((g) => [g.id, g.name, g.rootPlace.id]), [[9, 'Club Place', 9]]);
  assert.equal((await call(4, 'GET', '/v1/games?universeIds=9,10', undefined, 'games')).body.data[0].playing, 2);
  assert.deepEqual((await call(4, 'GET', '/v1/games/votes?universeIds=9', undefined, 'games')).body.data, [{ id: 9, upVotes: 3, downVotes: 1 }]);
  groups.configure(id, 1, { showGames: false });
  assert.deepEqual(await list(), []);
});

test('how many groups you can join follows your membership', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grouplimit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); INSERT INTO users VALUES (1, 'Owner'), (2, 'Joiner')");
  let level = 0;
  const groups = createGroups({ db, now: () => 1, dir, membershipOf: (user) => (user === 1 ? 3 : level) });
  const ids = Array.from({ length: 11 }, (_, i) => groups.create(1, { name: `Group ${i}`, description: '', approval: false }, PNG).id);
  const joined = () => ids.filter((g) => groups.join(g, 2)).length;
  assert.equal(joined(), 5);
  level = 1;
  assert.equal(joined(), 5);
  assert.equal(groups.of(2).length, 10);
});

test('the invite screen reads a place by its id', async (t) => {
  const { call } = setup(t);
  const found = (await call(2, 'GET', '//v1/games/multiget-place-details?placeIds=9&placeIds=10', undefined, 'games')).body;
  assert.deepEqual(found.map((p) => [p.placeId, p.name, p.universeId, p.universeRootPlaceId]), [[9, 'Club Place', 9, 9]]);
});
