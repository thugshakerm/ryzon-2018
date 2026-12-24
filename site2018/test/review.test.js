import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createAssetReview } from '../src/assetreview.js';
import { createGames } from '../src/games.js';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); INSERT INTO users VALUES (1, 'Ann'), (2, 'Bob')");
  return db;
}

test('an uploaded picture stays hidden until staff approve that exact upload', () => {
  const vendorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const dir = path.join(vendorDir, 'cdn', 'static.rbxcdn.com', 'images', 'Thumbnails');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ['in-review', 'blocked']) fs.writeFileSync(path.join(dir, `icon-${n}.svg`), `<svg id="${n}"></svg>`);
  const review = createAssetReview({ db: database(), now: () => 5, vendorDir, placeholder: Buffer.from('png') });
  const shown = (agent = 'Mozilla') => {
    let out = null;
    const res = { writeHead: (_, h) => (out = h['Content-Type']), end: (b) => (out += ` ${b}`) };
    return review.held({ headers: { 'user-agent': agent } }, res, 'product', 9) ? out : 'real';
  };
  assert.equal(shown(), 'real');
  review.submit('product', 9, 1);
  assert.equal(shown(), 'image/svg+xml <svg id="in-review" width="150" height="150"></svg>');
  assert.equal(shown('Roblox/WinInet'), 'image/png png');
  const first = review.of('product', 9).id;
  review.submit('product', 9, 1);
  assert.equal(review.decide(first, 'Completed', 2), false);
  assert.equal(review.count('InReview'), 1);
  const second = review.of('product', 9).id;
  assert.equal(review.decide(second, 'InReview', 2), false);
  assert.ok(review.decide(second, 'Blocked', 2, 'Other'));
  assert.equal(shown(), 'image/svg+xml <svg id="blocked" width="150" height="150"></svg>');
  assert.match(review.note('product', 9), /not approved: Other/);
  assert.ok(review.decide(second, 'Completed', 2));
  assert.equal(shown(), 'real');
  assert.equal(review.list('Completed', 5, 0)[0].moderator, 'Bob');
});

test('presence changes are announced once, and an open page keeps its owner online', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-'));
  fs.writeFileSync(path.join(dir, '7.json'), JSON.stringify({ name: 'Town' }));
  fs.writeFileSync(path.join(dir, '7.rbxlx'), '<roblox/>');
  let clock = 0;
  const open = new Set();
  const heard = [];
  const games = createGames({ db: database(), now: () => clock, dir, connected: (id) => open.has(id), onPresence: (id, online) => heard.push([id, online]) });
  games.touch(1);
  games.touch(1);
  open.add(1);
  clock += 60 * 60 * 1000;
  games.sweep();
  assert.deepEqual(heard, [[1, true]]);
  games.enter(1, 7, 'job');
  assert.equal(games.presence(1).name, 'Town');
  games.closeJob('job');
  assert.deepEqual(heard.length, 3);
  open.delete(1);
  games.disconnected(1);
  clock += 10 * 60 * 1000;
  games.sweep();
  assert.deepEqual(heard.at(-1), [1, false]);
  games.touch(1);
  games.signedOut(1);
  games.disconnected(1);
  assert.equal(games.presence(1).online, false);
  assert.equal(heard.length, 6);
});

test('an open Studio shows until it stops answering, and a game comes first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  fs.writeFileSync(path.join(dir, '7.json'), JSON.stringify({ name: 'Town' }));
  fs.writeFileSync(path.join(dir, '7.rbxlx'), '<roblox/>');
  let clock = 0;
  const heard = [];
  const games = createGames({ db: database(), now: () => clock, dir, onPresence: (id, online) => heard.push([id, online]) });
  assert.deepEqual([games.presence(1).type, games.presence(1).location], [0, 'Offline']);
  games.touch(1);
  assert.deepEqual([games.presence(1).type, games.presence(1).location], [1, 'Website']);
  games.studio(1, true);
  assert.deepEqual([games.presence(1).type, games.presence(1).location], [3, 'Ryzon Studio']);
  games.enter(1, 7, 'job');
  assert.deepEqual([games.presence(1).type, games.presence(1).location], [2, 'Town']);
  games.leave(1);
  assert.equal(games.presence(1).type, 3);
  clock += 3 * 60 * 1000;
  games.sweep();
  assert.equal(games.presence(1).type, 0);
  assert.ok(games.justChanged(1));
  clock += 15 * 1000;
  assert.equal(games.justChanged(1), false);
  assert.deepEqual(heard.at(-1), [1, false]);
});
