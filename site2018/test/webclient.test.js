import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
  writeFileSync(path.join(dir, 'out', 'layout.json'), '{}');
  writeFileSync(path.join(dir, 'out', 'secret.txt'), 'no');
  writeFileSync(path.join(dir, 'out', 'content', 'fonts', 'a.ttf'), 'font');
  const handle = createWebclient({ dir, relayUrl: 'ws://www.t/sock-relay', origins: { base: 'www.t', api: 'http://api.t', domain: 't' } });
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
    assert.deepEqual(cfg.user, { id: 3, name: 'Builder' });
    assert.equal(cfg.cookies, '.ROBLOSECURITY=tok');
    assert.equal(cfg.relayUrl, 'ws://www.t/sock-relay');
  } finally {
    server.close();
  }
});
