import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createGroups } from '../src/groups.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

function setup(t) {
  const db = openDb(':memory:');
  for (const id of [1, 2, 3, 4]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user${id}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const groups = createGroups({ db, now: () => 5, dir });
  const { id } = groups.create(1, { name: 'Test Group', description: 'About', approval: false }, PNG);
  return { groups, id };
}

test('creating a group needs a free name and a PNG emblem', (t) => {
  const { groups, id } = setup(t);
  assert.equal(groups.roleOf(id, 1).rank, 255);
  assert.equal(groups.get(id).owner_id, 1);
  assert.ok(fs.existsSync(groups.emblemFile(id)));
  assert.match(groups.create(2, { name: 'test group' }, PNG).error, /taken/);
  assert.match(groups.create(2, { name: 'Other' }, Buffer.from('<svg/>')).error, /PNG/);
  assert.match(groups.create(2, { name: ' a ' }, PNG).error, /name/);
});

test('members join, wait for approval and leave', (t) => {
  const { groups, id } = setup(t);
  assert.equal(groups.join(id, 2), true);
  assert.equal(groups.join(id, 2), false);
  assert.equal(groups.configure(id, 2, { approval: true }), false);
  assert.equal(groups.configure(id, 1, { approval: true }), true);
  assert.equal(groups.join(id, 3), true);
  assert.equal(groups.roleOf(id, 3), null);
  assert.equal(groups.answer(id, 2, 3, true), false);
  assert.equal(groups.answer(id, 1, 3, true), true);
  assert.equal(groups.roleOf(id, 3).rank, 1);
  assert.equal(groups.answer(id, 1, 4, true), false);
  assert.equal(groups.leave(id, 1), true);
  assert.equal(groups.get(id).owner_id, null);
  assert.equal(groups.claim(id, 4), false);
  assert.equal(groups.claim(id, 2), true);
  assert.equal(groups.roleOf(id, 2).rank, 255);
});

test('the wall and shouts follow role permissions', (t) => {
  const { groups, id } = setup(t);
  groups.join(id, 2);
  assert.equal(groups.post(id, 4, 'hi'), false);
  assert.equal(groups.post(id, 2, '  '), false);
  assert.equal(groups.post(id, 2, 'hi'), true);
  assert.equal(groups.shout(id, 2, 'hey'), false);
  assert.equal(groups.shout(id, 1, 'hey'), true);
  const [post] = groups.wall(id, 0, 10).rows;
  assert.equal(groups.removePost(id, 2, post.id), false);
  assert.equal(groups.removePost(id, 1, post.id), true);
});

test('nobody can act on an equal or higher rank', (t) => {
  const { groups, id } = setup(t);
  for (const user of [2, 3, 4]) groups.join(id, user);
  const admin = groups.roles(id).find((r) => r.rank === 254);
  const owner = groups.roles(id).find((r) => r.rank === 255);
  assert.equal(groups.changeRole(id, 1, 2, owner.id), false);
  assert.equal(groups.changeRole(id, 1, 2, admin.id), true);
  assert.equal(groups.changeRole(id, 2, 3, admin.id), false);
  assert.equal(groups.changeRole(id, 2, 1, groups.roles(id)[0].id), false);
  assert.equal(groups.exile(id, 2, 1, true), false);
  assert.equal(groups.exile(id, 3, 4, true), false);
  groups.post(id, 4, 'bye');
  assert.equal(groups.exile(id, 2, 4, true), true);
  assert.equal(groups.wall(id, 0, 10).total, 0);
});

test('roles are edited by the owner only and keep unique ranks', (t) => {
  const { groups, id } = setup(t);
  groups.join(id, 2);
  assert.match(groups.addRole(id, 2, { name: 'Mod', rank: 50 }), /own/);
  assert.equal(groups.addRole(id, 1, { name: 'Mod', rank: 50 }), null);
  assert.match(groups.addRole(id, 1, { name: 'Mod', rank: 255 }), /1 to 254/);
  const mod = groups.roles(id).find((r) => r.name === 'Mod');
  assert.match(groups.saveRoles(id, 1, [{ id: mod.id, name: 'Mod', rank: 254 }]), /own rank/);
  assert.equal(groups.saveRoles(id, 1, [{ id: mod.id, name: 'Helper', rank: 60, permissions: ['CanDeletePosts', 'Nope'] }]), null);
  assert.deepEqual(groups.permissionNames(groups.roles(id).find((r) => r.id === mod.id)), ['CanDeletePosts']);
  assert.match(groups.removeRole(id, 1, groups.roleOf(id, 2).id), /Move/);
  assert.equal(groups.removeRole(id, 1, mod.id), null);
  assert.equal(groups.transfer(id, 1, 'user3'), false);
  assert.equal(groups.transfer(id, 1, 'user2'), true);
  assert.equal(groups.roleOf(id, 2).rank, 255);
  assert.equal(groups.roleOf(id, 1).rank, 254);
});
