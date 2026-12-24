import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createGameReportRoute, createReportPages, createReports } from '../src/reports.js';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); INSERT INTO users VALUES (1, 'Ann'), (2, 'Bob')");
  return createReports({ db, now: () => 5000 });
}

test('a web report needs a category and a real target, and is limited', async () => {
  const reports = setup();
  let out;
  const handle = createReportPages({ reports, json: (res, status, body) => (out = { status, ...body }), form: async (req) => new URLSearchParams(req.form), csrfOk: () => true, subject: (kind, id) => (id === 2 ? { name: 'Bob', url: '/u' } : null) });
  const send = (id, form) => handle({ method: 'POST', form }, {}, '/abusereport/userprofile', { id: 1 }, new Map([['id', String(id)]]));
  assert.equal(await send(9, { reason: '1' }), false);
  await send(2, { reason: '' });
  assert.equal(out.status, 400);
  await send(2, { reason: '99' });
  assert.equal(out.status, 400);
  for (let i = 0; i < 20; i++) await send(2, { reason: '0', comment: 'x' });
  assert.equal(out.status, 200);
  await send(2, { reason: '0' });
  assert.equal(out.status, 429);
  assert.equal(reports.list().length, 20);
  assert.equal(reports.list()[0].reporter, 'Ann');
});

test('in-game reports are only taken from game servers', async () => {
  const reports = setup();
  const res = { writeHead: (s) => (res.status = s), end() {} };
  const handle = createGameReportRoute({ reports, fromServer: (req) => req.server, readBody: async (req) => req.xml, userExists: (id) => id <= 2 });
  const xml = '<report userID="1" placeID="7"><comment>AbuserID:2;Swearing;hi</comment></report>';
  await handle({ method: 'POST', xml }, res, '/abusereport/ingamechathandler.ashx');
  assert.equal(res.status, 403);
  await handle({ method: 'POST', xml, server: true }, res, '/abusereport/ingamechathandler.ashx');
  assert.equal(res.status, 200);
  assert.deepEqual([reports.list()[0].reporter, reports.list()[0].target_id], ['Ann', 2]);
});

test('group wall posts, shouts and roles can be reported, and the text is kept', async () => {
  const reports = setup();
  const seen = [];
  const handle = createReportPages({
    reports, json: () => {}, form: async (req) => new URLSearchParams(req.form), csrfOk: () => true,
    subject: (kind, id) => (seen.push(kind), id === 4 ? { name: 'Bob', url: '/users/2/profile', text: 'rude words' } : null),
  });
  for (const kind of ['groupwallpost', 'groupstatus', 'grouproleset']) assert.equal(await handle({ method: 'POST', form: { reason: '0', comment: 'look' } }, {}, `/abusereport/${kind}`, { id: 1 }, new Map([['id', '4']])), true);
  assert.deepEqual(seen, ['groupwallpost', 'groupstatus', 'grouproleset']);
  assert.equal(reports.list()[0].comment, 'look\n\nReported text:\nrude words');
});
