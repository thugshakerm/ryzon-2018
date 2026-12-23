import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { allowed, parseAllow } from '../src/sockrelay.js';

test('the default relay rules reach the site behind a proxy and only the game ports', () => {
  const config = loadConfig({ PORT: '8080', PUBLIC_PORT: '443', SITE_SCHEME: 'https', SITE_DOMAIN: 'example.test', GAME_ADDRESS: '203.0.113.9', GAME_PORTS: '6000-6010' });
  const rules = parseAllow(config.relayAllow);
  assert.equal(config.portSuffix, '');
  for (const port of [80, 443, 8080]) assert.ok(allowed(rules, 'tcp', 'assetgame.example.test', port));
  assert.ok(allowed(rules, 'udp', '203.0.113.9', 6005));
  assert.ok(!allowed(rules, 'udp', '203.0.113.9', 6011));
  assert.ok(!allowed(rules, 'tcp', 'assetgame.example.test', 22));
  assert.ok(!allowed(rules, 'tcp', '127.0.0.1', 80));
});

test('a custom relay list replaces the default', () => {
  assert.equal(loadConfig({ RELAY_ALLOW: 'udp:10.0.0.1:1' }).relayAllow, 'udp:10.0.0.1:1');
});
