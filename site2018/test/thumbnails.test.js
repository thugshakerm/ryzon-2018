import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MANNEQUIN_LOOK, createMannequin } from '../src/mannequin.js';
import { shardOf } from '../src/models.js';
import { decodePng, encodePng, shrinkPng } from '../src/png.js';
import { createThumbnailRoutes, createThumbnails, nearest } from '../src/thumbnails.js';

const PNG = encodePng({ width: 400, height: 400, channels: 4, data: Buffer.alloc(400 * 400 * 4, 90) });
const SMALL = shrinkPng(PNG, 4);
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));

function fakeRcc(result = `<ns1:value>${PNG.toString('base64')}</ns1:value>`) {
  const jobs = [];
  const closed = [];
  return { jobs, closed, batchJob: async (job) => (jobs.push(JSON.parse(job.script)), result), closeJob: async (id) => void closed.push(id) };
}

function setup(rcc, look = { n: 1 }, fetchImpl) {
  return createThumbnails({ dir: temp(), rcc, avatars: { forGame: () => look }, domain: 'a.test', apiOrigin: 'http://api.a.test', wwwOrigin: 'http://www.a.test', placesDir: temp(), fetchImpl });
}

test('an avatar is rendered once per look and size, and its job is closed', async () => {
  const rcc = fakeRcc();
  const look = { n: 1 };
  const t = setup(rcc, look);
  const [a, b] = await Promise.all([t.avatar(5, 100), t.avatar(5, 100)]);
  assert.ok(a.equals(SMALL) && b.equals(SMALL));
  assert.deepEqual(rcc.jobs[0].Settings.Arguments.slice(2), ['PNG', 400, 400]);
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

test('a picture drawn while files were missing is shown but not kept', async () => {
  const rcc = fakeRcc();
  let failures = 0;
  const batchJob = rcc.batchJob;
  rcc.batchJob = (job) => (failures++, batchJob(job));
  const t = createThumbnails({ dir: temp(), rcc, avatars: { forGame: () => ({}) }, domain: 'a.test', apiOrigin: 'http://api.a.test', wwwOrigin: 'http://www.a.test', placesDir: temp(), missing: () => failures });
  assert.ok((await t.avatar(5, 100)).equals(SMALL));
  rcc.batchJob = batchJob;
  await t.avatar(5, 100);
  await t.avatar(5, 100);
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
  const grey = Buffer.from('grey');
  const asked = [];
  const placeholder = (req, ...what) => (asked.push(what), { type: 'image/png', body: grey });
  const handle = createThumbnailRoutes({ thumbnails: t, origin: (s) => `http://${s}.a.test`, placeholder, json: (r, s, b) => out.push(b), isPlace: () => false, userExists: (id) => id === 5 });
  const get = (p) => handle({ method: 'GET' }, res, new URL(`http://x${p}`));
  assert.ok(await get('/headshot-thumbnail/json?userId=5&width=100'));
  assert.match(out.pop().Url, /^http:\/\/www\.a\.test\/headshot-thumbnail\/image\?userId=5&width=100/);
  assert.ok(await get('/Thumbs/Avatar.ashx?userId=5&x=100'));
  assert.ok(out.pop().equals(SMALL));
  assert.ok(await get('/avatar-thumbnail/image?userId=6'));
  assert.equal(out.pop(), grey);
  assert.equal(asked.length, 1);
  assert.equal(await get('/home'), false);
  assert.equal(nearest([1, 5], 9), 5);
});

test('a 3D avatar is split into hashed parts under the address the viewer computes', async () => {
  const b64 = (s) => Buffer.from(s).toString('base64');
  const scene = { camera: { fov: 30 }, AABB: { min: {}, max: {} }, files: { 'scene.obj': { content: b64('v 1 1 1') }, 'scene.mtl': { content: b64('newmtl a\nmap_Kd Tex.png\nmap_Ka missing.png\n') }, 'Tex.png': { content: PNG.toString('base64') } } };
  const rcc = fakeRcc(`<ns1:value>${JSON.stringify(scene).replace(/"/g, '&quot;')}</ns1:value><ns1:value>x</ns1:value>`);
  const t = setup(rcc);
  const [model] = await Promise.all([t.avatarModel(5), t.avatarModel(5)]);
  assert.equal(rcc.jobs.length, 1);
  assert.equal(rcc.jobs[0].Settings.Arguments[2], 'OBJ');
  assert.deepEqual(await t.avatarModel(5), model);
  const read = (hash) => fs.readFileSync(t.modelPart(shardOf(hash), [hash]));
  assert.ok(read(model.textures[0]).equals(PNG));
  assert.match(read(model.mtl).toString(), new RegExp(`map_Kd ${model.textures[0]}`));
  assert.doesNotMatch(read(model.mtl).toString(), /missing/);
  assert.equal(t.modelPart('t9', [model.obj]), null);
  assert.equal(t.modelPart('t1', ['..']), null);
});

test('shrinking a picture averages its pixels without darkening see-through edges', () => {
  const data = Buffer.alloc(4 * 4 * 4);
  for (const at of [0, 1, 4, 5, 2]) data.set([200, 100, 50, 255], at * 4);
  const small = decodePng(shrinkPng(encodePng({ width: 4, height: 4, channels: 4, data }), 2));
  assert.deepEqual([small.width, small.height], [2, 2]);
  assert.deepEqual([...small.data], [200, 100, 50, 255, 200, 100, 50, 64, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => decodePng(Buffer.alloc(40)), /not a PNG/);
});

test('items are drawn by the engine once, shrunk for every size, and fall back when their file is missing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-'));
  const side = 1680;
  const image = encodePng({ width: side, height: side, channels: 4, data: Buffer.alloc(side * side * 4, 200) });
  const jobs = [];
  const rcc = { batchJob: async (job) => (jobs.push(JSON.parse(job.script).Settings), `<ns1:value>${image.toString('base64')}</ns1:value>`), closeJob: async () => {} };
  const thumbs = createThumbnails({ dir, rcc, avatars: {}, domain: 'x.test', apiOrigin: 'http://api.x.test', wwwOrigin: 'http://www.x.test', assetFile: async (id) => (id === 9 ? null : Buffer.from('a')) });
  const hat = { kind: 'asset', id: 5, type: 8 };
  assert.equal(decodePng(await thumbs.item(hat, 110)).width, 110);
  assert.equal(decodePng(await thumbs.item(hat, 420)).width, 420);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].Type, 'Hat');
  assert.equal(await thumbs.item({ kind: 'asset', id: 9, type: 8 }, 110), null);
  await thumbs.item({ kind: 'bundle', id: 3, items: [5, 9, 6] }, 150);
  assert.deepEqual([jobs[1].Type, jobs[1].Arguments[0]], ['Package', 'http://www.x.test/asset/?id=5;http://www.x.test/asset/?id=6']);
  fs.rmSync(dir, { recursive: true });
});

test('animations are drawn on the mannequin and their moving view is split into parts', async () => {
  const b64 = (text) => Buffer.from(text).toString('base64');
  const files = { 'scene.obj': { content: b64('v 1 1 1') }, 'scene.mtl': { content: b64('newmtl a\nmap_Kd Old.png\n') }, texture: 'Player1Tex.png' };
  const scene = { Frames: [{ Head: {} }], Camera: { fov: 70 }, AABB: { min: {}, max: {} }, PartObjs: { Head: { files } }, Textures: { 'Player1Tex.png': { content: PNG.toString('base64') } } };
  const rcc = fakeRcc(`<ns1:value>${JSON.stringify(scene).replace(/"/g, '&quot;')}</ns1:value>`);
  const t = createThumbnails({ dir: temp(), rcc, avatars: {}, domain: 'a.test', apiOrigin: 'http://api.a.test', wwwOrigin: 'http://www.a.test', placesDir: temp(), assetFile: async () => Buffer.from('a') });
  const run = { kind: 'asset', id: 7, type: 53 };
  assert.equal(await t.animated({ kind: 'asset', id: 8, type: 8 }), null);
  const moving = await t.animated(run);
  assert.equal(rcc.jobs[0].Settings.Type, 'AnimationManifest');
  assert.match(rcc.jobs[0].Settings.Arguments[1], /userId=-1$/);
  assert.equal(moving.frames.length, 1);
  const read = (hash) => fs.readFileSync(t.modelPart(shardOf(hash), [hash])).toString();
  const head = moving.partobjs.Head.files;
  assert.equal(read(head['scene.obj'].content), 'v 1 1 1');
  assert.match(read(head['scene.mtl'].content), /map_Kd [0-9a-f]{32}/);
  await t.item(run, 110);
  assert.equal(rcc.jobs.at(-1).Settings.Type, 'AvatarAnimation');
});

test('the mannequin wears clothes served by the site', () => {
  const file = createMannequin({ dir: new URL('../reference/mannequin', import.meta.url).pathname, origin: 'http://www.x.test' });
  for (const { id, type } of MANNEQUIN_LOOK.assets.filter((a) => a.type !== 18)) {
    const [, template] = /<url>http:\/\/www\.x\.test\/asset\/\?id=(\d+)<\/url>/.exec(file(id).toString());
    assert.match(file(id).toString(), type === 11 ? /ShirtTemplate/ : /PantsTemplate/);
    const picture = decodePng(file(Number(template)));
    assert.deepEqual([picture.width, picture.height], [585, 559]);
  }
  assert.equal(file(5), null);
});
