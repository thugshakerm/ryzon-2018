import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { contentPolicy, stayHome } from '../src/links.js';
import { createStaff } from '../src/staff.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ready = existsSync(path.join(root, 'vendor', 'templates', 'shell.html'));
const HOST = 'www.site.test';

function people(db) {
  for (const [id, name] of [[1, 'Olive'], [2, 'Adam'], [3, 'Molly'], [4, 'Player']]) {
    db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 2, '2018-01-01T00:00:00Z')").run(id, name);
  }
}

test('links to Roblox and stores become local', () => {
  const page = stayHome('<a href=https://blog.roblox.com class="x roblox-interstitial"></a><a href="https://corp.roblox.com/careers/"></a><a href="http://corp.roblox.com"></a>"https:\\/\\/en.help.roblox.com\\/hc\\/en-us" "//www.googletagservices.com/tag/js/gpt.js"', 'site.test');
  assert.equal(page, '<a href=/info/blog class="x"></a><a href="/info/jobs"></a><a href="/info/about"></a>"/info/help" "//www.site.test/pages/none.js"');
  assert.match(contentPolicy({ scheme: 'http', domain: 'site.test', portSuffix: ':8080' }), /connect-src 'self' http:\/\/\*\.site\.test:8080 ws:\/\/\*\.site\.test:8080/);
});

test('bans run out, warnings can be accepted at once and the last owner stays', () => {
  const db = openDb(':memory:');
  people(db);
  let clock = 1000;
  const staff = createStaff({ db, now: () => clock });
  staff.setRank(1, 3);
  assert.ok(staff.setRank(1, 1));
  staff.moderate(4, 'day1', { reason: 'Other' }, 1);
  assert.equal(staff.reactivate(4), false);
  clock += 24 * 60 * 60 * 1000;
  assert.ok(staff.moderation(4));
  assert.equal(staff.reactivate(4), true);
  assert.equal(staff.moderation(4), null);
  staff.moderate(4, 'warn', { reason: 'Other' }, 1);
  assert.equal(staff.reactivate(4), true);
  staff.moderate(4, 'delete', { reason: 'Other' }, 1);
  clock *= 1000;
  assert.equal(staff.reactivate(4), false);
});

test('the admin panel obeys roles, bans users and records it', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-'));
  const config = loadConfig({ RCC_URL: 'http://127.0.0.1:9/', SITE_DOMAIN: 'site.test', PORT: '0', PUBLIC_PORT: '80', SITE_SECRET: 'test-secret', KEYS_DIR: dir, NEWS_FILE: path.join(dir, 'news.json') });
  const db = openDb(':memory:');
  const server = createApp({ db, config });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const send = (who, address, body, token, type = 'text/html') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: address, method: body ? 'POST' : 'GET', headers: { Host: HOST, Accept: type, Cookie: `.ROBLOSECURITY=token${who}`, ...(body ? { Origin: `http://${HOST}`, 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(token ? { 'X-CSRF-TOKEN': token } : {}) } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body ? new URLSearchParams(body).toString() : undefined);
  });
  const post = async (who, address, body) => {
    const first = await send(who, address, body);
    if (first.status !== 403 || !first.headers['x-csrf-token']) return first;
    return send(who, address, body, first.headers['x-csrf-token']);
  };
  try {
    people(db);
    const columns = db.prepare('PRAGMA table_info(sessions)').all();
    const expiry = new Date(Date.now() + 1e9);
    for (const id of [1, 2, 3, 4]) {
      const values = { token_hash: hashToken(`token${id}`), user_id: id };
      for (const c of columns) if (!(c.name in values)) values[c.name] = c.type === 'TEXT' ? (/expires/.test(c.name) ? expiry : new Date()).toISOString() : /expires/.test(c.name) ? expiry.getTime() : Date.now();
      const names = Object.keys(values);
      db.prepare(`INSERT INTO sessions (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(values));
    }
    const staff = createStaff({ db, now: Date.now });
    for (const [id, rank] of [[1, 3], [2, 2], [3, 1]]) staff.setRank(id, rank);

    assert.equal((await send(4, '/admin')).status, 404);
    assert.doesNotMatch((await send(4, '/home')).text, /id=nav-admin/);
    assert.equal((await post(4, '/admin/users/3/moderate', { kind: 'day1' })).status, 404);
    for (const section of ['', '?range=day', '/analytics?range=90', '/bans', '/users', '/users/4', '/users/4?tab=moderation', '/users/4?tab=robux', '/users/4?tab=items', '/users/4?tab=trades', '/users/4?tab=social', '/users/4?tab=games', '/users/4?tab=account', '/reports', '/games', '/items', '/content', '/log', '/staff']) {
      const seen = await send(1, `/admin${section}`);
      assert.equal(seen.status, 200, section);
      assert.doesNotMatch(seen.text, /@@(raw:)?\w+@@/, section);
    }
    assert.match((await send(3, '/home')).text, /id=nav-admin/);
    assert.equal((await send(3, '/admin/items')).status, 404);
    assert.equal((await post(3, '/admin/users/4/robux', { amount: 5 })).status, 404);
    assert.equal((await post(2, '/admin/staff', { username: 'Player', rank: 3 })).status, 404);

    assert.match((await send(4, '/users/3/profile')).text, /title=Administrator|title="Administrator"/);
    assert.doesNotMatch((await send(4, '/users/4/profile')).text, /icon-administrator/);

    const before = db.prepare('SELECT robux FROM users WHERE id = 4').get().robux;
    assert.equal((await post(2, '/admin/users/4/robux', { amount: 250 })).status, 200);
    assert.equal(db.prepare('SELECT robux FROM users WHERE id = 4').get().robux, before + 250);
    assert.equal((await post(2, '/admin/users/4/robux', { amount: -99999999 })).status, 400);

    assert.equal((await post(3, '/admin/users/2/moderate', { kind: 'day1', reason: 'Other' })).status, 400);
    const reason = /<select name=reason><option value="([^"]+)"/.exec((await send(3, '/admin/users/4?tab=moderation')).text)[1].replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    assert.equal((await post(3, '/admin/users/4/moderate', { kind: 'day3', reason, note: 'staff only', message: '<b>stop</b>', item: '<i>rude words</i>' })).status, 200);
    const blocked = await send(4, '/home');
    assert.match(blocked.text, /Banned for 3 Days/);
    assert.match(blocked.text, /&lt;b&gt;stop&lt;\/b&gt;/);
    assert.doesNotMatch(blocked.text, /staff only/);
    assert.match(blocked.text, /Offensive Item:<\/strong> <blockquote>&lt;i&gt;rude words&lt;\/i&gt;/);
    assert.equal((await send(4, '/navigation/userData', null, null, 'application/json')).status, 403);
    assert.equal((await send(4, '/info/terms')).status, 200);
    assert.equal((await post(4, '/membership/notapproved.aspx', {})).status, 403);
    assert.equal((await post(3, '/admin/users/4/lift', { a: 1 })).status, 200);
    assert.match((await send(4, '/home')).text, /Hello, Player!/);

    assert.equal((await post(3, '/admin/users/4/password', { a: 1 })).status, 404);
    assert.match((await send(1, '/admin/users/98765')).text, /There is no user with the ID 98765/);
    db.prepare('INSERT OR REPLACE INTO avatars (user_id, avatar) VALUES (4, ?)').run('{"assets":[{"id":1},{"id":2,"type":999}],"colors":null}');
    db.prepare("INSERT INTO moderations (user_id, kind, reason, note, message, by_id, created_at, closed_at) VALUES (4, 'ban', 'x', '', '', 1, 1, 2)").run();
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('INSERT INTO user_assets (user_id, item_id, created_at) VALUES (4, 987654, 1)').run();
    db.exec('PRAGMA foreign_keys = ON');
    const robux = db.prepare('SELECT robux FROM users WHERE id = 4').get().robux;
    db.exec('UPDATE users SET robux = 9223372036854775807 WHERE id = 4');
    for (const tab of ['', 'moderation', 'robux', 'items', 'trades', 'social', 'games', 'account']) {
      const seen = await send(1, `/admin/users/4${tab && `?tab=${tab}`}`);
      assert.equal(seen.status, 200, tab);
      assert.doesNotMatch(seen.text, /could not be (shown|read)/, tab);
    }
    db.prepare('UPDATE users SET robux = ? WHERE id = 4').run(robux);
    assert.equal((await post(3, '/admin/users/4/message', { subject: 'Hello', body: 'Welcome' })).status, 200);
    assert.equal((await post(2, '/admin/content/news', { title: 'Hi <there>', body: 'First post' })).status, 200);
    assert.match((await send(4, '/home')).text, /Hi &lt;there&gt;/);
    assert.match((await send(4, '/info/blog')).text, /First post/);
    assert.equal((await post(2, '/admin/content/terms', { text: 'Be nice.' })).status, 200);
    assert.match((await send(4, '/info/terms')).text, /Be nice\./);
    assert.match((await send(2, '/admin/log')).text, /Ban 3 Days/);
    const reset = await post(2, '/admin/users/4/password', { a: 1 });
    assert.match(JSON.parse(reset.text).message, /^New password: \S{12,}/);
    assert.notEqual((await send(4, '/home')).status, 200);
    assert.match((await send(1, '/home')).headers['content-security-policy'], /default-src 'self'/);
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
});
