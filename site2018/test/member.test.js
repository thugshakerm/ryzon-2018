import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPlaces, placeKind } from '../src/creator.js';
import { openDb } from '../src/db.js';
import { createGameServers, loadPlace } from '../src/game.js';
import { createGames } from '../src/games.js';
import { createMarket } from '../src/market.js';
import { createMessages } from '../src/messages.js';

const now = () => 5000000;

function setup() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'member-')), 'places');
  const db = openDb(':memory:');
  for (const id of [7, 8]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user${id}`);
  const games = createGames({ db, now, dir });
  return { dir, db, games, places: createPlaces({ dir, games }) };
}

const BINARY = Buffer.concat([Buffer.from('<roblox!'), Buffer.from([0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);

test('place files are recognised by content', () => {
  assert.equal(placeKind(BINARY), 'rbxl');
  assert.equal(placeKind(Buffer.from('<roblox version="4"></roblox>\n')), 'rbxlx');
  assert.equal(placeKind(Buffer.from('<html></html>')), null);
  assert.equal(placeKind(Buffer.from('<roblox version="4"><Item>')), null);
  assert.equal(placeKind(Buffer.alloc(0)), null);
});

test('places are created, configured, uploaded and owned', () => {
  const { dir, games, places } = setup();
  const { id } = places.create({ id: 7, username: 'user7' }, { name: ' My\nPlace ', description: 'hello' });
  assert.equal(id, 1);
  assert.equal(games.game(id).name, 'My Place');
  assert.equal(placeKind(loadPlace(dir, id)), 'rbxlx');
  assert.equal(places.owned(8, id), null);
  assert.ok(places.owned(7, id));
  assert.ok(places.configure(id, { name: '' }).error);
  places.configure(id, { name: 'Next', description: '', avatarType: 'MorphToR6' });
  assert.equal(games.game(id).avatarType, 'MorphToR6');
  assert.equal(games.game(id).creatorId, 7);
  assert.ok(places.upload(id, Buffer.from('nope')).error);
  places.upload(id, BINARY);
  assert.deepEqual(loadPlace(dir, id), BINARY);
  assert.equal(fs.existsSync(path.join(dir, `${id}.rbxlx`)), false);
  assert.ok(places.picture(id, Buffer.from('GIF89a')).error);
  assert.equal(places.create({ id: 8, username: 'user8' }, { name: 'Other' }).id, 2);
});

test('shutting down closes the job and frees the place', async () => {
  const closed = [];
  const servers = createGameServers({ rcc: { openJob: async () => '', closeJob: async (id) => closed.push(id) }, baseUrl: 'x', address: '127.0.0.1', apiKey: 'k', ports: [5000, 5000] });
  const first = servers.request(1).job;
  assert.equal(await servers.shutdown(1), true);
  assert.deepEqual(closed, [first.id]);
  assert.notEqual(servers.request(1).job.id, first.id);
  assert.equal(await servers.shutdown(9), false);
});

test('catalog search, categories and inventory', () => {
  const { db } = setup();
  const market = createMarket({ db, now, wardrobe: { assets: [{ id: 1, name: 'Red Cap', type: 8 }, { id: 2, name: 'Sword', type: 19 }], bundles: [{ id: 1, name: 'Knight', kind: 'BodyParts', items: [1] }] } });
  assert.equal(market.all({}).length, 3);
  assert.deepEqual(market.all({ filter: [19] }).map((i) => i.name), ['Sword']);
  assert.deepEqual(market.all({ keyword: 'KNI' }).map((i) => i.kind), ['bundle']);
  const bundle = market.find('bundle', 1);
  market.add(7, bundle);
  market.add(7, bundle);
  assert.equal(market.owns(7, bundle), true);
  assert.equal(market.owns(7, market.find('asset', 1)), false);
  assert.equal(market.inventory(7).length, 1);
  market.remove(7, bundle);
  assert.equal(market.inventory(7).length, 0);
});

test('messages are private, counted and archived', () => {
  const { db } = setup();
  const messages = createMessages({ db, now });
  assert.ok(messages.send(7, { to: 99, subject: 'a', body: 'b' }));
  assert.ok(messages.send(7, { to: 7, subject: 'a', body: 'b' }));
  assert.ok(messages.send(7, { to: 8, subject: ' ', body: 'b' }));
  assert.ok(messages.send(7, { to: 8, subject: 'a', body: 'b', allowed: () => false }));
  assert.equal(messages.send(7, { to: 8, subject: 'Hi', body: 'there' }), null);
  assert.equal(messages.unread(8), 1);
  const { id } = messages.list(8, 'inbox', 0).rows[0];
  assert.equal(messages.mark(7, [id], true), 0);
  assert.equal(messages.unread(8), 1);
  assert.equal(messages.get(99, id), null);
  assert.equal(messages.get(8, id).body, 'there');
  assert.equal(messages.mark(8, [id], true), 1);
  assert.equal(messages.unread(8), 0);
  assert.equal(messages.archive(7, [id], true), 0);
  assert.equal(messages.archive(8, [id], true), 1);
  assert.equal(messages.list(8, 'inbox', 0).total, 0);
  assert.equal(messages.list(8, 'archive', 0).total, 1);
  assert.equal(messages.list(7, 'sent', 0).rows.length, 1);
  for (let i = 0; i < 29; i++) assert.equal(messages.send(7, { to: 8, subject: 's', body: 'b' }), null);
  assert.ok(messages.send(7, { to: 8, subject: 's', body: 'b' }));
});

test('catalog pictures are looked up together and retried', async () => {
  const { createThumbnails } = await import('../src/thumbnails.js');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(8)]);
  const asked = [];
  const fetchImpl = async (address) => {
    const url = new URL(address);
    if (url.hostname !== 'thumbnails.roblox.com') return new Response(png);
    asked.push(url.searchParams.get('assetIds'));
    if (asked.length === 1) return new Response('', { status: 429 });
    return Response.json({ data: [{ targetId: 11, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/a' }, { targetId: 12, state: 'Blocked' }, { targetId: 13, state: 'Completed', imageUrl: 'https://example.com/a' }] });
  };
  const thumbs = createThumbnails({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'th-')), rcc: null, avatars: {}, domain: 'x', apiOrigin: 'http://api.x', wwwOrigin: 'http://www.x', placesDir: '/none', fetchImpl, batchDelay: 10 });
  const [a, b, c] = await Promise.all([11, 12, 13].map((id) => thumbs.asset(id, 110)));
  assert.deepEqual(a, png);
  assert.equal(b, null);
  assert.equal(c, null);
  assert.deepEqual(asked, ['11,12,13', '11,12,13']);
});
