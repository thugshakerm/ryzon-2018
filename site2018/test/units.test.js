import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { isUnder13, parseBirthday, robuxText } from '../src/app.js';
import { passwordValid, usernameValid } from '../src/auth.js';
import { parseFrames } from '../src/realtime.js';
import { cdnOriginHost, createSite } from '../src/rewrite.js';
import { zipMember } from '../tools/fetch.mjs';

const site = createSite({ domain: 'example.test', cdnDomain: 'cdn.example.test', scheme: 'https', portSuffix: '' });

test('rewrites CDN hosts to the mirror and keeps the exact path', () => {
  assert.equal(
    site.rewrite('<link href=https://static.rbxcdn.com/css/leanbase___0123456789abcdef0123456789abcdef_m.css/fetch>'),
    '<link href=https://static.cdn.example.test/css/leanbase___0123456789abcdef0123456789abcdef_m.css/fetch>',
  );
  assert.equal(site.rewrite('src=https://js.rbxcdn.com/abc.js.gzip'), 'src=https://js.cdn.example.test/abc.js.gzip');
  assert.equal(site.rewrite('src=//ajax.aspnetcdn.com/ajax/jQuery/jquery-1.11.1.min.js'), 'src=//ajax.cdn.example.test/ajax/jQuery/jquery-1.11.1.min.js');
  assert.equal(site.rewrite('"https:\\/\\/images.rbxcdn.com\\/x.png"'), '"https:\\/\\/images.cdn.example.test\\/x.png"');
});

test('rewrites roblox.com hosts and keeps external ones', () => {
  assert.equal(site.rewrite('https://web.roblox.com/home'), 'https://www.example.test/home');
  assert.equal(site.rewrite('https://auth.roblox.com/v1/login'), 'https://auth.example.test/v1/login');
  assert.equal(site.rewrite('https://blog.roblox.com/'), 'https://blog.roblox.com/');
  assert.equal(site.rewrite('domain:"roblox.com"'), 'domain:"example.test"');
});

test('maps mirror subdomains back to their CDN hosts', () => {
  assert.equal(cdnOriginHost('static'), 'static.rbxcdn.com');
  assert.equal(cdnOriginHost('ajax'), 'ajax.aspnetcdn.com');
  assert.equal(cdnOriginHost('a.b'), null);
  assert.equal(site.cdnSubdomainOf('js.cdn.example.test:8080'), 'js');
  assert.equal(site.cdnSubdomainOf('www.example.test'), null);
  assert.equal(site.isSiteOrigin('https://www.example.test'), true);
  assert.equal(site.isSiteOrigin('https://static.cdn.example.test'), false);
  assert.equal(site.isSiteOrigin('https://evil.test'), false);
});

test('parses 2018 signup birthdays', () => {
  const today = new Date(Date.UTC(2018, 11, 19));
  assert.equal(parseBirthday('5 Jan 2008', today), '2008-01-05');
  assert.equal(parseBirthday('31 Feb 2008', today), null);
  assert.equal(parseBirthday('5 Jan 2030', today), null);
  assert.equal(isUnder13('2008-01-05', today), true);
  assert.equal(isUnder13('2005-12-19', today), false);
});

test('applies the 2018 username and password rules', () => {
  assert.equal(usernameValid('Builder_man'), true);
  assert.equal(usernameValid('_builder'), false);
  assert.equal(usernameValid('a_b_c'), false);
  assert.equal(usernameValid('ab'), false);
  assert.equal(passwordValid('correcthorse', 'Builder'), true);
  assert.equal(passwordValid('short', 'Builder'), false);
  assert.equal(passwordValid('Builder123', 'Builder123'), false);
});

test('abbreviates the header Robux amount', () => {
  assert.equal(robuxText(0), '0');
  assert.equal(robuxText(9999), '9,999');
  assert.equal(robuxText(15000), '15K+');
  assert.equal(robuxText(2500000), '2M+');
});

test('reads masked client WebSocket frames', () => {
  const payload = Buffer.from('{}');
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
  const frame = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]);
  const { frames, rest } = parseFrames(Buffer.concat([frame, frame.subarray(0, 3)]));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].payload.toString(), '{}');
  assert.equal(rest.length, 3);
  assert.throws(() => parseFrames(Buffer.from([0x81, 0x02, 0x7b, 0x7d])));
});

test('extracts deflated zip members', () => {
  const name = Buffer.from('a/b.txt');
  const data = deflateRawSync(Buffer.from('hello 2018'));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  const zip = Buffer.concat([local, name, data, central, name, end]);
  assert.equal(zipMember(zip, 'a/b.txt').toString(), 'hello 2018');
  assert.throws(() => zipMember(zip, 'missing'));
});
