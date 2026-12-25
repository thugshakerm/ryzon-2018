import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { toEra } from '../src/assetcompat.js';
import { baseplate, placeData } from '../src/baseplate.js';
import { placeForEra } from '../src/game.js';
import { tarMember } from '../tools/fetch.mjs';

test('the default place is the one Studio made', () => {
  const text = baseplate().toString('utf8');
  assert.match(text, /<string name="Name">Baseplate<\/string>/);
  assert.match(text, /<X>512<\/X>\s*<Y>20<\/Y>\s*<Z>512<\/Z>/);
  assert.equal(text.includes('SpawnLocation'), false);
  assert.equal(text.includes('LocalScript'), false);
});

test('an untouched handmade place is served as the original, and a changed one is left alone', () => {
  const shipped = new URL('../game/places/1.rbxlx', import.meta.url);
  assert.deepEqual(placeData(shipped), baseplate());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
  const changed = Buffer.concat([fs.readFileSync(shipped), Buffer.from('\n')]);
  fs.writeFileSync(path.join(dir, '4.rbxlx'), changed);
  assert.deepEqual(placeForEra(dir, 4), changed);
  fs.copyFileSync(shipped, path.join(dir, '5.rbxlx'));
  fs.writeFileSync(path.join(dir, '5.rbxl'), 'a real game');
  fs.writeFileSync(path.join(dir, '4.rbxl'), 'an older file');
  assert.equal(placeForEra(dir, 5).toString(), 'a real game');
  assert.deepEqual(placeForEra(dir, 4), changed);
  assert.equal(placeForEra(dir, 6), null);
  fs.rmSync(dir, { recursive: true });
});

test('a place that cannot be converted says why', () => {
  const head = Buffer.alloc(18);
  const data = Buffer.from('KLUv/SAFKQAAaGVsbG8=', 'base64');
  const chunk = Buffer.alloc(16);
  chunk.write('META', 0);
  chunk.writeUInt32LE(data.length, 4);
  chunk.writeUInt32LE(5, 8);
  const broken = Buffer.concat([Buffer.from('<roblox!\x89\xff\r\n\x1a\n', 'latin1'), head, chunk, data.subarray(0, -3)]);
  let reason = null;
  assert.equal(toEra(broken, (err) => { reason = err; }), broken);
  assert.ok(reason);
});

test('a file is read out of a package', () => {
  const head = Buffer.alloc(512);
  head.write('a/b.txt', 0);
  head.write('00000000005', 124);
  const body = Buffer.alloc(512);
  body.write('hello');
  assert.equal(tarMember(Buffer.concat([head, body, Buffer.alloc(1024)]), 'a/b.txt').toString(), 'hello');
  assert.throws(() => tarMember(Buffer.alloc(1024), 'a'));
});
