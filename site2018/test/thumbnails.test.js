import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createThumbnailRoutes, createThumbnails, nearest } from '../src/thumbnails.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 1)]);
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));

function fakeRcc(result = `<ns1:value>${PNG.toString('base64')}</ns1:value>`) {
  const jobs = [];
  const closed = [];
  return { jobs, closed, openJob: async (job) => (jobs.push(JSON.parse(job.script)), result), closeJob: async (id) => void closed.push(id) };
}

function setup(rcc, look = { n: 1 }, fetchImpl) {
  return createThumbnails({ dir: temp(), rcc, avatars: { forGame: () => look }, domain: 'a.test', apiOrigin: 'http://api.a.test', wwwOrigin: 'http://www.a.test', placesDir: temp(), fetchImpl });
}

test('an avatar is rendered once per look and size, and its job is closed', async () => {
  const rcc = fakeRcc();
  const look = { n: 1 };
  const t = setup(rcc, look);
  const [a, b] = await Promise.all([t.avatar(5, 100), t.avatar(5, 100)]);
  assert.ok(a.equals(PNG) && b.equals(PNG));
  await t.avatar(5, 100, true);
  assert.deepEqual(rcc.jobs.map((j) => j.Settings.Type), ['Avatar_R15_Action', 'Closeup']);
  look.n = 2;
  await t.avatar(5, 100);
  assert.equal(rcc.jobs.length, 3);
  assert.equal(rcc.closed.length, 3);
});

test('a failed render is not cached and later ones still run', async () => {
  const rcc = fakeRcc('<nothing/>');
  const t = setup(rcc);
  assert.equal(await t.avatar(5, 100), null);
  assert.equal(await t.avatar(5, 100), null);
  assert.equal(rcc.jobs.length, 2);
});

test('asset images only come from the Roblox CDN', async () => {
  const fetchImpl = async (url) => (String(url).startsWith('https://thumbnails.') ? Response.json({ data: [{ state: 'Completed', imageUrl: 'https://evil.example/x.png' }] }) : new Response(PNG));
  assert.equal(await setup(null, {}, fetchImpl).asset(7, 100), null);
});

test('routes give JSON addresses, images and a placeholder for unknown users', async () => {
  const t = setup(fakeRcc());
  const out = [];
  const res = { writeHead: (s, h) => out.push(h['Content-Type']), end: (b) => out.push(b) };
  const placeholder = Buffer.from('grey');
  const handle = createThumbnailRoutes({ thumbnails: t, origin: (s) => `http://${s}.a.test`, placeholder, json: (r, s, b) => out.push(b), isPlace: () => false, userExists: (id) => id === 5 });
  const get = (p) => handle({ method: 'GET' }, res, new URL(`http://x${p}`));
  assert.ok(await get('/headshot-thumbnail/json?userId=5&width=100'));
  assert.match(out.pop().Url, /^http:\/\/www\.a\.test\/headshot-thumbnail\/image\?userId=5&width=100/);
  assert.ok(await get('/Thumbs/Avatar.ashx?userId=5&x=100'));
  assert.ok(out.pop().equals(PNG));
  assert.ok(await get('/avatar-thumbnail/image?userId=6'));
  assert.equal(out.pop(), placeholder);
  assert.equal(await get('/home'), false);
  assert.equal(nearest([1, 5], 9), 5);
});
