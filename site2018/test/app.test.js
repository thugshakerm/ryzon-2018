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
  const config = loadConfig({ RCC_ACCESS_KEY: 'server-key', RCC_URL: 'http://127.0.0.1:9/', SITE_DOMAIN: DOMAIN, PORT: '0', PUBLIC_PORT: '80', SITE_SECRET: 'test-secret', KEYS_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')) });
  const server = createApp({ db: openDb(':memory:'), config });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (config.port = server.address().port) })));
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

    const lost = await request(port, `www.${DOMAIN}`, '/no-such-page', { headers: { Accept: 'text/html', Cookie: session } });
    assert.equal(lost.status, 404);
    assert.match(lost.body, /class="error-message">404 <span>\|<\/span>Page Not found/);
    assert.equal((await request(port, `www.${DOMAIN}`, '/no-such-page', { headers: { Cookie: session } })).body, 'Not Found');
    assert.equal((await request(port, `www.${DOMAIN}`, '/login', { headers: { Cookie: session } })).headers.location, '/home');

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
    const r = await request(port, `clientsettings.api.${DOMAIN}`, '/Setting/QuietGet/ClientAppSettings/?apiKey=x', { headers: { AccessKey: 'server-key' } });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), {});
  } finally {
    server.close();
  }
});

test('shows signed-out visitors nothing but the landing page', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  const html = { Accept: 'text/html,application/xhtml+xml' };
  const www = `www.${DOMAIN}`;
  try {
    const pages = ['/home', '/games', '/games/1/x', '/catalog', '/catalog/1/x', '/bundles/1/x', '/users/1/profile', '/users/1/friends', '/groups/1/x', '/info/terms', '/info/privacy', '/info/blog', '/help', '/develop', '/admin', '/my/avatar', '/play?placeId=1', '/no-such-page', '/webclient/web/play.html'];
    for (const page of pages) {
      const seen = await request(port, www, page, { headers: html });
      assert.equal(seen.status, 302, page);
      assert.equal(seen.headers.location, `/?returnUrl=${encodeURIComponent(page)}`);
    }
    for (const page of ['/login', '/newlogin', '/NewLogin/', '/newlogin?returnUrl=//evil.test', '/newlogin?returnUrl=/%5Cevil.test']) assert.equal((await request(port, www, page, { headers: html })).headers.location, '/', page);
    assert.equal((await request(port, www, '/newlogin?returnUrl=/games/7', { headers: html })).headers.location, '/?returnUrl=%2Fgames%2F7');

    const files = [
      [www, '/headshot-thumbnail/image?userId=1&width=150&height=150'], [www, '/avatar-thumbnail/json?userId=1'], [www, '/group-thumbnail/image?groupId=1'], [www, '/asset/?id=1'], [www, '/images/webclient/placeholder.png'],
      [www, '/webclient/out/roblox.wasm'], [www, '/webclient/web/main.js'], [www, '/pages/admin.js'], [www, '/Setting/QuietGet/ClientAppSettings/'],
      [`assetgame.${DOMAIN}`, '/asset/?id=1'], [`assetgame.${DOMAIN}`, '/Game/PlaceLauncher.ashx?placeId=1'], [`api.${DOMAIN}`, '/users/1'], [`api.${DOMAIN}`, '/users/1/groups'], [`api.${DOMAIN}`, '/v1.1/avatar-fetch/?userId=1'],
      [`avatar.${DOMAIN}`, '/v1/avatar-fetch-deprecated/?userId=1'], [`search.${DOMAIN}`, '/catalog/items'], [`inventory.${DOMAIN}`, '/v1/recommendations/8'], [`friends.${DOMAIN}`, '/v1/users/1/friends'], [`games.${DOMAIN}`, '/v1/games?universeIds=1'],
      [`presence.${DOMAIN}`, '/v1/presence/users'], [`chat.${DOMAIN}`, '/v2/get-unread-conversation-count'], [`realtime.${DOMAIN}`, '/notifications/negotiate'], [`clientsettings.api.${DOMAIN}`, '/Setting/QuietGet/ClientAppSettings/'],
    ];
    for (const [host, address] of files) {
      const seen = await request(port, host, address);
      assert.equal(seen.status, 401, host + address);
      assert.equal((await request(port, host, address, { headers: { AccessKey: 'wrong-key' } })).status, 401, host + address);
      assert.equal((await request(port, host, address, { headers: { Cookie: '.ROBLOSECURITY=made-up' } })).status, 401, host + address);
      assert.equal((await request(port, host, address, { method: 'POST' })).status, 401, host + address);
    }
  } finally {
    server.close();
  }
});

test('gives link previews and search engines nothing', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  try {
    for (const agent of ['Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', 'Twitterbot/1.0', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'TelegramBot (like TwitterBot)', 'Slackbot-LinkExpanding 1.0', 'Googlebot/2.1']) {
      for (const [host, address] of [[`www.${DOMAIN}`, '/'], [`www.${DOMAIN}`, '/games/1/x'], [`static.cdn.${DOMAIN}`, '/images/Logo/roblox_logo_11212016.svg']]) {
        const seen = await request(port, host, address, { headers: { 'User-Agent': agent, Accept: '*/*' } });
        assert.equal(seen.status, 403, agent + address);
        assert.equal(seen.body, '');
      }
    }
    const landing = await request(port, `www.${DOMAIN}`, '/', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' } });
    assert.equal(landing.status, 200);
    assert.match(landing.headers['x-robots-tag'], /noindex/);
    assert.match(landing.headers['content-security-policy'], /frame-ancestors 'self'/);
    assert.doesNotMatch(landing.body, /og:|twitter:|name=description/);
    assert.equal((await request(port, `www.${DOMAIN}`, '/robots.txt')).body, 'User-agent: *\nDisallow: /\n');
  } finally {
    server.close();
  }
});

test('forum threads can be opened, answered, reported and moderated through the site', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  try {
    const host = `www.${DOMAIN}`;
    const join = async (username) => {
      const form = new URLSearchParams({ username, password: 'correcthorse2018', birthday: '5 Jan 2004', isTosAgreementBoxChecked: 'true', context: 'RollerCoasterSignupForm' }).toString();
      const guest = cookies(await request(port, host, '/'));
      return cookies(await withCsrf(port, `api.${DOMAIN}`, '/signup/v1', { method: 'POST', headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form }));
    };
    const [asker, helper] = [await join('Asker2018'), await join('Helper2018')];
    const get = (url, cookie) => request(port, host, url, { headers: { Cookie: cookie } });
    const post = (url, fields, cookie) => withCsrf(port, host, url, { method: 'POST', headers: { Cookie: cookie, Origin: WWW, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
    const made = JSON.parse((await post('/Forum/AddPost.aspx', { forumid: 18, subject: 'Hi <b>all</b>', body: '<script>x</script>\nline' }, asker)).body);
    assert.equal(made.next, '/Forum/ShowPost.aspx?PostID=1#1');
    assert.equal((await post('/Forum/AddPost.aspx', { postid: 1, body: 'An answer' }, helper)).status, 200);
    const thread = await get('/Forum/ShowPost.aspx?PostID=2', asker);
    assert.equal(thread.status, 200);
    assert.match(thread.body, /Hi &lt;b&gt;all&lt;\/b&gt;/);
    assert.match(thread.body, /&lt;script&gt;x&lt;\/script&gt;<br>line/);
    assert.match(thread.body, /An answer/);
    assert.match(thread.body, /<b>Joined:<\/b> \d\d \w{3} \d{4}/);
    assert.doesNotMatch(thread.body, /Delete Post|Pin Thread/);
    for (const url of ['/Forum', '/Forum/Default.aspx', '/forum/showforum.aspx?forumid=18', '/Forum/ShowForumGroup.aspx?ForumGroupID=8', '/Forum/AddPost.aspx?PostID=1', '/Forum/AddPost.aspx?ForumID=18', '/Forum/Search/default.aspx?SearchText=answer', '/Forum/User/MyForums.aspx', '/abuseReport/forumpost?id=2']) {
      const page = await get(url, helper);
      assert.equal(page.status, 200, url);
      assert.match(page.body, /id=nav-forum/, url);
    }
    for (const url of ['/Forum/ShowPost.aspx?PostID=77', '/Forum/ShowForum.aspx?ForumID=1', '/Forum/ShowPost.aspx?PostID=abc']) assert.equal((await get(url, helper)).status, 404, url);
    assert.equal((await post('/Forum/delete', { postid: 1 }, helper)).status, 403);
    assert.equal((await post('/Forum/moderate', { postid: 1, locked: 1 }, asker)).status, 403);
    assert.match((await request(port, host, '/Forum/ShowPost.aspx?PostID=1', { headers: { Accept: 'text/html' } })).headers.location, /returnUrl/);
    assert.notEqual((await request(port, host, '/Forum/AddPost.aspx', { method: 'POST', body: 'forumid=18&subject=a&body=b' })).status, 200);
  } finally {
    server.close();
  }
});

test('a player invites a friend over the connection the game client uses', { skip: !ready && 'run npm run fetch and npm run build first' }, async () => {
  const { server, port } = await start();
  const sockets = [];
  const join = async (name) => {
    const guest = cookies(await request(port, `www.${DOMAIN}`, '/'));
    const form = new URLSearchParams({ username: name, password: 'test-password-1', birthday: '01 Jan 2000', gender: '2', isTosAgreementBoxChecked: 'true' }).toString();
    return cookies(await withCsrf(port, `api.${DOMAIN}`, '/signup/v1', { method: 'POST', headers: { Cookie: guest, Origin: WWW, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form }));
  };
  const fromGame = (cookie, sub, line, { token = '', body = '', domain = DOMAIN } = {}) => new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    sockets.push(socket);
    const mask = Buffer.from([1, 2, 3, 4]);
    const text = Buffer.from(`${line} HTTP/1.1\r\nHost: ${sub}.${domain}\r\nContent-Type: application/json\r\nX-CSRF-TOKEN: ${token}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
    let got = Buffer.alloc(0);
    let open = false;
    socket.on('error', reject);
    socket.on('data', (d) => {
      got = Buffer.concat([got, d]);
      const end = got.indexOf('\r\n\r\n');
      if (!open && end > 0) {
        open = true;
        got = got.subarray(end + 4);
        socket.write(Buffer.concat([Buffer.from([0x82, 0xfe, text.length >> 8, text.length & 255]), mask, text.map((v, i) => v ^ mask[i % 4])]));
      }
    });
    socket.on('close', () => {
      const answer = got.toString('latin1');
      const json = /\r\n\r\n[^[{]*([[{].*[\]}])/s.exec(answer)?.[1];
      resolve({ status: Number(/HTTP\/1\.1 (\d+)/.exec(answer)?.[1]), token: /x-csrf-token: (\S+)/i.exec(answer)?.[1], body: json && json[1] !== 'P' ? JSON.parse(json) : null });
    });
    socket.write(`GET /sock-relay?t=tcp&h=${sub}.${domain}&p=80 HTTP/1.1\r\nHost: www.${DOMAIN}\r\nOrigin: ${WWW}\r\nCookie: ${cookie}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  });
  const post = async (cookie, sub, path, fields) => {
    const body = JSON.stringify(fields);
    const first = await fromGame(cookie, sub, `POST ${path}`, { body });
    return first.status === 403 && first.token ? fromGame(cookie, sub, `POST ${path}`, { body, token: first.token }) : first;
  };
  try {
    const host = await join('HostPlayer');
    const friend = await join('FriendPlayer');
    assert.deepEqual((await fromGame(host, 'friends', 'GET /v1/users/1/friends')).body, { data: [] });
    assert.equal((await post(host, 'api', '/user/request-friendship?recipientUserId=2', {})).status, 200);
    assert.equal((await post(friend, 'api', '/user/accept-friend-request?requesterUserId=1', {})).status, 200);
    assert.deepEqual((await fromGame(host, 'friends', 'GET /v1/users/1/friends')).body.data.map((f) => [f.id, f.name]), [[2, 'FriendPlayer']]);
    assert.equal((await post(host, 'presence', '/v1/presence/users', { userIds: [2] })).body.userPresences[0].userId, 2);
    assert.equal((await fromGame(host, 'games', 'GET //v1/games/multiget-place-details?placeIds=987654')).status, 200);
    const { conversation } = (await post(host, 'chat', '/v2/start-one-to-one-conversation', { participantuserId: '2' })).body;
    assert.equal((await post(host, 'chat', '/v2/send-message', { conversationId: conversation.id, message: `${WWW}/games/7` })).body.resultType, 'Success');
    const read = await request(port, `chat.${DOMAIN}`, `/v2/get-messages?conversationId=${conversation.id}&pageSize=5`, { headers: { Cookie: friend } });
    assert.equal(JSON.parse(read.body)[0].content, `${WWW}/games/7`);
    assert.notEqual((await fromGame(host, 'assetgame', 'GET /avatar-thumbnail/image?width=100&height=100&format=png&userId=1', { domain: 'roblox.com' })).status, 401);
    assert.equal((await request(port, `friends.${DOMAIN}`, '/v1/users/1/friends')).status, 401);
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
});
