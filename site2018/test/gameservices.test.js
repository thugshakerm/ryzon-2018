import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createSite } from '../src/rewrite.js';
import { openDb } from '../src/db.js';
import { createChatFilter, createDataStores, createGameServices, createSocial, placeInfo } from '../src/gameservices.js';

function withUsers(...names) {
  const db = openDb(':memory:');
  for (const n of names) db.prepare("INSERT INTO users (username, password_hash, birthday, gender, created_at) VALUES (?, '', '2000-01-01', 1, '')").run(n);
  return db;
}

test('data stores keep values apart by scope and count ordered pages', () => {
  const stores = createDataStores(openDb(':memory:'));
  const key = { placeId: 1, type: 'standard', scope: 'global', store: 'Coins', target: 'a' };
  assert.equal(stores.get(key), null);
  assert.ok(stores.set(key, '"x"'));
  assert.equal(stores.get(key), '"x"');
  assert.equal(stores.get({ ...key, scope: 'other' }), null);
  assert.equal(stores.increment(key, 1), null);
  assert.equal(stores.increment({ ...key, target: 'n' }, 5), 5);
  assert.equal(stores.increment({ ...key, target: 'n' }, -7), -2);
  assert.equal(stores.remove(key), '"x"');
  assert.equal(stores.get(key), null);
  assert.equal(stores.set(key, 'x'.repeat(260001)), false);
  const top = { placeId: 1, type: 'sorted', scope: 'global', store: 'Top' };
  assert.equal(stores.set({ ...top, target: 'bad' }, '"text"'), false);
  for (const [t, v] of [['a', 9], ['b', 10], ['c', 100]]) stores.set({ ...top, target: t }, String(v));
  const page = stores.page({ ...top, asc: false, size: 2, offset: 0, min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
  assert.deepEqual(page.rows.map((r) => r.target), ['c', 'b']);
  assert.equal(page.more, true);
});

test('friend requests, follows and blocks', () => {
  const social = createSocial(withUsers('A', 'B', 'C'), () => 1);
  assert.equal(social.request(1, 1), false);
  assert.equal(social.request(1, 99), false);
  assert.equal(social.accept(2, 1), false);
  assert.ok(social.request(1, 2));
  assert.deepEqual(social.requests(2).map((u) => u.username), ['A']);
  assert.ok(social.accept(2, 1));
  assert.ok(social.isFriend(1, 2) && social.isFriend(2, 1));
  assert.equal(social.requests(2).length, 0);
  assert.ok(social.follow(3, 1));
  assert.deepEqual(social.followers(1).map((u) => u.id), [3]);
  assert.ok(social.block(1, 2));
  assert.equal(social.isFriend(2, 1), false);
  assert.equal(social.request(2, 1), false);
  assert.ok(social.request(1, 3) && social.request(3, 1));
  assert.ok(social.isFriend(3, 1));
  assert.ok(social.unfriend(1, 3));
  assert.equal(social.isFriend(3, 1), false);
});

test('the chat filter hides listed words and rereads its list', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'filter-')), 'chatfilter.txt');
  const filter = createChatFilter(file);
  assert.equal(filter('a darn thing'), 'a darn thing');
  fs.writeFileSync(file, 'darn\nc++\n');
  assert.equal(filter('a Darn thing, darned c++'), 'a #### thing, darned ###');
});

test('place details come from the json beside the place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
  fs.writeFileSync(path.join(dir, '4.rbxlx'), '');
  assert.equal(placeInfo(dir, 4).name, 'Place 4');
  fs.writeFileSync(path.join(dir, '4.json'), '{"name":"Castle","creatorId":3}');
  assert.equal(placeInfo(dir, 4).name, 'Castle');
  assert.equal(placeInfo(dir, 5), null);
});

test('only the game server key opens data stores and the filter', async () => {
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'game-'));
  fs.mkdirSync(path.join(gameDir, 'places'));
  fs.writeFileSync(path.join(gameDir, 'places', '1.rbxlx'), '');
  const site = createSite({ domain: 'd.test', cdnDomain: 'cdn.d.test', scheme: 'http', portSuffix: '' });
  const json = (res, status, body) => {
    res.writeHead(status);
    res.end(JSON.stringify(body));
  };
  const readBody = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
  };
  const start = (rccAccessKey) => {
    const services = createGameServices({ db: openDb(':memory:'), site, config: { gameDir, rccAccessKey }, now: () => 1, readBody, json, session: () => ({ user: null }), csrfOk: () => true });
    const server = http.createServer((req, res) => services.handle(req, res, new URL(`http://x${req.url}`), site.subdomainOf(req.headers.host)));
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
  };
  const post = (server, host, url, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method: 'POST', headers: { Host: host, ...headers } }, async (res) => {
        const chunks = [];
        for await (const c of res) chunks.push(c);
        resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
      });
      req.on('error', reject);
      req.end(body);
    });
  const store = '/persistence/set?placeId=1&key=S&&type=standard&scope=global&target=a&valueLength=1';
  const open = await start('secret');
  const closed = await start(null);
  try {
    assert.equal((await post(open, 'gamepersistence.d.test', store, 'value=1')).status, 403);
    assert.equal((await post(open, 'gamepersistence.d.test', store, 'value=1', { accesskey: 'wrong!' })).status, 403);
    assert.equal((await post(closed, 'gamepersistence.d.test', store, 'value=1', { accesskey: '' })).status, 403);
    const key = { accesskey: 'secret' };
    assert.deepEqual((await post(open, 'gamepersistence.d.test', store, 'value=1', key)).body, { data: '1' });
    const got = await post(open, 'gamepersistence.d.test', '/persistence/getV2?placeId=1&type=standard&scope=global', '&qkeys[0].scope=global&qkeys[0].target=a&qkeys[0].key=S', key);
    assert.deepEqual(got.body, { data: [{ Value: '1', Scope: 'global', Key: 'S', Target: 'a' }] });
    const stale = await post(open, 'gamepersistence.d.test', `${store}&expectedValueLength=1`, 'value=3&expectedValue=2', key);
    assert.deepEqual(stale.body, { data: '1' });
    assert.equal((await post(open, 'textfilter.d.test', '/moderation/v2/filtertext', 'text=hi', key)).body.data.Age13OrOver, 'hi');
    assert.equal((await post(open, 'textfilter.d.test', '/moderation/v2/filtertext', 'text=hi')).status, 403);
  } finally {
    open.close();
    closed.close();
  }
});
