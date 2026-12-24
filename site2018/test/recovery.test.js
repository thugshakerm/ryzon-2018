import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { hashToken, verifyPassword } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createMailer } from '../src/mailer.js';
import { createStaff } from '../src/staff.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ready = existsSync(path.join(root, 'vendor', 'templates', 'forgot.html'));
const skip = !ready && 'run npm run fetch and npm run build first';

async function site({ mail = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-'));
  const config = loadConfig({ RCC_URL: 'http://127.0.0.1:9/', SITE_DOMAIN: 'site.test', PORT: '0', PUBLIC_PORT: '80', SITE_SECRET: 'test-secret', KEYS_DIR: dir, NEWS_FILE: path.join(dir, 'news.json'), EMBLEM_DIR: dir, GAME_DIR: dir, THUMBNAIL_DIR: dir });
  const db = openDb(':memory:');
  const clock = { at: Date.UTC(2018, 11, 17) };
  const app = createApp({ db, config, mail, now: () => clock.at });
  for (const [id, name] of [[1, 'Olive'], [2, 'Molly'], [3, 'Second'], [4, 'Player']]) {
    db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 2, '2018-01-01T00:00:00Z')").run(id, name);
  }
  const email = db.prepare("INSERT OR REPLACE INTO user_settings (user_id, name, value) VALUES (?, 'email', ?)");
  email.run(2, 'Molly@Example.com');
  email.run(3, 'molly@example.com');
  createStaff({ db, now: () => clock.at }).setRank(1, 3);
  await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
  const call = (method, url, { fields, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port: app.address().port, method, path: url, headers: { Host: 'www.site.test', Accept: 'text/html', ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(fields ? new URLSearchParams(fields).toString() : undefined);
  });
  const post = async (url, fields, cookie = '') => {
    const refused = await call('POST', url, { fields, headers: cookie ? { Cookie: cookie } : {} });
    assert.equal(refused.status, 403);
    const guest = cookie || refused.headers['set-cookie'][0].split(';')[0];
    const answer = await call('POST', url, { fields, headers: { Cookie: guest, 'X-CSRF-TOKEN': refused.headers['x-csrf-token'] } });
    return { status: answer.status, ...JSON.parse(answer.text) };
  };
  const signIn = (id) => {
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(`session-${id}`), id, clock.at + 1e10);
    return `.ROBLOSECURITY=session-${id}`;
  };
  return { db, clock, call, post, signIn, close: () => { app.closeAllConnections(); app.close(); } };
}

const ticketsIn = (text) => [...text.matchAll(/reset-password\?version=3&ticket=([\w-]+)/g)].map((m) => m[1]);

test('a forgotten password is reset once with an emailed link', { skip }, async () => {
  const sent = [];
  const s = await site({ mail: async (m) => { sent.push(m); } });
  try {
    const page = await s.call('GET', '/login/forgot-password-or-username');
    assert.equal(page.status, 200);
    assert.match(page.text, /ng-controller="forgotCredentialsController"/);
    assert.doesNotMatch(page.text, /property="?og:|name="description"|ld\+json|roblox\.com/i);
    assert.equal(page.headers['x-robots-tag'].includes('noindex'), true);
    const old = s.signIn(2);
    assert.equal((await s.post('/Login/GetPasswordByEmail', { email: 'nobody@example.com' })).success, true);
    assert.equal(sent.length, 0);
    assert.equal((await s.post('/Login/GetPasswordByEmail', { email: 'not an email' })).success, false);
    assert.equal((await s.post('/Login/GetPasswordByEmail', { email: 'molly@example.com' })).success, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'molly@example.com');
    const [ticket, second] = ticketsIn(sent[0].text);
    assert.ok(ticket && second && ticket !== second);
    assert.doesNotMatch(JSON.stringify(s.db.prepare('SELECT * FROM password_resets').all()), new RegExp(ticket));
    const form = await s.call('GET', `/login/reset-password?version=3&ticket=${ticket}`);
    assert.equal(form.status, 200);
    assert.match(form.text, /Molly/);
    assert.equal(form.headers['referrer-policy'], 'no-referrer');
    assert.equal((await s.post('/login/reset-password', { ticket, newPassword: 'new-secret-1', confirmPassword: 'other-secret' })).status, 400);
    assert.equal((await s.post('/login/reset-password', { ticket, newPassword: 'short', confirmPassword: 'short' })).status, 400);
    assert.equal((await s.post('/login/reset-password', { ticket, newPassword: 'new-secret-1', confirmPassword: 'new-secret-1' })).success, true);
    assert.equal(await verifyPassword('new-secret-1', s.db.prepare('SELECT password_hash AS h FROM users WHERE id = 2').get().h), true);
    assert.equal((await s.call('GET', '/home', { headers: { Cookie: old } })).status, 302);
    assert.equal((await s.post('/login/reset-password', { ticket, newPassword: 'new-secret-2', confirmPassword: 'new-secret-2' })).status, 400);
    s.clock.at += 61 * 60 * 1000;
    const late = await s.call('GET', `/login/reset-password?ticket=${second}`);
    assert.equal(late.status, 400);
    assert.match(late.text, /expired/);
  } finally {
    s.close();
  }
});

test('usernames are emailed, requests are limited and an old link dies when the email changes', { skip }, async () => {
  const sent = [];
  const s = await site({ mail: async (m) => { sent.push(m); } });
  try {
    assert.equal((await s.post('/Login/GetUsernameByEmail', { email: 'molly@example.com' })).success, true);
    assert.match(sent[0].text, /Molly\nSecond/);
    for (let i = 0; i < 5; i += 1) await s.post('/Login/GetPasswordByEmail', { email: 'molly@example.com' });
    assert.equal(sent.length, 3);
    const [ticket] = ticketsIn(sent[2].text);
    s.db.prepare("UPDATE user_settings SET value = 'moved@example.com' WHERE user_id = 2 AND name = 'email'").run();
    assert.equal((await s.call('GET', `/login/reset-password?ticket=${ticket}`)).status, 400);
    for (let i = 0; i < 4; i += 1) await s.post('/Login/GetPasswordByEmail', { email: `x${i}@example.com` });
    assert.match((await s.post('/Login/GetPasswordByEmail', { email: 'y@example.com' })).message, /Too many attempts/);
  } finally {
    s.close();
  }
});

test('without email the staff get the request and can make a link', { skip }, async () => {
  const s = await site();
  try {
    const known = await s.post('/Login/GetPasswordByEmail', { email: 'molly@example.com' });
    const unknown = await s.post('/Login/GetPasswordByEmail', { email: 'nobody@example.com' });
    assert.equal(known.success, false);
    assert.equal(known.message, unknown.message);
    const owner = s.signIn(1);
    const list = await s.call('GET', '/admin/recovery', { headers: { Cookie: owner } });
    assert.match(list.text, /molly@example\.com[\s\S]*resetlink/);
    assert.equal((await s.call('GET', '/admin/recovery', { headers: { Cookie: s.signIn(4) } })).status, 404);
    const made = await s.post('/admin/users/2/resetlink', {}, owner);
    const [ticket] = ticketsIn(made.message);
    s.clock.at += 2 * 60 * 60 * 1000;
    assert.equal((await s.post('/login/reset-password', { ticket, newPassword: 'new-secret-1', confirmPassword: 'new-secret-1' })).success, true);
    assert.equal((await s.post('/admin/recovery/close', { email: 'molly@example.com' }, owner)).success, true);
    assert.doesNotMatch((await s.call('GET', '/admin/recovery', { headers: { Cookie: owner } })).text, /molly@example/);
  } finally {
    s.close();
  }
});

test('mail is sent over SMTP with a login, and never unencrypted to another machine', async () => {
  const lines = [];
  const server = net.createServer((socket) => {
    let data = false;
    let left = '';
    socket.write('220 test\r\n');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      left += chunk;
      for (let at = left.indexOf('\r\n'); at >= 0; at = left.indexOf('\r\n')) {
        const line = left.slice(0, at);
        left = left.slice(at + 2);
        lines.push(line);
        if (data) {
          if (line === '.') {
            data = false;
            socket.write('250 ok\r\n');
          }
        } else if (line.startsWith('EHLO')) socket.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (line.startsWith('AUTH')) socket.write('235 ok\r\n');
        else if (line === 'DATA') {
          data = true;
          socket.write('354 go\r\n');
        } else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((ok) => server.listen(0, '0.0.0.0', ok));
  try {
    const { port } = server.address();
    const send = createMailer({ host: '127.0.0.1', port, user: 'me', password: 'pw', from: 'site@site.test' });
    await send({ to: 'molly@example.com', subject: 'Hello', text: 'Line one\n.\nLine three' });
    assert.ok(lines.includes(`AUTH PLAIN ${Buffer.from('\0me\0pw').toString('base64')}`));
    assert.ok(lines.includes('RCPT TO:<molly@example.com>'));
    assert.equal(Buffer.from(lines[lines.indexOf('Content-Transfer-Encoding: base64') + 2], 'base64').toString(), 'Line one\r\n.\r\nLine three');
    await assert.rejects(send({ to: 'a@b.c>\r\nRCPT TO:<x@y.z', subject: 'x', text: 'x' }), /not an email/);
    lines.length = 0;
    await assert.rejects(createMailer({ host: '127.0.0.2', port, user: 'me', password: 'pw', from: 'site@site.test' })({ to: 'a@b.c', subject: 'x', text: 'x' }));
    assert.equal(lines.some((l) => l.startsWith('AUTH')), false);
    assert.equal(createMailer({ host: null }), null);
  } finally {
    server.close();
  }
});
