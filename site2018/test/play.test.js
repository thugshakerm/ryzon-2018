import dgram from 'node:dgram';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp, visitorAddress } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { hashToken } from '../src/auth.js';
import { createSocial } from '../src/gameservices.js';
import { hostNames } from '../src/hostnames.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ready = fs.existsSync(path.join(root, 'vendor', 'templates', 'shell.html'));

test('the host list covers the site, its api and its CDN names once each', () => {
  const names = hostNames('a.test');
  assert.equal(new Set(names).size, names.length);
  for (const name of ['a.test', 'www.a.test', 'chat.a.test', 'versioncompatibility.api.a.test.a.test', 'static.cdn.a.test', 't7.cdn.a.test']) assert.ok(names.includes(name), name);
});

test('a visitor address comes from the proxy only when it is trusted', () => {
  const req = { headers: { 'x-forwarded-for': '9.9.9.9, 5.6.7.8' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(visitorAddress(req, false), '127.0.0.1');
  assert.equal(visitorAddress(req, true), '5.6.7.8');
  assert.equal(visitorAddress({ headers: {}, socket: req.socket }, true), '127.0.0.1');
});

test('Play and Join Game open the web client, and staff count as admins in game', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const rcc = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => res.end('<a></a>'));
  });
  await new Promise((r) => rcc.listen(0, '127.0.0.1', r));
  const game = dgram.createSocket('udp4');
  game.on('message', (data, from) => game.send(data, from.port, from.address));
  await new Promise((r) => game.bind(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-'));
  fs.mkdirSync(path.join(dir, 'places'));
  fs.writeFileSync(path.join(dir, 'places', '7.rbxlx'), '<roblox></roblox>');
  const db = openDb(':memory:');
  const config = loadConfig({ SITE_DOMAIN: 'a.test', PUBLIC_PORT: '80', SITE_SECRET: 's', KEYS_DIR: path.join(dir, 'keys'), GAME_DIR: dir, RCC_ACCESS_KEY: 'key', GAME_PORTS: `${game.address().port}-${game.address().port}`, RCC_URL: `http://127.0.0.1:${rcc.address().port}/` });
  const server = createApp({ db, config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const now = Date.now();
  for (const [id, name] of [[1, 'Ann'], [2, 'Bob'], [3, 'Cat']]) {
    db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, name);
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(`t${id}`), id, now + 600000);
  }
  const social = createSocial(db, () => now);
  social.request(1, 2);
  social.request(2, 1);
  const get = (host, url, user) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: url, headers: { Host: `${host}.a.test`, AccessKey: user ? '' : 'key', ...(user ? { Cookie: `.ROBLOSECURITY=t${user}` } : {}) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location, body }));
    }).on('error', reject);
  });
  try {
    assert.match((await get('www', '/games/start?placeId=7')).to, /\/newlogin\?returnUrl=%2Fgames%2Fstart%3FplaceId%3D7/);
    assert.match((await get('www', '/games/start?placeId=7', 1)).to, /\/play\?placeId=7$/);
    const inAdmins = async (id) => (await get('assetgame', `/Game/LuaWebService/HandleSocialRequest.ashx?method=IsInGroup&playerid=${id}&groupid=1200769`)).body;
    assert.equal(await inAdmins(1), '<Value Type="boolean">false</Value>');
    db.prepare('INSERT INTO staff (user_id, rank, added_at) VALUES (1, 1, 0)').run();
    assert.equal(await inAdmins(1), '<Value Type="boolean">true</Value>');
    assert.equal(await inAdmins(2), '<Value Type="boolean">false</Value>');
    assert.equal((await get('www', '/games/start?userId=2', 1)).status, 404);
    let job = null;
    for (let i = 0; i < 50 && !job?.joinScriptUrl; i++) {
      job = JSON.parse((await get('assetgame', '/Game/PlaceLauncher.ashx?request=RequestGame&placeId=7', 2)).body);
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(job.status, 2);
    await get('api', `/presence/register-game-presence?visitorId=2&placeId=7&gameId=${job.jobId}`);
    assert.match((await get('www', '/games/start?userId=2', 1)).to, /\/play\?placeId=7$/);
    assert.equal((await get('www', '/games/start?userId=2', 3)).status, 404);
    assert.equal((await get('www', '/games/start?userId=2', 2)).status, 404);
  } finally {
    server.close();
    server.closeAllConnections?.();
    game.close();
    rcc.close();
  }
});
