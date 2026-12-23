import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { X509Certificate } from 'node:crypto';
import { loadRelayTls } from '../src/relaytls.js';

test('the relay certificate is kept until it no longer covers the hosts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaytls-'));
  const first = loadRelayTls({ dir, domain: 'one.test' }).certPem;
  assert.equal(loadRelayTls({ dir, domain: 'one.test' }).certPem, first);
  const moved = loadRelayTls({ dir, domain: 'two.test' }).certPem;
  assert.notEqual(moved, first);
  assert.ok(new X509Certificate(moved).checkHost('assetgame.roblox.com'));
});
