import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createEconomy } from '../src/economy.js';
import { createUpgrades } from '../src/upgrades.js';

const templates = fileURLToPath(new URL('../vendor/templates/pages/', import.meta.url));
const load = (name) => JSON.parse(fs.readFileSync(`${templates}${name}.json`, 'utf8'));
const built = fs.existsSync(`${templates}payment.json`);

function setup(membership = 0) {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, robux INTEGER NOT NULL DEFAULT 0); INSERT INTO users VALUES (1, 'Ann', 0)");
  const economy = createEconomy({ db, now: () => 1e12, membership });
  const pages = built ? { robux2019: load('robux2019'), membership: load('membership'), payment: load('payment') } : { robux2019: { content: '' }, membership: { content: '' }, payment: { content: '' } };
  let allowed = true;
  const handle = createUpgrades({
    templates: { pages }, economy, page: (req, user, info, content) => content, html: (res, status, body) => Object.assign(res, { status, body }), json: (res, status, body) => Object.assign(res, { status, body }),
    csrfOk: () => allowed, form: async (req) => new URLSearchParams(req.body), version: '1', count: (n) => n.toLocaleString('en-US'), cdn: () => 'http://images.test', now: () => 1e12,
  });
  const call = async (method, address, body) => {
    const url = new URL(address, 'http://x');
    const res = {};
    const handled = await handle({ method, body }, res, url.pathname.toLowerCase(), { id: 1 }, url.searchParams);
    return { ...res, handled };
  };
  return { db, economy, call, forbid: () => { allowed = false; } };
}

test('ordering Robux is free, and members get the bonus the page promises', async () => {
  const { economy, call } = setup();
  const answer = await call('POST', '/upgrades/order', { ap: 470 });
  assert.deepEqual(answer.body, { success: true, next: '/upgrades/complete?ap=470' });
  assert.equal(economy.balance(1), 400);
  await call('POST', '/upgrades/order', { ap: 470, upsell: 34 });
  assert.equal(economy.membershipOf(1), 2);
  assert.equal(economy.balance(1), 400 + 440 + 100);
  assert.equal(economy.history(1, 'currency', 5, 0).total, 2);
});

test('joining, changing and cancelling Builders Club, with one signing bonus only', async () => {
  const { economy, call } = setup();
  for (const [ap, level] of [[1, 1], [28, 3], [27, 2]]) {
    await call('POST', '/upgrades/order', { ap });
    assert.equal(economy.membershipOf(1), level);
  }
  assert.equal(economy.balance(1), 100);
  economy.visit(1);
  assert.equal(economy.balance(1), 135);
  await call('POST', '/upgrades/cancel', {});
  assert.equal(economy.membershipOf(1), 0);
  await call('POST', '/upgrades/order', { ap: 1 });
  assert.equal(economy.balance(1), 135);
});

test('unknown products and forged requests change nothing', async () => {
  const { economy, call, forbid } = setup();
  for (const ap of ['', '0', '999', '__proto__', 'constructor', '470,471']) assert.equal((await call('POST', '/upgrades/order', { ap })).status, 400);
  await call('POST', '/upgrades/order', { ap: 470, upsell: 24 });
  assert.deepEqual([economy.balance(1), economy.membershipOf(1)], [400, 0]);
  forbid();
  await call('POST', '/upgrades/order', { ap: 474 });
  await call('POST', '/upgrades/cancel', {});
  assert.equal(economy.balance(1), 400);
  assert.equal((await call('GET', '/upgrades/paymentmethods?ap=1234')).handled, false);
});

test('every button leads to an order page and nothing asks for payment details', { skip: !built }, async () => {
  const { call } = setup();
  const robux = (await call('GET', '/upgrades/robux')).body;
  const club = (await call('GET', '/premium/membership')).body;
  const orders = [...robux.matchAll(/href="(\/upgrades\/paymentmethods\?ap=\d+)"/g)].map((m) => m[1]);
  const plans = [...club.matchAll(/data-pid=(\d+)/g)].map((m) => `/upgrades/purchase?ap=${m[1]}`);
  assert.deepEqual([orders.length, plans.length], [5, 6]);
  for (const address of [...orders, ...plans]) {
    const page = (await call('GET', address)).body;
    assert.match(page, /Submit Order/);
    assert.doesNotMatch(page, /\$\d|card number|creditCard|@@/i);
  }
  await call('POST', '/upgrades/order', { ap: 1 });
  assert.match((await call('GET', '/premium/membership')).body, /Current<\/span>[\s\S]*|Cancel Membership/);
  assert.match((await call('GET', '/upgrades/robux')).body, /You get <span class=robux-bonus>/);
});
