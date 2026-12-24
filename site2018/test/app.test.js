import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ready = existsSync(path.join(root, 'vendor', 'templates', 'shell.html'));
const DOMAIN = 'site.test';
const WWW = `http://www.${DOMAIN}`;

function start() {
  const config = loadConfig({ RCC_URL: 'http://127.0.0.1:9/', SITE_DOMAIN: DOMAIN, PORT: '0', PUBLIC_PORT: '80', SITE_SECRET: 'test-secret', KEYS_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')) });
  const server = createApp({ db: openDb(':memory:'), config });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

function request(port, host, pathName, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathName, method, headers: { Host: host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const cookies = (res) => (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');

async function withCsrf(port, host, pathName, options) {
  const first = await request(port, host, pathName, options);
  if (first.status !== 403 || !first.headers['x-csrf-token']) return first;
  return request(port, host, pathName, { ...options, headers: { ...options.headers, 'X-CSRF-TOKEN': first.headers['x-csrf-token'] } });
}

test('signs up, reaches home, logs in and connects to realtime', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  try {
    const landing = await request(port, `www.${DOMAIN}`, '/');
    assert.equal(landing.status, 200);
    assert.match(landing.body, /<form id=login /);
    assert.match(landing.body, /<form id=signup /);
    assert.doesNotMatch(landing.body, /roblox|rbxcdn|<img|<svg/i);
    const join = await request(port, `www.${DOMAIN}`, '/account/signupredir');
    assert.equal(join.headers.location, '/#signup');
    const guest = cookies(landing);
    const lost = await request(port, `www.${DOMAIN}`, '/no-such-page', { headers: { Accept: 'text/html' } });
    assert.equal(lost.status, 404);
    assert.match(lost.body, /class="error-message">404 <span>\|<\/span>Page Not found/);
    assert.equal((await request(port, `www.${DOMAIN}`, '/no-such-page')).body, 'Not Found');

    const form = new URLSearchParams({ username: 'Builder2018', password: 'correcthorse2018', birthday: '5 Jan 2004', isTosAgreementBoxChecked: 'true', context: 'RollerCoasterSignupForm' }).toString();
    const signup = await withCsrf(port, `api.${DOMAIN}`, '/signup/v1', {
      method: 'POST',
      headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    assert.equal(signup.status, 200);
    assert.ok(JSON.parse(signup.body).userId > 0);
    const session = cookies(signup);
    assert.match(session, /\.ROBLOSECURITY=/);

    const taken = await withCsrf(port, `api.${DOMAIN}`, '/signup/v1', {
      method: 'POST',
      headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    assert.deepEqual(JSON.parse(taken.body), { reasons: ['UsernameTaken'] });

    const home = await request(port, `www.${DOMAIN}`, '/home', { headers: { Cookie: session } });
    assert.equal(home.status, 200);
    assert.match(home.body, /Hello, Builder2018!/);
    assert.match(home.body, /leanbase___49aad29dafc0d6c6966d24e041dc3b82_m\.css/);

    const nav = JSON.parse((await request(port, `www.${DOMAIN}`, '/navigation/userData', { headers: { Cookie: session } })).body);
    assert.equal(nav.CurrencyBalancesDisplay.RobuxText, '115');

    const me = JSON.parse(signup.body).userId;
    const pages = ['/home', '/games', '/games/1/x', `/users/${me}/profile`, `/users/${me}/friends`, `/users/${me}/inventory`, `/users/${me}/favorites`, '/my/avatar', '/my/messages', '/my/account', '/my/money.aspx', '/my/groups', '/catalog', '/catalog/1028720', '/develop', '/upgrades/robux', '/premium/membership', '/info/roblox-badges', '/search/users', '/search/groups', '/info/terms', '/info/privacy'];
    for (const address of pages) {
      const seen = await request(port, `www.${DOMAIN}`, address, { headers: { Cookie: session } });
      assert.ok(seen.status < 500, `${address} answered ${seen.status}`);
      assert.doesNotMatch(seen.body, /@@(raw:)?\w+@@/, address);
    }
    assert.match((await request(port, `www.${DOMAIN}`, '/my/money.aspx', { headers: { Cookie: session } })).body, new RegExp(`UserID="${me}"`));

    const bad = await withCsrf(port, `auth.${DOMAIN}`, '/v1/login', {
      method: 'POST',
      headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cvalue: 'Builder2018', ctype: 'Username', password: 'wrongpassword' }),
    });
    assert.equal(JSON.parse(bad.body).errors[0].code, 1);
    const login = await withCsrf(port, `auth.${DOMAIN}`, '/v1/login', {
      method: 'POST',
      headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cvalue: 'builder2018', ctype: 'Username', password: 'correcthorse2018' }),
    });
    assert.equal(login.status, 200);
    assert.equal(JSON.parse(login.body).user.name, 'Builder2018');

    const formPost = (body) => withCsrf(port, `api.${DOMAIN}`, '/v2/login', { method: 'POST', headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(JSON.parse((await formPost({ username: 'Builder2018', password: 'wrongpassword' })).body).errors[0].code, 1);
    assert.equal((await formPost({ username: 'Builder2018', password: 'correcthorse2018' })).status, 200);

    const foreign = await request(port, `auth.${DOMAIN}`, '/v1/login', { method: 'POST', headers: { Origin: 'http://evil.test' } });
    assert.equal(foreign.status, 403);

    const negotiate = JSON.parse((await request(port, `realtime.${DOMAIN}`, '//notifications/negotiate?clientProtocol=1.5', { headers: { Cookie: session } })).body);
    const handshake = await new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write(
          `GET /notifications/connect?transport=webSockets&connectionToken=${encodeURIComponent(negotiate.ConnectionToken)} HTTP/1.1\r\n` +
            `Host: realtime.${DOMAIN}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
            `Sec-WebSocket-Version: 13\r\nOrigin: ${WWW}\r\nCookie: ${session}\r\n\r\n`,
        );
      });
      let data = '';
      socket.on('data', (d) => {
        data += d.toString('latin1');
        if (data.includes('"S":1')) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on('error', reject);
      setTimeout(() => reject(new Error(`no init message: ${data}`)), 2000);
    });
    assert.match(handshake, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
  } finally {
    server.close();
  }
});

test('serves the CDN mirror under the original paths only', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  try {
    const css = await request(port, `static.cdn.${DOMAIN}`, '/css/leanbase___49aad29dafc0d6c6966d24e041dc3b82_m.css/fetch');
    assert.equal(css.status, 200);
    assert.match(css.headers['content-type'], /text\/css/);
    const jquery = await request(port, `ajax.cdn.${DOMAIN}`, '/ajax/jQuery/jquery-1.11.1.min.js');
    assert.equal(jquery.status, 200);
    assert.equal((await request(port, `static.cdn.${DOMAIN}`, '/../../package.json')).status, 404);
    assert.equal((await request(port, `static.cdn.${DOMAIN}`, '/css/%2e%2e/%2e%2e/package.json')).status, 404);
    assert.equal((await request(port, `static.cdn.${DOMAIN}`, '/css/x', { method: 'POST' })).status, 404);
  } finally {
    server.close();
  }
});

test('answers the engine client settings with an empty set', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  try {
    const r = await request(port, `clientsettings.api.${DOMAIN}`, '/Setting/QuietGet/ClientAppSettings/?apiKey=x');
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), {});
  } finally {
    server.close();
  }
});
