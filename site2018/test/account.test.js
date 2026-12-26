import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from '../src/auth.js';
import { PACKAGE_BASE, createAvatars } from '../src/avatar.js';
import { createCollections } from '../src/collection.js';
import { openDb } from '../src/db.js';
import { createMarket } from '../src/market.js';
import { createMessagePages, createMessages } from '../src/messages.js';
import { createSocial } from '../src/gameservices.js';
import { ageOn, createSettings, createSettingsPages } from '../src/settings.js';

const NOW = Date.UTC(2018, 11, 20);
const wardrobe = { assets: [{ id: 10, name: 'Red Cap', type: 8 }], bundles: [{ id: 5, name: 'Knight', kind: 'BodyParts', items: [21] }] };
const info = { asset: async (id) => (id === 10 ? { id, name: 'Red Cap', type: 8 } : null), bundle: async () => ({ items: [{ id: 21, name: 'Knight Torso', type: 27 }] }) };

function setup() {
  const db = openDb(':memory:');
  for (const id of [7, 8]) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, `user${id}`);
  createSocial(db, () => NOW);
  const friends = new Set();
  const social = { isFriend: (a, b) => friends.has(`${a}-${b}`), isFollowing: () => false };
  const json = (res, status, body) => Object.assign(res, { status, body });
  const common = { db, now: () => NOW, json, csrfOk: () => true, form: async (req) => new URLSearchParams(req.form), page: () => '', html: () => {} };
  const settings = createSettings({ db, social, blocked: () => false });
  const run = (handler, id) => async (method, path, form) => {
    const url = new URL(path, 'http://www.test');
    const res = {};
    const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
    return (await handler({ method, form }, res, url.pathname.toLowerCase(), { id, username: `user${id}`, robux: 0 }, params)) ? res : null;
  };
  return { db, friends, settings, common, run };
}

test('ages count birthdays', () => {
  assert.equal(ageOn('2005-12-20', NOW), 13);
  assert.equal(ageOn('2005-12-21', NOW), 12);
});

test('voice chat is off until a player of 13 or older turns it on', async () => {
  const { db, settings, common, run } = setup();
  const call = run(createSettingsPages({ ...common, settings, templates: {}, site: { origin: (s) => s }, token: () => 't' }), 7);
  const set = async (value) => (await call('POST', '/account/settings/voice-chat', { voicechatenabled: value })).status;
  const born = db.prepare('UPDATE users SET birthday = ? WHERE id = 7');
  born.run('2005-12-20');
  assert.deepEqual((await call('GET', '/account/settings/voice-chat')).body, { VoiceChatEnabled: 'false' });
  assert.equal(settings.canUseVoice(7, NOW), false);
  assert.equal(await set('yes'), 400);
  assert.equal(await set('true'), 200);
  assert.equal(settings.canUseVoice(7, NOW), true);
  born.run('2005-12-21');
  assert.equal(settings.canUseVoice(7, NOW), false);
  assert.equal(await set('true'), 400);
  assert.equal(await set('false'), 200);
  assert.equal(settings.canUseVoice(99, NOW), false);
});

test('settings are validated and children cannot become older', async () => {
  const { db, settings, common, run } = setup();
  const call = run(createSettingsPages({ ...common, settings, templates: {}, site: { origin: (s) => s }, token: () => 't' }), 7);
  assert.equal((await call('POST', '/account/settings/private-message-privacy', { privatemessageprivacy: 'Everybody' })).status, 400);
  assert.equal((await call('POST', '/account/settings/private-message-privacy', { privatemessageprivacy: 'Friends' })).status, 200);
  assert.deepEqual((await call('GET', '/account/settings/private-message-privacy')).body, { PrivateMessagePrivacy: 'Friends' });
  assert.equal((await call('POST', '/account/settings/birthdate', { birthyear: 2018, birthmonth: 2, birthday: 30 })).status, 400);
  assert.equal((await call('POST', '/account/settings/birthdate', { birthyear: 2010, birthmonth: 2, birthday: 3 })).status, 200);
  assert.equal((await call('POST', '/account/settings/birthdate', { birthyear: 2000, birthmonth: 2, birthday: 3 })).status, 400);
  assert.equal(db.prepare('SELECT birthday FROM users WHERE id = 7').get().birthday, '2010-02-03');
  const links = { facebookurl: 'https://evil.example/facebook.com', socialnetworksvisibilityprivacy: 'AllUsers' };
  assert.equal((await call('POST', '/account/settings/social-networks', links)).status, 400);
  assert.equal((await call('POST', '/account/settings/social-networks', { ...links, facebookurl: 'https://www.facebook.com/ROBLOX' })).status, 200);
  assert.equal((await call('GET', '/account/settings/social-networks')).body.FacebookUrl, 'https://www.facebook.com/ROBLOX');
  assert.equal(await call('POST', '/account/settings/unknown', {}), null);
});

test('changing the password needs the current one', async () => {
  const { db, settings, common, run } = setup();
  db.prepare('UPDATE users SET password_hash = ? WHERE id = 7').run(await hashPassword('old-password-1'));
  const call = run(createSettingsPages({ ...common, settings, templates: {}, site: { origin: (s) => s }, token: () => 't' }), 7);
  const change = (oldpassword, newpassword, confirmnewpassword = newpassword) => call('POST', '/account/changepassword', { oldpassword, newpassword, confirmnewpassword }).then((r) => r.body.Success);
  assert.equal(await change('wrong', 'new-password-2'), false);
  assert.equal(await change('old-password-1', 'new-password-2', 'other'), false);
  assert.equal(await change('old-password-1', 'new-password-2'), true);
  assert.equal(await verifyPassword('new-password-2', db.prepare('SELECT password_hash AS h FROM users WHERE id = 7').get().h), true);
});

test('message bodies are escaped and privacy is respected', async () => {
  const { db, friends, settings, common, run } = setup();
  const messages = createMessages({ db, now: () => NOW });
  const pages = createMessagePages({ ...common, messages, templates: {}, image: () => 'i', profileUrl: (id) => `u${id}`, version: '1', canMessage: settings.canMessage });
  const send = (body) => run(pages, 7)('POST', '/messages/api/send-message', { subject: 'Hi', body, recipientid: 8 }).then((r) => r.body.success);
  const inbox = async (id, tab = 0) => (await run(pages, id)('GET', `/messages/api/get-messages?messageTab=${tab}&pageNumber=0`)).body;
  settings.set(8, 'private-message-privacy', 'Friends');
  assert.equal(await send('a'), false);
  friends.add('8-7');
  assert.equal(await send('one\n<img src=x>'), true);
  const [m] = (await inbox(8)).Collection;
  assert.equal(m.Body, 'one<br />&lt;img src=x&gt;');
  assert.equal((await inbox(7, 1)).TotalCollectionSize, 1);
  assert.equal((await run(pages, 99)('GET', `/messages/api/get-message/${m.Id}`)).status, 404);
  await run(pages, 8)('POST', '/messages/api/archive-messages', { messageids: String(m.Id) });
  assert.equal((await inbox(8)).TotalCollectionSize, 0);
  assert.equal((await inbox(8, 3)).TotalCollectionSize, 1);
});

test('inventory lists packages with their parts and outfits stay private', async () => {
  const { db, common, run } = setup();
  const market = createMarket({ db, now: () => NOW, wardrobe });
  const avatars = createAvatars({ db, info });
  const collections = createCollections({ ...common, info, market, games: { createdBy: () => [], favoritesOf: () => [] }, avatars, thumbnails: {}, templates: {}, www: '', itemFavorites: () => [10], picture: () => 'p', profileUrl: () => 'u' });
  market.add(7, market.find('asset', 10));
  market.add(7, market.find('bundle', 5));
  const list = async (type, kind = 'inventory') => (await run(collections.handle, 7)('GET', `/users/${kind}/list-json?userId=7&assetTypeId=${type}`)).body.Data.Items.map((i) => i.Item.AssetId);
  assert.deepEqual(await list(8), [10]);
  assert.deepEqual(await list(32), [PACKAGE_BASE + 5]);
  assert.deepEqual(await list(27), [21]);
  assert.deepEqual(await list(8, 'favorites'), [10]);
  assert.deepEqual((await collections.recent(7, 'accessories')).map((i) => i.id), [10]);
  await avatars.wear(7, 10);
  assert.equal(avatars.createOutfit(7, 'Look'), true);
  const [{ id }] = avatars.outfits(7);
  assert.equal(avatars.renameOutfit(8, id, 'Mine'), false);
  assert.equal(avatars.renameOutfit(7, id, 'New'), true);
  avatars.remove(7, 10);
  assert.equal(avatars.describeOutfit(id).assets.length, 1);
  assert.equal(avatars.replaceOutfit(7, id), true);
  assert.equal(avatars.describeOutfit(id).assets.length, 0);
  assert.equal(avatars.setScales(7, { height: 0.95, width: 0.8, head: 1 }), true);
  assert.equal(avatars.describe(7).scales.bodyType, 0);
});
