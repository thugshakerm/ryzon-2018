import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sitePath } from '../web/app.js';
import test from 'node:test';
import { fillScript, findScript, installScript, openScript, sealScript, xxhash32 } from '../host/scripts.mjs';
import { createDevices, listDevices } from '../web/devices.js';
import { createSavedSettings } from '../web/saved.js';
import { audioPacket, levelOf, loudness, readPacket } from '../web/voice.js';

const file = (name) => new Uint8Array(readFileSync(new URL(`../web/${name}`, import.meta.url)));
const text = (bytes) => Buffer.from(bytes).toString('latin1');

test('xxhash32 matches the published values', () => {
  assert.equal(xxhash32(new Uint8Array(0), 0), 0x02cc5d05);
  assert.equal(xxhash32(new TextEncoder().encode('abc'), 0), 0x32d153ff);
  assert.equal(xxhash32(new TextEncoder().encode('Nobody inspects the spammish repetition'), 0), 0xe2293b2f);
});

test('core scripts open and seal to the same bytes', () => {
  for (const name of ['VoiceChat.rsb', 'SavedSettings.rsb']) {
    const code = file(name);
    const plain = openScript(code);
    assert.equal(text(plain.subarray(0, 4)), 'RSB1');
    assert.deepEqual(sealScript(plain), code);
  }
});

test('saved settings are written into the script without changing its size', () => {
  const code = file('SavedSettings.rsb');
  const values = '{"MasterVolume":0.3}';
  const filled = fillScript(code, 1024, values);
  assert.equal(filled.length, code.length);
  assert.ok(text(openScript(filled)).includes(values.padEnd(1024)));
  assert.equal(fillScript(code, 1024, 'x'.repeat(1025)), code);
});

test('a script takes the place of another, which moves to the spare name', () => {
  const memory = new ArrayBuffer(8192);
  const bytes = new Uint8Array(memory);
  const view = new DataView(memory);
  const base = 1024;
  const put = (at, s) => bytes.set(new TextEncoder().encode(`${s}\0`), at);
  put(base + 101, 'Nycun');
  put(base + 151, 'Orgn');
  [[200, 101, 300, 40], [212, 151, 400, 50]].forEach(([at, name, data, size]) => [base + name, base + data, size].forEach((v, i) => view.setUint32(base + at + 4 * i, v, true)));
  assert.equal(findScript(bytes, base, 1024, 'Alpha'), base + 200);
  installScript({ x: { rt_malloc_export: () => 4096 }, memory: { buffer: memory }, base, size: 1024, code: new Uint8Array([1, 2, 3]), takes: 'Alpha', spare: 'Beta' });
  assert.deepEqual([204, 208, 216, 220].map((at) => view.getUint32(base + at, true)), [4096, 3, base + 300, 40]);
  assert.deepEqual([...bytes.subarray(4096, 4099)], [1, 2, 3]);
  assert.throws(() => findScript(bytes, base, 1024, 'Gamma'), /no script named Gamma/);
});

test('game settings are kept per player', () => {
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const first = createSavedSettings(7, storage);
  assert.equal(first.text(), '{}');
  first.onNotification(JSON.stringify({ to: 'VoiceChat', op: 'ready' }));
  first.onNotification(JSON.stringify({ to: 'SavedSettings', values: '[1]' }));
  assert.equal(kept.size, 0);
  first.onNotification(JSON.stringify({ to: 'SavedSettings', values: '{"MasterVolume":0.3}' }));
  assert.equal(createSavedSettings(7, storage).text(), '{"MasterVolume":0.3}');
  assert.equal(createSavedSettings(8, storage).text(), '{}');
  kept.set('game-settings-7', 'not json');
  assert.equal(createSavedSettings(7, storage).text(), '{}');
});

test('voices fade with distance and stop at 80 studs', () => {
  assert.equal(loudness(0), 1);
  assert.equal(loudness(7), 1);
  assert.equal(loudness(14), 0.5);
  assert.ok(loudness(70) < loudness(60) && loudness(70) > 0);
  assert.equal(loudness(80), 0);
  assert.equal(levelOf(new Float32Array(0)), 0);
  assert.equal(levelOf(new Float32Array([0.5, -0.5])), 0.5);
});

test('voice packets keep their number, speaker and sound', () => {
  const sent = audioPacket(65537, { byteLength: 3, copyTo: (to) => to.set([9, 8, 7]) });
  assert.deepEqual([...sent], [1, 0, 1, 9, 8, 7]);
  const heard = new Uint8Array([1, 0, 0, 1, 44, 0, 1, 9, 8, 7]);
  const packet = readPacket(heard.buffer);
  assert.deepEqual([packet.userId, packet.sequence, [...packet.data]], ['300', 1, [9, 8, 7]]);
  assert.equal(readPacket(new Uint8Array(4).buffer), null);
});

test('only named devices are offered, and the chosen ones are remembered', async () => {
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const all = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Mic' },
    { kind: 'audioinput', deviceId: 'a', label: 'Headset (046d:0a44)' },
    { kind: 'audioinput', deviceId: 'b', label: '' },
    { kind: 'audiooutput', deviceId: 'communications', label: 'Communications - Speakers' },
    { kind: 'audiooutput', deviceId: 's', label: 'Speakers (Realtek)' },
  ];
  assert.deepEqual(listDevices(all, 'audioinput'), [{ id: '', name: 'Default' }, { id: 'a', name: 'Headset' }]);
  const media = { enumerateDevices: async () => all, addEventListener() {} };
  let seen = null;
  const make = (canSwitchOutput = true) => createDevices({ media, storage, canSwitchOutput, onList: (l) => (seen = l) });
  const first = make();
  await first.refresh();
  assert.deepEqual(seen, { Input: { names: ['Default', 'Headset'], guids: ['', 'a'], selected: 1 }, Output: { names: ['Default', 'Speakers (Realtek)'], guids: ['', 's'], selected: 1 } });
  assert.equal(first.choose('Input', 'zzz'), false);
  assert.equal(first.choose('Other', 'a'), false);
  assert.equal(first.choose('Input', 'a'), true);
  const second = make(false);
  await second.refresh();
  assert.equal(seen.Input.selected, 2);
  assert.deepEqual(seen.Output.names, ['Default']);
  all.splice(1, 1);
  await second.refresh();
  assert.deepEqual([second.current('Input'), second.preferred('Input'), seen.Input.selected], ['', 'a', 1]);
  kept.set('voice-devices', 'broken');
  assert.equal(make().preferred('Input'), '');
});

test('the app only opens pages of its own site', () => {
  const base = 'http://www.a.test/';
  assert.equal(sitePath('http://www.a.test/Friends', base), '/Friends');
  assert.equal(sitePath('http://www.a.test//users/3/profile?x=1#!/about', base), '/users/3/profile?x=1#!/about');
  assert.equal(sitePath('/catalog', base), '/catalog');
  assert.equal(sitePath('https://corp.example.com/parents/', base), '/info/parents');
  assert.equal(sitePath('https://evil.test/login', base), null);
  assert.equal(sitePath('//evil.test/login', base), null);
  assert.equal(sitePath('javascript:alert(1)', base), null);
});
