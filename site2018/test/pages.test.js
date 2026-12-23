import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createGameServers } from '../src/game.js';
import { createGames, slug } from '../src/games.js';
import { short } from '../src/pages.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'games-'));
  for (const [id, name] of [[1, 'Alpha Base'], [2, 'Beta & Co']]) {
    fs.writeFileSync(path.join(dir, `${id}.rbxlx`), '<roblox/>');
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ name, creatorId: 7, creatorName: 'maker' }));
  }
  const db = openDb(':memory:');
  for (const id of [7, 8]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user${id}`);
  const clock = { t: 1000 };
  return { games: createGames({ db, now: () => clock.t, dir }), clock };
}

test('entering a game counts one visit per server and tracks players', () => {
  const { games } = setup();
  assert.equal(games.enter(8, 1, 'job'), true);
  games.enter(8, 1, 'job');
  assert.equal(games.game(1).visits, 1);
  assert.equal(games.game(1).players, 1);
  assert.deepEqual(games.playersIn('job'), [8]);
  assert.equal(games.presence(8).placeId, 1);
  games.leave(8, 2);
  assert.equal(games.game(1).players, 1);
  games.closeJob('job');
  assert.equal(games.game(1).players, 0);
  assert.equal(games.enter(99, 1, 'job'), false);
  assert.equal(games.enter(8, 55, 'job'), false);
  assert.deepEqual(games.recent(8).map((g) => g.id), [1]);
});

test('votes and favorites', () => {
  const { games } = setup();
  games.vote(8, 2, true);
  games.vote(7, 2, false);
  games.vote(8, 2, false);
  assert.deepEqual([games.game(2).up, games.game(2).down], [0, 2]);
  games.vote(8, 2, null);
  assert.equal(games.userVote(8, 2), null);
  games.toggleFavorite(8, 2);
  assert.equal(games.isFavorite(8, 2), true);
  assert.equal(games.game(2).favorites, 1);
  games.toggleFavorite(8, 2);
  assert.equal(games.isFavorite(8, 2), false);
});

test('lists sort, search and page', () => {
  const { games } = setup();
  games.enter(8, 2, 'job');
  assert.deepEqual(games.list({ sort: 1 }).games.map((g) => g.id), [2, 1]);
  assert.deepEqual(games.list({ keyword: 'alpha' }).games.map((g) => g.id), [1]);
  assert.deepEqual(games.list({ sort: 1, start: 1, count: 1 }).games.map((g) => g.id), [1]);
});

test('online status expires', () => {
  const { games, clock } = setup();
  games.touch(8);
  assert.equal(games.presence(8).online, true);
  clock.t += 6 * 60 * 1000;
  assert.equal(games.presence(8).online, false);
});

test('names and numbers are written like the 2018 site', () => {
  assert.equal(slug('Beta & Co!'), 'Beta-Co');
  assert.equal(slug('???'), 'unnamed');
  assert.equal(short(9999), '9,999');
  assert.equal(short(86629), '86K+');
  assert.equal(short(11567434), '11M+');
});

test('a dead game server is replaced and an empty one is closed', async () => {
  const alive = new Set();
  const closed = [];
  const rcc = {
    openJob: async ({ id }) => alive.add(id),
    closeJob: async (id) => { alive.delete(id); },
    jobIds: async () => [...alive],
  };
  let count = 1;
  const servers = createGameServers({ rcc, baseUrl: 'x', address: '127.0.0.1', apiKey: 'k', ports: [1, 1], players: () => count, onClosed: (id) => closed.push(id), idleMs: -1, checkMs: 0 });
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const first = servers.request(1).job;
  await settle();
  assert.equal(servers.request(1).status, 2);
  await servers.verify();
  assert.equal(servers.request(1).job.id, first.id);
  alive.clear();
  await settle();
  await servers.verify();
  assert.deepEqual(closed, [first.id]);
  const second = servers.request(1).job;
  assert.notEqual(second.id, first.id);
  await settle();
  count = 0;
  await settle();
  await servers.verify();
  assert.equal(alive.size, 0);
  assert.deepEqual(closed, [first.id, second.id]);
});
