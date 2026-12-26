import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createFeed, createFeedView } from '../src/feed.js';
import { createGroups } from '../src/groups.js';

const setup = () => {
  const db = openDb(':memory:');
  for (const [id, name] of [[1, 'Ann'], [2, 'Bob'], [3, 'Cat']]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, name);
  createGroups({ db, now: () => 1, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'feed-')) });
  let at = Date.UTC(2018, 0, 2, 16, 46);
  return { db, feed: createFeed({ db, now: () => at++ }) };
};
const view = createFeedView({ template: '<li>@@groupName@@|@@groupThumbnail@@|"@@postText@@"|@@posterName@@|@@postedAt@@|@@postId@@', www: 'http://www.t', headshot: (id) => `/head/${id}`, emblem: (g) => `/emblem/${g.id}`, picture: '/avatars.png' });

test('the feed holds your posts, your friends’ posts and your groups’ shouts, newest first', () => {
  const { db, feed } = setup();
  db.prepare("INSERT INTO groups (id, name, owner_id, created_at) VALUES (9, 'Club', 3, 0)").run();
  db.prepare("INSERT INTO group_roles (id, group_id, name, rank, permissions) VALUES (1, 9, 'Member', 1, 0)").run();
  db.prepare('INSERT INTO group_members (group_id, user_id, role_id, joined_at) VALUES (9, 1, 1, 0)').run();
  feed.add(1, 'mine');
  feed.add(2, 'friend <b>');
  feed.add(2, 'friend <b>');
  feed.add(3, 'stranger');
  feed.add(3, 'shout', 9);
  feed.add(1, '');
  const posts = feed.list(1, [2], [9]);
  assert.deepEqual(posts.map((p) => p.body), ['shout', 'friend <b>', 'mine']);
  const html = view(posts, []);
  assert.match(html, /<li>Club\|\/emblem\/9\|"shout"\|Cat\|Jan 2, 2018 \| 10:46 AM\|\d+/);
  assert.match(html, /"friend &lt;b&gt;"/);
  assert.match(html, /abusereport\/Feed\?id=\d+&amp;redirectUrl=http%3A%2F%2Fwww\.t%2Fhome/);
  assert.deepEqual(feed.list(1, [2], []).map((p) => p.body), ['friend <b>', 'mine']);
  feed.clear(2);
  assert.equal(feed.list(1, [2], [9]).length, 2);
});

test('an empty feed is the original welcome feed', () => {
  const html = view([], [{ name: 'Town', url: '/games/1', image: '/i' }]);
  for (const title of ['Play Games', 'Customize Your Avatar', 'Build Something', 'Make Friends']) assert.ok(html.includes(`<h2>${title}</h2>`));
  assert.match(html, /alt="Town" class=default-feed-image/);
});
