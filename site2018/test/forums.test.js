import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createForums, FORUM_GROUPS } from '../src/forums.js';

function setup() {
  const db = openDb(':memory:');
  for (const [id, name] of [[1, 'RYZON'], [2, 'Asker'], [3, 'Helper']]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, robux, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, 0, '2018-01-01T00:00:00Z')").run(id, name);
  const clock = { at: 10_000_000 };
  const forums = createForums({ db, now: () => clock.at, filter: (text) => text.replaceAll('badword', '#######') });
  const wait = (ms = 20000) => { clock.at += ms; };
  return { db, clock, wait, forums, asker: { id: 2, username: 'Asker' }, helper: { id: 3, username: 'Helper' } };
}

test('every forum has its own number and belongs to a group', () => {
  const ids = FORUM_GROUPS.flatMap((g) => g.forums.map((f) => f.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 15);
});

test('threads and replies update counts, last post and unread state', () => {
  const { forums, wait, asker, helper } = setup();
  const { id } = forums.start(asker, 18, { subject: '  Hello\n badword ', body: 'First\r\nline badword' });
  const { thread, post } = forums.locate(id);
  assert.equal(thread.subject, 'Hello #######');
  assert.equal(post.body, 'First\nline #######');
  assert.equal(forums.threads(3, 18, 1).rows[0].seen, 0);
  assert.equal(forums.threads(2, 18, 1).rows[0].seen, 1);
  forums.viewed(3, thread, id);
  assert.equal(forums.threads(3, 18, 1).rows[0].seen, 1);
  wait();
  const reply = forums.reply(helper, id, { body: 'Hi' }).id;
  const row = forums.threads(2, 18, 1).rows[0];
  assert.deepEqual([row.replies, row.views, row.last_post_id, row.lastUser, row.seen], [1, 1, reply, 'Helper', 0]);
  assert.deepEqual([forums.summary(18).threads, forums.summary(18).posts, forums.summary(18).last.postId], [1, 2, reply]);
  forums.markAll(2, 18);
  assert.equal(forums.threads(2, 18, 1).rows[0].seen, 1);
  assert.equal(forums.locate(reply).thread.id, id);
});

test('bad posts, unknown forums, floods and locked threads are refused', () => {
  const { forums, wait, asker, helper } = setup();
  assert.match(forums.start(asker, 999, { subject: 'a', body: 'b' }).error, /does not exist/);
  assert.match(forums.start(asker, 18, { subject: ' ', body: 'b' }).error, /subject/);
  assert.match(forums.start(asker, 18, { subject: 'x'.repeat(61), body: 'b' }).error, /60/);
  assert.match(forums.start(asker, 18, { subject: 'a', body: ' \n ' }).error, /message/);
  const { id } = forums.start(asker, 18, { subject: 'a', body: 'b', pinned: true });
  assert.equal(forums.locate(id).thread.pinned, 0);
  assert.match(forums.reply(asker, id, { body: 'again' }).error, /too quickly/);
  forums.flag(forums.locate(id).thread, { locked: true });
  assert.match(forums.reply(helper, id, { body: 'no' }).error, /locked/);
  assert.ok(forums.reply({ id: 1 }, id, { body: 'staff', staff: true }).id);
  forums.flag(forums.locate(id).thread, { locked: false });
  for (let i = 0; i < 60; i++) {
    assert.ok(forums.reply(helper, id, { body: `n${i}` }).id);
    wait();
  }
  assert.match(forums.reply(helper, id, { body: 'more' }).error, /too many/);
  assert.equal(forums.reply(asker, 12345, { body: 'x' }).error, 'The post you requested does not exist.');
});

test('pinned threads come first, pages hold 25 and old threads can be hidden', () => {
  const { forums, wait, asker } = setup();
  const first = forums.start(asker, 13, { subject: 'old', body: 'x', staff: true, pinned: true }).id;
  wait(3 * 86400000);
  for (let i = 0; i < 26; i++) forums.start(asker, 13, { subject: `t${i}`, body: 'x', staff: true });
  const page = forums.threads(2, 13, 1);
  assert.deepEqual([page.pages, page.rows.length, page.rows[0].id, page.rows[1].subject], [2, 25, first, 't25']);
  assert.equal(forums.threads(2, 13, 99).page, 2);
  forums.flag(forums.locate(first).thread, { pinned: false });
  assert.equal(forums.threads(2, 13, 2, 1).rows.length, 1);
  for (let i = 0; i < 30; i++) forums.reply(asker, first, { body: `r${i}`, staff: true });
  const { thread } = forums.locate(first);
  const last = forums.posts(thread, 2);
  assert.deepEqual([last.pages, last.rows.length, last.rows.at(-1).body], [2, 6, 'r29']);
  assert.equal(forums.pageOf(forums.locate(last.rows[0].id).post), 2);
});

test('deleting a reply or a thread leaves nothing dangling', () => {
  const { db, forums, wait, asker, helper } = setup();
  const { id } = forums.start(asker, 33, { subject: 'a', body: 'b' });
  wait();
  const { id: reply } = forums.reply(helper, id, { body: 'c' });
  forums.track(3, id, true);
  assert.equal(forums.tracked(3).length, 1);
  assert.equal(forums.remove(forums.locate(reply)), id);
  assert.deepEqual([forums.locate(id).thread.replies, forums.locate(id).thread.last_post_id], [0, id]);
  assert.equal(forums.remove(forums.locate(id)), null);
  assert.equal(forums.locate(id), null);
  for (const t of ['forum_posts', 'forum_threads', 'forum_reads', 'forum_tracks']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
});

test('search treats wildcards as text and matches words, phrases and authors', () => {
  const { forums, asker, helper } = setup();
  forums.start(asker, 40, { subject: 'Trading 100% legit', body: 'red blue', staff: true });
  forums.start(helper, 33, { subject: 'Scripts', body: 'blue green', staff: true });
  const find = (text, more = {}) => forums.search({ text, by: 'post', match: 'all', forumId: 0, page: 1, size: 10, ...more }).total;
  assert.deepEqual([find('blue'), find('blue red'), find('red green', { match: 'any' }), find('red green'), find('blue green', { match: 'phrase' }), find('100%'), find('%'), find('_'), find('blue', { forumId: 33 }), find('helper', { by: 'user' }), find(' ')], [2, 1, 2, 0, 1, 1, 1, 0, 1, 1, 0]);
});
