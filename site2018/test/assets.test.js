import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toEra } from '../src/assetcompat.js';
import { createAssetCache } from '../src/assets.js';

function fakeFetch(bodies) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const id = Number(new URL(url).searchParams.get('id'));
    const body = bodies[id];
    if (!body) return new Response(null, { status: 404 });
    return new Response(body, { status: 200 });
  };
  return { impl, calls };
}

test('asset cache downloads once and serves from disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-'));
  const { impl, calls } = fakeFetch({ 42: 'anim' });
  const cache = createAssetCache({ dir, source: 'https://example.test/v1/asset/?id=', fetchImpl: impl });
  const [a, b] = await Promise.all([cache.get(42), cache.get(42)]);
  assert.equal(a.toString(), 'anim');
  assert.equal(b.toString(), 'anim');
  assert.equal(calls.length, 1);
  assert.equal((await cache.get(42)).toString(), 'anim');
  assert.equal(calls.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, '42'), 'utf8'), 'anim');
});

test('asset cache rejects bad ids and missing assets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-'));
  const { impl, calls } = fakeFetch({});
  const cache = createAssetCache({ dir, source: 'https://example.test/v1/asset/?id=', fetchImpl: impl });
  assert.equal(await cache.get(0), null);
  assert.equal(await cache.get(-5), null);
  assert.equal(await cache.get(Number.NaN), null);
  assert.equal(calls.length, 0);
  assert.equal(await cache.get(7), null);
  assert.equal(fs.existsSync(path.join(dir, '7')), false);
});

test('a download that keeps failing is tried again, logged and counted, not remembered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-'));
  const answers = [429, 503, 200];
  const lines = [];
  const make = (fetchImpl) => createAssetCache({ dir, source: 'https://example.test/v1/asset/?id=', fetchImpl, retryMs: 1, log: (text) => lines.push(text) });
  const busy = make(async () => new Response('mesh', { status: answers.shift() }));
  assert.equal((await busy.get(9)).toString(), 'mesh');
  assert.equal(busy.failures(), 0);
  const down = make(async () => {
    throw new Error('no route');
  });
  assert.equal(await down.get(10), null);
  assert.equal(down.failures(), 1);
  assert.match(lines[0], /asset 10 could not be downloaded: no route/);
});

test('Roblox addresses inside places and scripts become this site’s own', () => {
  const xml = '<roblox><Item class="MeshPart"><Content name="MeshId"><url>http://www.roblox.com/asset/?id=12</url></Content><ProtectedString name="Source"><![CDATA[a.Image = "http://www.roblox.com/asset/?id=" .. n; b = "https://assetgame.roblox.com/asset/?id=34"]]></ProtectedString></Item></roblox>';
  const out = toEra(Buffer.from(xml)).toString();
  assert.match(out, /<url>rbxassetid:\/\/12<\/url>/);
  assert.match(out, /a\.Image = "rbxassetid:\/\/" \.\. n; b = "rbxassetid:\/\/34"/);
});
