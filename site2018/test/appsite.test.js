import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createSocial } from '../src/gameservices.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ready = fs.existsSync(path.join(root, 'vendor', 'templates', 'shell.html'));
const skip = !ready && 'run npm run fetch and npm run build first';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

async function site(t, extra = {}, built = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appsite-'));
  const client = path.join(dir, 'client');
  for (const folder of ['web', 'out/content']) fs.mkdirSync(path.join(client, folder), { recursive: true });
  fs.mkdirSync(path.join(dir, 'places'));
  fs.writeFileSync(path.join(dir, 'places', '7.rbxlx'), '<roblox></roblox>');
  fs.writeFileSync(path.join(client, 'web', 'play.html'), '<!DOCTYPE html>client');
  for (const name of ['VoiceChat', 'SavedSettings', 'AppFlags', 'NativePage', 'Events']) fs.writeFileSync(path.join(client, 'web', `${name}.rsb`), 'x');
  if (built) for (const name of ['roblox.wasm', 'image.bin', 'content.json', 'layout.json']) fs.writeFileSync(path.join(client, 'out', name), '{}');
  const db = openDb(':memory:');
  const server = createApp({ db, config: loadConfig({ SITE_DOMAIN: 'a.test', PUBLIC_PORT: '80', SITE_SECRET: 's', KEYS_DIR: path.join(dir, 'keys'), GAME_DIR: dir, WEBCLIENT_DIR: client, RCC_URL: 'http://127.0.0.1:9/', SITE_AS_APP: 'on', ...extra }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  for (const [id, name] of [[1, 'Ann'], [2, 'Bob']]) {
    db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, name);
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(`t${id}`), id, Date.now() + 600000);
  }
  const call = (url, { user = 1, host = 'www', dest = 'document', agent = DESKTOP, cookie = '', method = 'GET', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers: { Host: `${host}.a.test`, 'User-Agent': agent, 'Sec-Fetch-Dest': dest, Cookie: `${user ? `.ROBLOSECURITY=t${user}; ` : ''}${cookie}`, ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location, headers: res.headers, body: text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  return { call, db };
}

test('pages open inside the app for signed-in visitors on computers and phones', { skip }, async (t) => {
  const { call } = await site(t);
  assert.equal((await call('/home')).to, '/app');
  assert.equal((await call('/catalog?Category=1')).to, '/app?open=%2Fcatalog%3FCategory%3D1');
  assert.equal((await call('/users/2/profile')).to, '/app?open=%2Fusers%2F2%2Fprofile');
  const app = await call('/app');
  assert.equal(app.status, 200);
  assert.match(app.body, /client/);
  assert.equal((await call('/nothing-here')).status, 404);
  assert.equal((await call('/home', { agent: 'Mozilla/5.0 (iPhone) Mobile' })).to, '/app');
  assert.equal((await call('/home?classic=1', { agent: 'Mozilla/5.0 (iPhone) Mobile' })).status, 200);
  assert.equal((await call('/home', { dest: 'empty' })).status, 200);
});

test('the classic site stays one address away', { skip }, async (t) => {
  const { call } = await site(t);
  const classic = await call('/home?classic=1');
  assert.equal(classic.status, 200);
  assert.match(String(classic.headers['set-cookie']), /classicsite=1/);
  assert.equal((await call('/catalog', { cookie: 'classicsite=1' })).status, 200);
  assert.match(String((await call('/app', { cookie: 'classicsite=1' })).headers['set-cookie']), /classicsite=;.*Max-Age=0/);
});

test('the site stays classic without a built client or with the app turned off', { skip }, async (t) => {
  assert.equal((await (await site(t, {}, false)).call('/home')).status, 200);
});

test('the regular website is the default and nothing leads to the app', { skip }, async (t) => {
  assert.equal(loadConfig({}).appSite, false);
  assert.equal(loadConfig({ APP_SITE: 'on' }).appSite, false);
  const { call } = await site(t, { SITE_AS_APP: undefined });
  for (const agent of [DESKTOP, 'Mozilla/5.0 (iPhone) Mobile']) {
    for (const page of ['/home', '/catalog', '/users/2/profile', '/games']) assert.equal((await call(page, { agent })).status, 200, page);
    assert.equal((await call('/app', { agent })).to, '/home');
  }
  assert.equal((await call('/app?open=%2Fcatalog%3FCategory%3D1')).to, '/catalog?Category=1');
  for (const bad of ['//evil.test', '/\\evil.test', 'https://evil.test', '/%09/evil.test', '/app?open=/app']) assert.equal((await call(`/app?open=${encodeURIComponent(bad.replace('%09', '\t'))}`)).to, '/home', bad);
  assert.equal((await call('/webclient/web/config?app=1', { dest: 'empty' })).status, 404);
  const game = JSON.parse((await call('/webclient/web/config?placeId=7', { dest: 'empty' })).body);
  assert.equal(game.appSite, false);
  assert.match(game.leaveUrl, /^\/games\/7\//);
  assert.equal((await call('/play?placeId=7')).status, 200);
});

test('a page inside the app loses its header and cannot hold the app itself', { skip }, async (t) => {
  const { call } = await site(t);
  const page = await call('/catalog', { dest: 'iframe' });
  assert.equal(page.status, 200);
  assert.match(page.body, /framed\.css/);
  assert.doesNotMatch(page.body, /top\.location=self\.location/);
  assert.equal(page.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(page.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match((await call('/play?placeId=7', { dest: 'iframe' })).body, /top\.openHere/);
  assert.match((await call('/', { dest: 'iframe', user: 0 })).body, /top\.openHere/);
});

test('signed-out visitors get nothing from the app or its lists', { skip }, async (t) => {
  const { call } = await site(t);
  for (const url of ['/app', '/app?open=%2Fcatalog', '/home']) assert.match((await call(url, { user: 0 })).to, /^\/\?returnUrl=/, url);
  for (const [host, url] of [['games', '/v1/games/sorts'], ['games', '/v1/games/list?sortToken=popular'], ['chat', '/v2/chat-settings'], ['www', '/webclient/web/config?app=1']]) {
    const r = await call(url, { host, user: 0, dest: 'empty' });
    assert.ok(r.status === 401 || r.status === 403 || r.status === 302, `${host}${url} ${r.status}`);
  }
});

test('the app gets its games, pictures and friend activity', { skip }, async (t) => {
  const { call, db } = await site(t);
  const read = async (host, url) => JSON.parse((await call(url, { host, dest: 'empty' })).body);
  const social = createSocial(db, Date.now);
  social.request(1, 2);
  social.request(2, 1);
  const { sorts } = await read('games', '/v1/games/sorts?gameSortsContext=GamesDefaultSorts');
  assert.ok(sorts.some((s) => s.token === 'popular' && s.displayName === 'Popular'));
  const { games } = await read('games', '/v1/games/list?sortToken=popular&maxRows=10');
  assert.equal(games[0].placeId, 7);
  assert.equal((await call('/v1/games/list?sortToken=nope', { host: 'games', dest: 'empty' })).status, 400);
  const [picture] = await read('games', `/v1/games/game-thumbnails?imageTokens=${games[0].imageToken}&width=150&height=150`);
  assert.equal(picture.universeId, 7);
  assert.equal((await call('/v1/games/7/favorites', { host: 'games', dest: 'empty', method: 'POST', body: '{"isFavorited":true}' })).status, 403);
  assert.deepEqual(await read('games', '/v1/games/7/favorites'), { isFavorited: false });
  assert.deepEqual(await read('www', '//sponsoredpage/list-json'), []);
});

test('friend requests, accepted requests and messages become notifications', { skip }, async (t) => {
  const { call, db } = await site(t);
  const stream = async (user, url) => JSON.parse((await call(`/v2/stream-notifications/${url}`, { user, host: 'notifications', dest: 'empty' })).body);
  const act = async (user, host, url, form, type = 'application/x-www-form-urlencoded') => {
    const send = (token) => call(url, { user, host, dest: 'empty', method: 'POST', headers: { 'Content-Type': type, 'X-CSRF-TOKEN': token }, body: form });
    const first = await send('');
    return first.status === 403 ? send(first.headers['x-csrf-token']) : first;
  };
  assert.deepEqual(await stream(2, 'get-recent?maxRows=10&startIndex=0'), []);
  assert.equal((await act(1, 'www', '/api/friends/sendfriendrequest', 'targetUserID=2')).status, 200);
  assert.equal((await stream(2, 'unread-count')).unreadNotifications, 1);
  const [asked] = await stream(2, 'get-recent?maxRows=10&startIndex=0');
  assert.equal(asked.notificationSourceType, 'FriendRequestReceived');
  assert.deepEqual([asked.metadataCollection[0].SenderUserName, asked.metadataCollection[0].IsAccepted, asked.isInteracted], ['Ann', false, false]);
  await act(2, 'notifications', '/v2/stream-notifications/mark-interacted', JSON.stringify({ eventId: asked.id }), 'application/json');
  await act(2, 'notifications', '/v2/stream-notifications/clear-unread', '{}', 'application/json');
  assert.equal((await stream(2, 'unread-count')).unreadNotifications, 0);
  await act(2, 'www', '/api/friends/acceptfriendrequest', 'targetUserID=1');
  const [done] = await stream(2, 'get-recent');
  assert.deepEqual([done.metadataCollection[0].IsAccepted, done.isInteracted], [true, true]);
  const [accepted] = await stream(1, 'get-recent');
  assert.deepEqual([accepted.notificationSourceType, accepted.metadataCollection[0].AccepterUserName], ['FriendRequestAccepted', 'Bob']);
  assert.equal((await call('/v2/stream-notifications/get-recent', { user: null, host: 'notifications', dest: 'empty' })).status, 401);
  createSocial(db, Date.now).unfriend(1, 2);
  assert.equal((await act(1, 'www', '/api/friends/sendfriendrequest', 'targetUserID=2')).status, 200);
  await act(2, 'www', '/api/friends/declinefriendrequest', 'targetUserID=1');
  assert.deepEqual(await stream(2, 'get-recent'), []);
  const choose = (isEnabled) => act(2, 'notifications', '/v2/notifications/update-notification-settings', JSON.stringify({ updatedSettings: [{ notificationSourceType: 'FriendRequestReceived', receiverDestinationType: 'NotificationStream', isEnabled }, { notificationSourceType: 'Nonsense', receiverDestinationType: 'NotificationStream', isEnabled }] }), 'application/json');
  await choose(false);
  const { notificationBandSettings: bands } = JSON.parse((await call('/v2/notifications/get-settings', { user: 2, host: 'notifications', dest: 'empty' })).body);
  assert.deepEqual(bands.map((b) => [b.notificationSourceType, b.isEnabled]), [['FriendRequestReceived', false], ['FriendRequestAccepted', true], ['PrivateMessageReceived', true]]);
  await act(1, 'www', '/api/friends/sendfriendrequest', 'targetUserID=2');
  assert.deepEqual(await stream(2, 'get-recent'), []);
  const form = new URLSearchParams({ 'updatedSettings[0][notificationSourceType]': 'FriendRequestReceived', 'updatedSettings[0][receiverDestinationType]': 'NotificationStream', 'updatedSettings[0][isEnabled]': 'true', 'updatedSettings[0][$$hashKey]': 'object:52' });
  await act(2, 'notifications', '/v2/notifications/update-notification-settings', String(form));
  await act(1, 'www', '/user/unfriend', 'friendUserId=2');
  await act(1, 'www', '/api/friends/removefriend', 'targetUserID=2');
  await act(1, 'www', '/api/friends/sendfriendrequest', 'targetUserID=2');
  assert.equal((await stream(2, 'get-recent')).length, 1);
});

test('the bell opens the notification stream inside the app', { skip }, async (t) => {
  const { call } = await site(t);
  const page = await call('/notification-stream', { dest: 'iframe' });
  assert.equal(page.status, 200);
  assert.match(page.body, /notification-page/);
  assert.match(page.body, /framed\.js/);
  const data = async (referer) => JSON.parse((await call('/notification-stream/notification-stream-data', { dest: 'empty', headers: { Referer: referer } })).body).InApp;
  assert.equal(await data('http://www.a.test/notification-stream'), true);
  assert.equal(await data('http://www.a.test/home'), false);
});

test('pages know when they are on a phone or inside the app', { skip }, async (t) => {
  const { call } = await site(t);
  const get = (agent) => call('/catalog', { dest: 'iframe', agent });
  const phone = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
  const inPhoneApp = (await get(phone)).body;
  assert.match(inPhoneApp, /data-is-phone="true"/);
  assert.match(inPhoneApp, /data-is-in-app="true"/);
  assert.match(inPhoneApp, /class="container-main[^"]* on-phone in-app"/);
  const inTabletApp = (await get(DESKTOP)).body;
  assert.match(inTabletApp, /data-is-tablet="true"/);
  assert.match(inTabletApp, /class="container-main[^"]* in-app"/);
  assert.doesNotMatch(inTabletApp, /on-phone/);
});
