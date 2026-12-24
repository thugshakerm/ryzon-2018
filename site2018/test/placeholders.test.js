import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPlaceholders } from '../src/placeholders.js';

const browser = { headers: { 'user-agent': 'Mozilla/5.0' } };

test('a missing picture is the original placeholder at the size the page asked for', () => {
  const vendorDir = mkdtempSync(path.join(tmpdir(), 'placeholders-'));
  const dir = path.join(vendorDir, 'cdn', 'static.rbxcdn.com', 'images', 'Games');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'placeholder-game-icon.svg'), '<svg/>');
  const png = Buffer.from('png');
  const placeholder = createPlaceholders({ vendorDir, png });
  const wide = placeholder(browser, 'game', 576, 324);
  assert.equal(wide.type, 'image/svg+xml');
  assert.match(String(wide.body), /width="576" height="324"/);
  assert.match(String(wide.body), /x="126" y="0" width="324" height="324"/);
  assert.equal(placeholder({ headers: { 'user-agent': 'Roblox/WinInet' } }, 'game', 576, 324).body, png);
  assert.equal(placeholder(browser, 'avatar', 150, 150).body, png);
});
