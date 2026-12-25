import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { createWebclient, under } from '../src/webclient.js';

test('keeps request paths inside their folder', () => {
  assert.equal(under('/srv/a', '../b'), null);
  assert.equal(under('/srv/a', 'x//y'), null);
  assert.equal(under('/srv/a', '/etc/passwd'), null);
  assert.equal(under('/srv/a', 'x/./y'), null);
  assert.equal(under('/srv/a', 'x\\..\\y'), null);
  assert.equal(under('/srv/a', 'x/y.lua'), path.resolve('/srv/a/x/y.lua'));
});

test('serves the client with isolation headers and a signed-in config', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wc-'));
  mkdirSync(path.join(dir, 'web'));
  mkdirSync(path.join(dir, 'out', 'content', 'fonts'), { recursive: true });
  writeFileSync(path.join(dir, 'web', 'play.html'), '<!DOCTYPE html>');
  for (const name of ['VoiceChat.rsb', 'SavedSettings.rsb', 'AppFlags.rsb', 'NativePage.rsb', 'Events.rsb']) writeFileSync(path.join(dir, 'web', name), 'script');
  writeFileSync(path.join(dir, 'out', 'layout.json'), '{}');
  writeFileSync(path.join(dir, 'out', 'secret.txt'), 'no');
  writeFileSync(path.join(dir, 'out', 'content', 'fonts', 'a.ttf'), 'font');
  const handle = createWebclient({ dir, appSite: true, relayUrl: 'ws://www.t/sock-relay', voiceUrl: 'ws://www.t/voice-relay', canUseVoice: (id) => id === 4, origins: { base: 'www.t', api: 'http://api.t', domain: 't' }, placeOf: (id) => (id === 5 ? { name: 'Town', creator: 'Bob', icon: '/i', leaveUrl: '/games/5/Town' } : null) });
  let user = null;
  const server = http.createServer(async (req, res) => {
    if (!(await handle(req, res, new URL(`http://x${req.url}`), user, () => 'tok'))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = async (p) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`);
    return { status: r.status, headers: r.headers, body: await r.text() };
  };
  try {
    const page = await get('/webclient/web/play.html');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal((await get('/webclient/out/layout.json')).status, 200);
    assert.equal((await get('/webclient/out/secret.txt')).status, 404);
    assert.equal((await get('/webclient/content/fonts/a.ttf')).body, 'font');
    assert.equal((await get('/webclient/content/fonts/%2e%2e/%2e%2e/secret.txt')).status, 404);
    assert.equal((await get('/webclient/web/config?placeId=5')).status, 401);
    user = { id: 3, username: 'Builder' };
    assert.equal((await get('/webclient/web/config?placeId=5')).status, 503);
    for (const name of ['roblox.wasm', 'image.bin', 'content.json']) writeFileSync(path.join(dir, 'out', name), '');
    const cfg = JSON.parse((await get('/webclient/web/config?placeId=5')).body);
    assert.equal(cfg.placeId, 5);
    assert.deepEqual(cfg.place, { name: 'Town', creator: 'Bob', icon: '/i' });
    assert.equal(cfg.leaveUrl, '/games/5/Town');
    const app = JSON.parse((await get('/webclient/web/config?app=1')).body);
    assert.equal(app.app, true);
    assert.equal(app.place.name, '');
    assert.equal(app.leaveUrl, '/home');
    assert.equal((await get('/webclient/web/config?placeId=6')).status, 404);
    assert.deepEqual(cfg.user, { id: 3, name: 'Builder' });
    assert.equal(cfg.cookies, '.ROBLOSECURITY=tok');
    assert.equal(cfg.relayUrl, 'ws://www.t/sock-relay');
    assert.equal(cfg.voice, null);
    assert.equal((await get('/webclient/web/VoiceChat.rsb')).body, 'script');
    user = { id: 4, username: 'Talker' };
    assert.deepEqual(JSON.parse((await get('/webclient/web/config?placeId=5')).body).voice, { url: 'ws://www.t/voice-relay' });
  } finally {
    server.close();
  }
});

test('lets browsers keep versioned files and sends the smaller copy', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wc-'));
  mkdirSync(path.join(dir, 'out', 'content'), { recursive: true });
  mkdirSync(path.join(dir, 'out', 'packed'), { recursive: true });
  mkdirSync(path.join(dir, 'web'));
  for (const name of ['VoiceChat.rsb', 'SavedSettings.rsb', 'AppFlags.rsb', 'NativePage.rsb', 'Events.rsb']) writeFileSync(path.join(dir, 'web', name), 'script');
  for (const name of ['roblox.wasm', 'image.bin', 'content.json', 'layout.json']) writeFileSync(path.join(dir, 'out', name), name.repeat(50));
  writeFileSync(path.join(dir, 'out', 'content', 'a.csv'), 'text');
  writeFileSync(path.join(dir, 'out', 'packed', 'roblox.wasm.br'), brotliCompressSync('roblox.wasm'.repeat(50)));
  writeFileSync(path.join(dir, 'out', 'packed', 'roblox.wasm.gz'), gzipSync('roblox.wasm'.repeat(50)));
  const handle = createWebclient({ dir, relayUrl: 'ws://www.t/sock-relay', origins: { base: 'www.t', api: 'http://api.t', domain: 't' }, placeOf: (id) => (id === 5 ? { name: 'Town', creator: 'Bob', icon: '/i', leaveUrl: '/games/5/Town' } : null) });
  const server = http.createServer(async (req, res) => {
    if (!(await handle(req, res, new URL(`http://x${req.url}`), { id: 3, username: 'Builder' }, () => 'tok'))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = (p, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/webclient/${p}`, { headers });
  try {
    const { versions, engineSize } = await (await get('web/config?placeId=5')).json();
    assert.equal(engineSize, 550);
    const url = `out/roblox.wasm?v=${versions['roblox.wasm']}`;
    for (const [asked, encoding] of [['gzip, deflate, br', 'br'], ['gzip', 'gzip'], ['identity', null]]) {
      const r = await get(url, { 'accept-encoding': asked });
      assert.equal(r.headers.get('content-encoding'), encoding);
      assert.match(r.headers.get('cache-control'), /immutable/);
      assert.equal(await r.text(), 'roblox.wasm'.repeat(50));
      const again = await get(url, { 'accept-encoding': asked, 'if-none-match': r.headers.get('etag') });
      assert.equal(again.status, 304);
    }
    assert.equal((await get('out/roblox.wasm?v=old')).headers.get('cache-control'), 'no-cache');
    assert.match((await get(`content/a.csv?v=${versions['content.json']}`)).headers.get('cache-control'), /immutable/);
    const past = new Date(Date.now() - 1e7);
    utimesSync(path.join(dir, 'out', 'packed', 'roblox.wasm.br'), past, past);
    utimesSync(path.join(dir, 'out', 'packed', 'roblox.wasm.gz'), past, past);
    assert.equal((await get(url)).headers.get('content-encoding'), null);
  } finally {
    server.close();
  }
});
