import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createChat, createChatRoutes } from '../src/chat.js';
import { openDb } from '../src/db.js';
import { createSocial } from '../src/gameservices.js';
import { countModel, createMessages } from '../src/messages.js';
import { createReportPages } from '../src/reports.js';
import { createSite } from '../src/rewrite.js';
import { createSettings } from '../src/settings.js';

const NAMES = { 1: 'Ann', 2: 'Bob', 3: 'Cat', 4: 'Dan' };

function setup() {
  const db = openDb(':memory:');
  for (const [id, name] of Object.entries(NAMES)) db.prepare("INSERT INTO users (id, username, password_hash, birthday, gender, created_at) VALUES (?, ?, 'x', '2000-01-01', 1, '2018-01-01')").run(id, name);
  let clock = 1000;
  const heard = [];
  const publish = (userId, namespace, detail) => heard.push({ userId, namespace, ...detail });
  const social = createSocial(db, () => clock, (type, a, b) => heard.push({ type, a, b }));
  const befriend = (a, b) => {
    social.request(a, b);
    social.request(b, a);
  };
  befriend(1, 2);
  befriend(1, 3);
  const blocks = new Set();
  const at = new Map();
  let chat = null;
  const settings = createSettings({ db, social, blocked: () => false, changed: (userId, name) => name === 'app-chat-privacy' && chat.privacyChanged(userId) });
  const games = { presence: (id) => ({ online: true, type: 1, placeId: null, jobId: null, name: '', ...at.get(id) }) };
  const filter = (text) => text.replace(/darn/g, '####');
  chat = createChat({ db, now: () => clock, social, settings, blocked: (a, b) => blocks.has(`${a}-${b}`) || blocks.has(`${b}-${a}`), filter, games, publish });
  const told = (userId, type) => heard.filter((h) => h.userId === userId && h.Type === type).length;
  return { db, chat, social, settings, blocks, games, at, heard, told, tick: (ms) => (clock += ms) };
}

test('friends can chat, and nobody else', () => {
  const { chat, settings, blocks, social, told } = setup();
  assert.equal(chat.oneToOne(1, 4), null);
  assert.equal(chat.oneToOne(1, 1), null);
  const { id } = chat.oneToOne(1, 2);
  assert.equal(chat.oneToOne(2, 1).id, id);
  assert.equal(chat.conversations(2, 1, 30)[0].title, 'Ann');
  assert.equal(chat.send(1, id, ' hi <b>Bob</b> ').resultType, 'Success');
  assert.equal(told(2, 'NewMessage'), 1);
  assert.equal(chat.unreadCount(2), 1);
  assert.equal(chat.unreadCount(1), 0);
  const [message] = chat.messages(2, id, Number.MAX_SAFE_INTEGER, 10);
  assert.equal(message.content, 'hi <b>Bob</b>');
  assert.equal(message.read, false);
  assert.ok(chat.read(2, id, Number.MAX_SAFE_INTEGER));
  assert.equal(chat.unreadCount(2), 0);
  chat.send(1, id, 'still counted');
  assert.equal(chat.unreadCount(2), 1);
  assert.equal(chat.messages(3, id, Number.MAX_SAFE_INTEGER, 10), null);
  assert.equal(chat.send(3, id, 'let me in').status, 403);
  settings.set(2, 'app-chat-privacy', 'NoOne');
  assert.equal(told(2, 'ChatDisabled'), 1);
  assert.equal(chat.send(1, id, 'hello?').status, 403);
  settings.set(2, 'app-chat-privacy', 'Friends');
  blocks.add('2-1');
  assert.equal(chat.send(1, id, 'hello?').status, 403);
  blocks.clear();
  social.unfriend(1, 2);
  assert.equal(chat.send(1, id, 'hello?').status, 403);
  assert.deepEqual(chat.conversations(1, 1, 30), []);
});

test('messages are filtered, limited in length and slowed down', () => {
  const { chat, tick, told } = setup();
  const { id } = chat.oneToOne(1, 2);
  const sent = chat.send(1, id, 'darn it');
  assert.equal(sent.filteredForReceivers, true);
  assert.equal(chat.messages(2, id, Number.MAX_SAFE_INTEGER, 1)[0].content, '#### it');
  assert.equal(chat.messages(1, id, Number.MAX_SAFE_INTEGER, 1)[0].content, 'darn it');
  assert.equal(chat.send(1, id, 'darn').resultType, 'Moderated');
  assert.equal(chat.send(1, id, 'x'.repeat(161)).status, 400);
  assert.equal(chat.send(1, id, '   ').status, 400);
  for (let i = 0; i < 13; i++) chat.send(1, id, `${i}`);
  assert.equal(chat.send(1, id, 'one more').status, 429);
  tick(10001);
  assert.equal(chat.send(1, id, 'one more').resultType, 'Success');
  assert.ok(chat.typing(1, id, true));
  assert.equal(told(2, 'ParticipantTyping'), 1);
  assert.equal(told(1, 'ParticipantTyping'), 0);
});

test('groups are renamed, grown and left, and only their creator removes people', () => {
  const { chat, social, told } = setup();
  assert.equal(chat.group(1, [2]), null);
  assert.equal(chat.group(1, [2, 4]), null);
  const { id, title } = chat.group(1, [2, 3]);
  assert.equal(title, 'Bob, Cat');
  assert.equal(told(3, 'AddedToConversation'), 1);
  chat.send(1, id, 'before Dan');
  assert.equal(chat.rename(2, id, 'Town crew').resultType, 'Success');
  assert.equal(chat.rename(2, id, 'darn').resultType, 'Moderated');
  assert.equal(chat.find(3, [id])[0].title, 'Town crew');
  assert.equal(chat.add(1, id, [4]), false);
  social.request(2, 4);
  social.request(4, 2);
  assert.ok(chat.add(2, id, [4]));
  assert.deepEqual(chat.messages(4, id, Number.MAX_SAFE_INTEGER, 10), []);
  assert.equal(chat.remove(2, id, 3), false);
  assert.ok(chat.remove(1, id, 3));
  assert.equal(told(3, 'RemovedFromConversation'), 1);
  assert.equal(chat.find(3, [id]).length, 0);
  assert.ok(chat.remove(1, id, 1));
  assert.equal(chat.find(2, [id])[0].initiator.name, 'Bob');
  chat.remove(2, id, 2);
  chat.remove(4, id, 4);
  assert.equal(chat.find(4, [id]).length, 0);
});

test('parties invite the group and follow their leader into a game', () => {
  const { chat, at, told } = setup();
  const { id } = chat.group(1, [2, 3]);
  const party = chat.party.create(1, id, [2, 3, 4]);
  assert.equal(party.LeaderUser.Name, 'Ann');
  assert.equal(told(2, 'InvitedToParty'), 1);
  assert.equal(told(4, 'InvitedToParty'), 0);
  assert.equal(chat.party.join(4, party.Id), false);
  assert.ok(chat.party.join(2, party.Id));
  assert.equal(told(1, 'PartyUserJoined'), 1);
  at.set(1, { type: 2, placeId: 7, jobId: 'job', name: 'Town' });
  chat.party.presence(1);
  assert.equal(told(2, 'PartyJoinedGame'), 1);
  assert.equal(chat.party.current(2).GameName, 'Town');
  assert.equal(chat.party.remove(2, party.Id, 1), false);
  chat.party.leave(1, party.Id);
  assert.equal(chat.party.current(2).LeaderUser.Name, 'Bob');
  chat.remove(2, id, 2);
  assert.equal(chat.party.current(2), null);
});

test('the chat address needs a signed-in player and a token', async () => {
  const { chat, games, social } = setup();
  let token = true;
  const json = (res, status, body) => Object.assign(res, { status, body });
  const routes = createChatRoutes({
    chat, games, social, json, readBody: async (req) => req.body, headshot: (id) => `/h/${id}`, placeImage: (id) => `/p/${id}`, isUnder13: () => false, throttle: { sender: 1, receiver: 2 },
    csrfOk: (req, res) => token || (json(res, 403, {}), false),
  });
  const call = async (id, method, address, body) => {
    const res = {};
    await routes.host({ method, body }, res, new URL(address, 'http://chat.test'), id ? { id } : null);
    return res;
  };
  assert.equal((await call(null, 'GET', '/v2/get-user-conversations')).status, 401);
  const made = await call(1, 'POST', '/v2/start-one-to-one-conversation', { participantUserId: 2 });
  assert.equal(made.body.resultType, 'Success');
  const { id } = made.body.conversation;
  assert.equal((await call(3, 'GET', `/v2/get-messages?conversationId=${id}`)).status, 403);
  assert.equal((await call(1, 'POST', '/v2/send-message', { conversationId: id, message: 'hi' })).status, 200);
  assert.equal((await call(2, 'GET', '/v2/get-unread-conversation-count')).body.count, 1);
  assert.equal((await call(2, 'GET', '/v1.0/party/get-current')).body, null);
  assert.equal((await call(2, 'POST', '/v2/nothing', {})).status, 404);
  token = false;
  assert.equal((await call(1, 'POST', '/v2/send-message', { conversationId: id, message: 'hi' })).status, 403);
  const page = (address) => {
    const res = {};
    const url = new URL(address, 'http://www.test');
    return routes.site({ method: 'GET' }, res, url, url.pathname.toLowerCase(), { id: 1, username: 'Ann' }) ? res.body : null;
  };
  assert.deepEqual(page('/friends/list').Friends.map((f) => f.Username).sort(), ['Bob', 'Cat']);
  assert.equal(page('/chat/data').IsChatDisabledByPrivacySetting, false);
  assert.equal(page('/thumbnail/place?placeId=7').Url, '/p/7');
  assert.equal(page('/home'), null);
});

test('friend changes and new messages reach open pages', () => {
  const { db, social, heard } = setup();
  assert.deepEqual(heard.slice(0, 2).map((h) => h.type), ['FriendshipRequested', 'FriendshipCreated']);
  heard.length = 0;
  social.request(3, 4);
  social.request(3, 4);
  social.decline(4, 3);
  social.block(2, 1);
  assert.deepEqual(heard.map((h) => h.type), ['FriendshipRequested', 'FriendshipDeclined', 'FriendshipDestroyed']);
  const arrived = [];
  const messages = createMessages({ db, now: () => 5, onMessage: (id) => arrived.push(id) });
  assert.equal(messages.send(1, { to: 2, subject: 'Hi', body: 'Hello' }), null);
  assert.ok(messages.send(1, { to: 2, subject: '', body: 'Hello' }));
  assert.deepEqual(arrived, [2]);
  assert.deepEqual(countModel('/m', messages.unread(2)), { Url: '/m', TotalCount: 1, DiaplayCount: '1' });
});

test('a chat report carries the conversation the reporter is in', async () => {
  const { chat } = setup();
  const { id } = chat.oneToOne(1, 2);
  chat.send(2, id, 'something mean');
  const saved = [];
  const handle = createReportPages({
    reports: { add: (...row) => saved.push(row) }, page: () => '', html: () => {}, json: (res, status, body) => Object.assign(res, { status, body }), csrfOk: () => true, version: '1',
    form: async () => new URLSearchParams({ reason: '1', comment: 'look' }), subject: () => ({ name: 'Bob', url: '/users/2/profile' }), transcript: (userId, conversation) => chat.transcript(userId, conversation),
  });
  const send = (me) => handle({ method: 'POST' }, new EventEmitter(), '/abusereport/chat', { id: me }, new Map([['id', '2'], ['conversationid', String(id)]]));
  await send(1);
  assert.match(saved[0][4], /^look\n\nChat:\nBob: something mean$/);
  await send(3);
  assert.equal(saved[1][4], 'look');
});

test('the chat scripts use this site\'s address and show a party\'s game', () => {
  const site = createSite({ domain: 'ryzon.test', scheme: 'http', portSuffix: ':8080' });
  const out = site.rewrite('var h="https://chat."+s.domain,l=1;ng-show=dialogLayout.isGameBannerEnabled');
  assert.equal(out, 'var h=s.chatdomain,l=1;ng-show=(dialogLayout.bannerType===1)');
});
