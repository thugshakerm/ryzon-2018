import assert from 'node:assert/strict';
import test from 'node:test';
import { rename } from '../src/brand.js';

test('renames what people read and leaves the page code alone', () => {
  assert.equal(rename('<title>Games - Roblox</title><p>Welcome to Roblox. Play!</p>'), '<title>Games - Ryzon</title><p>Welcome to Ryzon. Play!</p>');
  assert.equal(rename('dedicated Robloxians'), 'dedicated Ryzonians');
  assert.equal(rename('Remember, ROBLOX staff'), 'Remember, RYZON staff');
  for (const code of ['var Roblox=Roblox||{};Roblox.Lang={}', 'typeof Roblox=="undefined"&&(Roblox={}),Roblox.X=1', 'if(typeof(Roblox)==="undefined"){}', 'b(Roblox,l)', '}(Roblox)', '.attr("class","Roblox")', '"Label.StartingRoblox"', 'https://www.roblox.com/Roblox.js']) assert.equal(rename(code), code);
});

test('never claims Roblox trademarks and keeps the names of real Roblox products', () => {
  assert.equal(rename('&#169;2018 Roblox Corporation. Roblox, the Roblox logo, Robux, Bloxy, and Powering Imagination are among our registered and unregistered trademarks in the U.S. and other countries.</p>'), '&#169;2018 Ryzon. Not affiliated with Roblox Corporation.</p>');
  assert.equal(rename('title="Roblox on App Store"'), 'title="Roblox on App Store"');
  assert.equal(rename('content="Roblox Corporation"'), 'content="Ryzon"');
  assert.equal(rename('run RobloxPlayer.exe'), 'run RyzonPlayer.exe');
});
