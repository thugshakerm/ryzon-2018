import assert from 'node:assert/strict';
import test from 'node:test';
import { createAvatars, createCatalogInfo } from '../src/avatar.js';
import { toEra, assetUri } from '../src/assetcompat.js';
import { openDb } from '../src/db.js';

const TYPES = { 1: 8, 2: 8, 3: 8, 4: 8, 5: 18, 6: 18, 7: 19, 8: 53, 9: 78 };

function setup() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (username, password_hash, birthday, gender, created_at) VALUES ('a', '', '2000-01-01', 1, '')").run();
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    const id = Number(/(\d+)\/details/.exec(url)[1]);
    if (url.includes('/bundles/')) return Response.json({ name: 'Pack', bundleType: 'AvatarAnimations', items: [{ id: 8, name: 'Run', type: 'Asset', assetType: 53 }, { id: 9, name: 'Mood', type: 'Asset', assetType: 78 }, { id: 70, type: 'UserOutfit' }] });
    return TYPES[id] ? Response.json({ Name: `Item ${id}`, AssetTypeId: TYPES[id] }) : new Response(null, { status: 404 });
  };
  const info = createCatalogInfo({ db, fetchImpl });
  return { avatars: createAvatars({ db, info }), calls: () => calls };
}

test('outfits save a look, bring it back and belong to one user', async () => {
  const { avatars } = setup();
  await avatars.wear(1, 1);
  assert.equal(avatars.createOutfit(1, '  '), false);
  assert.ok(avatars.createOutfit(1, 'Red'));
  const [{ id }] = avatars.outfits(1);
  avatars.remove(1, 1);
  assert.deepEqual(avatars.outfitForGame(id).accessoryVersionIds, [1]);
  assert.deepEqual(avatars.forGame(1).accessoryVersionIds, []);
  assert.equal(avatars.wearOutfit(2, id), false);
  assert.equal(avatars.deleteOutfit(2, id), false);
  assert.ok(avatars.wearOutfit(1, id));
  assert.deepEqual(avatars.get(1).assets.map((a) => a.id), [1]);
  assert.ok(avatars.deleteOutfit(1, id));
  assert.equal(avatars.outfitForGame(id), null);
});

test('wearing replaces same-type items, keeps three hats and drops newer asset types', async () => {
  const { avatars, calls } = setup();
  assert.deepEqual(await avatars.setWearing(1, [1, 2, 3, 5, 9, 99]), [9, 99]);
  assert.ok(await avatars.wear(1, 4));
  assert.ok(await avatars.wear(1, 6));
  assert.deepEqual(avatars.get(1).assets.map((a) => a.id), [2, 3, 4, 6]);
  assert.equal(await avatars.wear(1, 9), false);
  const before = calls();
  await avatars.wear(1, 4);
  assert.equal(calls(), before);
});

test('item details are asked for again when Roblox is busy', async () => {
  let calls = 0;
  const fetchImpl = async () => (++calls < 3 ? new Response(null, { status: 429 }) : Response.json({ Name: 'Sword', AssetTypeId: 19 }));
  const info = createCatalogInfo({ db: openDb(':memory:'), fetchImpl, delay: 1 });
  assert.deepEqual(await info.asset(7), { id: 7, name: 'Sword', type: 19 });
  assert.equal(calls, 3);
});

test('animation packs and gear reach the game only where they belong', async () => {
  const { avatars } = setup();
  assert.ok(await avatars.wearBundle(1, 43));
  await avatars.wear(1, 7);
  await avatars.wear(1, 5);
  const r15 = avatars.forGame(1);
  assert.equal(r15.resolvedAvatarType, 'R15');
  assert.deepEqual(r15.animationAssetIds, { run: 8 });
  assert.deepEqual(r15.accessoryVersionIds, [5]);
  assert.deepEqual(r15.equippedGearVersionIds, [7]);
  const r6 = avatars.forGame(1, 'MorphToR6');
  assert.equal(r6.resolvedAvatarType, 'R6');
  assert.deepEqual(r6.animationAssetIds, {});
});

test('scales are clamped and bad colors, scales and types are refused', () => {
  const { avatars } = setup();
  assert.ok(avatars.setScales(1, { height: 9, width: 0, head: 1, proportion: 0.5, bodyType: 1 }));
  assert.deepEqual(avatars.describe(1).scales, { height: 1.05, width: 0.7, head: 1, proportion: 0.5, bodyType: 1, depth: 0.85 });
  assert.equal(avatars.setScales(1, { height: 'x' }), false);
  assert.equal(avatars.setColors(1, { headColorId: 24 }), false);
  assert.equal(avatars.setType(1, 'R7'), false);
});

test('newer meshes become version 2 with only their most detailed level', () => {
  const head = Buffer.alloc(24);
  head.writeUInt16LE(24, 0);
  head.writeUInt32LE(3, 4);
  head.writeUInt32LE(2, 8);
  head.writeUInt16LE(3, 12);
  const vertices = Buffer.alloc(120, 7);
  const faces = Buffer.alloc(24);
  const lods = Buffer.alloc(12);
  lods.writeUInt32LE(1, 4);
  lods.writeUInt32LE(2, 8);
  const out = toEra(Buffer.concat([Buffer.from('version 4.00\n'), head, vertices, faces, lods]));
  assert.equal(out.toString('latin1', 0, 13), 'version 2.00\n');
  assert.equal(out.readUInt32LE(17), 3);
  assert.equal(out.readUInt32LE(21), 1);
  assert.equal(out.length, 13 + 12 + 120 + 12);
  assert.ok(out.subarray(25, 145).equals(vertices));
});

test('Roblox asset addresses become rbxassetid and others stay', () => {
  assert.equal(assetUri('https://assetdelivery.roblox.com/v1/asset/?id=12'), 'rbxassetid://12');
  assert.equal(assetUri('http://www.roblox.com//asset/?id=12'), 'rbxassetid://12');
  assert.equal(assetUri('https://example.com/asset/?id=12'), 'https://example.com/asset/?id=12');
});
