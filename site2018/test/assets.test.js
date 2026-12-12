import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
