import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { createAudioBuffer, openAudioTable } from '../host/audio-table.mjs';
import { soundInfo } from '../host/duration.mjs';

function wav(seconds, rate = 22050) {
  const b = Buffer.alloc(44 + seconds * rate * 2);
  b.write('RIFF', 0); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.write('data', 36); b.writeUInt32LE(seconds * rate * 2, 40);
  return b;
}

test('durations come from WAV and MP3 data', () => {
  assert.deepEqual(soundInfo(wav(2)), { ms: 2000, frequency: 22050 });
  const frames = Buffer.concat(Array.from({ length: 100 }, () => { const f = Buffer.alloc(417); f.set([0xff, 0xfb, 0x90, 0x00]); return f; }));
  const info = soundInfo(frames);
  assert.equal(info.frequency, 44100);
  assert.ok(Math.abs(info.ms - (100 * 1152 * 1000) / 44100) < 0.01);
  assert.equal(soundInfo(Buffer.alloc(100)), null);
});

test('a sound made on one thread is there for another, and stale handles are refused', async () => {
  const buffer = createAudioBuffer();
  const table = openAudioTable(buffer);
  const sound = table.make('sound', { name: 'Loop', lengthMs: 1000, frequency: 44100 });
  const seen = await new Promise((resolve, reject) => {
    const worker = new Worker(`import('${new URL('../host/audio-table.mjs', import.meta.url)}').then(({ openAudioTable, now }) => {
      const { workerData, parentPort } = require('node:worker_threads');
      const t = openAudioTable(workerData.buffer);
      const s = t.get(workerData.sound);
      parentPort.postMessage({ name: s.name, length: s.lengthMs, channel: t.make('channel', { sound: workerData.sound, frequency: 88200, startedAt: now() - 300 }) });
    })`, { eval: true, workerData: { buffer, sound } });
    worker.on('message', resolve).on('error', reject);
  });
  assert.equal(seen.name, 'Loop');
  assert.equal(seen.length, 1000);
  const channel = table.get(seen.channel);
  assert.ok(table.position(channel) >= 600);
  channel.startedAt -= 1000;
  assert.equal(table.live(channel), false);
  channel.loop = 1;
  assert.equal(table.live(channel), true);
  assert.ok(table.position(channel) < 1000);
  table.release(sound);
  assert.equal(table.get(sound), null);
  assert.equal(table.live(channel), false);
});

test('ended channels free their slots', () => {
  const table = openAudioTable(createAudioBuffer());
  const sound = table.make('sound', { lengthMs: 1, frequency: 1 });
  for (let i = 0; i < 20000; i++) assert.ok(table.make('channel', { sound, stopped: 1 }));
  assert.ok(table.get(sound));
});

test('each loaded sound is announced once', () => {
  const table = openAudioTable(createAudioBuffer());
  const made = [1, 2].map(() => {
    const h = table.make('sound', { callback: 77 });
    table.announce();
    return h;
  });
  assert.deepEqual([table.nextLoaded(), table.nextLoaded(), table.nextLoaded()], [...made, 0]);
});
