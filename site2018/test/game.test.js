import dgram from 'node:dgram';
import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { answers, clientTicket, createGameServers, gameServerJob, loadPlace, placeForEra } from '../src/game.js';
import { createJoinKeys } from '../src/joinkeys.js';
import { envelope, openJobBody, parseFault } from '../src/rcc.js';

test('a game server job is the JSON the 0.366 RCC runs', () => {
  const job = JSON.parse(gameServerJob({ id: 'j', placeId: 7, port: 53641, baseUrl: 'ryzon18.test', address: '127.0.0.1', apiKey: 'k' }));
  assert.equal(job.Mode, 'GameServer');
  assert.equal(job.GameId, 'j');
  assert.equal(job.Settings.PlaceId, 7);
  assert.equal(job.Settings.PreferredPort, 53641);
  assert.equal(job.Settings.MachineAddress, '127.0.0.1');
});

test('OpenJobEx escapes the job and reads faults', () => {
  const body = envelope('OpenJobEx', openJobBody({ id: 'a<b', expiration: 60, name: 'n', script: '{"x":"<&>"}', args: [1, 'two', true] }));
  assert.match(body, /<id>a&lt;b<\/id>/);
  assert.match(body, /<script>\{&quot;x&quot;:&quot;&lt;&amp;&gt;&quot;\}<\/script>/);
  assert.match(body, /<type>LUA_TNUMBER<\/type><value>1<\/value>/);
  assert.match(body, /<type>LUA_TBOOLEAN<\/type><value>true<\/value>/);
  assert.equal(parseFault('<faultstring>bad</faultstring>'), 'bad');
  assert.equal(parseFault('<ok/>'), null);
});

test('jobs start once per place and report waiting until the RCC answers', async () => {
  let release;
  const opened = [];
  let closed = 0;
  const rcc = { closeAllJobs: async () => { closed++; }, openJob: (job) => { opened.push(job); return new Promise((r) => { release = r; }); } };
  const servers = createGameServers({ rcc, baseUrl: 'd', address: '127.0.0.1', apiKey: 'k', ports: [53640, 53641] });
  const a = servers.request(1);
  assert.equal(a.status, 0);
  assert.equal(servers.request(1).job, a.job);
  await new Promise((r) => setImmediate(r));
  assert.equal(closed, 1);
  assert.equal(opened.length, 1);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(servers.request(1).status, 2);
  assert.equal(servers.find(a.job.id), a.job);
  assert.equal(servers.request(2).job.port, 53641);
  assert.equal(servers.request(3).status, 6);
});

test('a game is only joinable once its server answers, and a failure is reported', async () => {
  let up = false;
  const servers = createGameServers({ rcc: { openJob: async () => {}, closeJob: async () => {} }, baseUrl: 'd', address: '127.0.0.1', apiKey: 'k', ports: [53640, 53641], ready: async () => up, readyMs: 60, readyEveryMs: 5 });
  servers.request(1);
  servers.request(2);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(servers.request(1).status, 0);
  up = true;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(servers.request(1).status, 2);
  const broken = createGameServers({ rcc: { openJob: async () => {}, closeJob: async () => {} }, baseUrl: 'd', address: '127.0.0.1', apiKey: 'k', ports: [53640, 53641], ready: async () => false, readyMs: 20, readyEveryMs: 5 });
  broken.request(1);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(broken.request(1).status, 4);
});

test('the readiness check hears a game server that is listening', async () => {
  const magic = Buffer.from('00ffff00fefefefefdfdfdfd12345678', 'hex');
  const server = dgram.createSocket('udp4');
  server.on('message', (data, from) => data.includes(magic) && server.send(Buffer.concat([Buffer.from([6]), magic]), from.port, from.address));
  await new Promise((r) => server.bind(0, '127.0.0.1', r));
  const { port } = server.address();
  assert.equal(await answers('127.0.0.1', port), true);
  await new Promise((r) => server.close(r));
  assert.equal(await answers('127.0.0.1', port), false);
});

test('places are converted for the 2018 engine and read again when they change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
  const file = path.join(dir, '4.rbxlx');
  fs.writeFileSync(file, '<roblox><url>http://www.roblox.com/asset/?id=5</url></roblox>');
  assert.match(String(placeForEra(dir, 4)), /rbxassetid:\/\/5/);
  fs.writeFileSync(file, '<roblox>changed!</roblox>');
  assert.match(String(placeForEra(dir, 4)), /changed!/);
  assert.equal(placeForEra(dir, 5), null);
});

test('client tickets are signed with the join key', () => {
  const keys = createJoinKeys(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  const t = clientTicket(keys, { userId: 5, userName: 'Bob', characterAppearanceId: 7, jobId: 'j', now: new Date(Date.UTC(2018, 11, 5, 13, 4, 9)) });
  const [ts, s1, s2, version] = t.split(';');
  assert.equal(ts, '12/5/2018 1:04:09 PM');
  assert.equal(version, '2');
  assert.ok(createVerify('sha1').update(`5\nBob\n7\nj\n${ts}`).verify(keys.publicKeys[1], s1, 'base64'));
  assert.ok(createVerify('sha1').update(`5\nj\n${ts}`).verify(keys.publicKeys[1], s2, 'base64'));
});

test('places come only from numbered files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
  fs.writeFileSync(path.join(dir, '3.rbxlx'), '<roblox/>');
  assert.equal(String(loadPlace(dir, 3)), '<roblox/>');
  assert.equal(loadPlace(dir, 4), null);
  assert.equal(loadPlace(dir, -1), null);
  assert.equal(loadPlace(dir, 1.5), null);
});
