import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createJoinKeys } from '../src/joinkeys.js';

test('join keys are created once and sign scripts the way the client checks them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
  const a = createJoinKeys(dir);
  const b = createJoinKeys(dir);
  assert.deepEqual(a.publicKeys, b.publicKeys);
  assert.equal(a.publicKeys[0].length, 271);
  assert.equal(a.publicKeys[1].length, 450);
  for (const [name, hash, key] of [['rbxsig', 'sha1', a.publicKeys[0]], ['rbxsig2', 'sha256', a.publicKeys[1]]]) {
    const out = a.sign('{"a":1}', name);
    const m = out.match(/^--(rbxsig2?)%([^%]+)%(\r\n[\s\S]*)$/);
    assert.equal(m[1], name);
    assert.equal(m[3], '\r\n{"a":1}');
    assert.ok(createVerify(hash).update(m[3]).verify(key, m[2], 'base64'));
  }
});
