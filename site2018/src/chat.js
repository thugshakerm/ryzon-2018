import { cleaned } from './text.js';

const ONE = 'OneToOneConversation';
const GROUP = 'MultiUserConversation';
const MAX_MESSAGE = 160;
const MAX_TITLE = 50;
const MAX_MEMBERS = 6;
const MAX_PAGE = 100;
const BURST = 15;
const BURST_MS = 10000;
const SELF_DELAY_MS = 400;
const SUCCESS = 'Success';
const MODERATED = 'Moderated';

const integer = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : fallback;
};
const clean = (value) => cleaned(String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''));

export function createChat({ db, now, social, settings, blocked, filter, games, publish }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      type       TEXT    NOT NULL,
      pair       TEXT    UNIQUE,
      title      TEXT    NOT NULL DEFAULT '',
      owner_id   INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_members (
      conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at       INTEGER NOT NULL,
      first_id        INTEGER NOT NULL DEFAULT 0,
      read_id         INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS chat_members_user ON chat_members (user_id);
    CREATE TABLE IF NOT EXISTS chat_messages (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      sender_id       INTEGER NOT NULL,
      content         TEXT    NOT NULL,
      created_at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_messages_conversation ON chat_messages (conversation_id, id);
  `);
  const q = {
    conversation: db.prepare('SELECT * FROM chat_conversations WHERE id = ?'),
    pair: db.prepare('SELECT id FROM chat_conversations WHERE pair = ?'),
    create: db.prepare('INSERT INTO chat_conversations (type, pair, title, owner_id, updated_at) VALUES (?, ?, ?, ?, ?)'),
    drop: db.prepare('DELETE FROM chat_conversations WHERE id = ?'),
    dropMessages: db.prepare('DELETE FROM chat_messages WHERE conversation_id = ?'),
    dropMembers: db.prepare('DELETE FROM chat_members WHERE conversation_id = ?'),
    title: db.prepare('UPDATE chat_conversations SET title = ? WHERE id = ?'),
    owner: db.prepare('UPDATE chat_conversations SET owner_id = ? WHERE id = ?'),
    bump: db.prepare('UPDATE chat_conversations SET updated_at = ? WHERE id = ?'),
    members: db.prepare('SELECT m.user_id AS id, u.username AS name FROM chat_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? ORDER BY m.joined_at, m.user_id'),
    member: db.prepare('SELECT * FROM chat_members WHERE conversation_id = ? AND user_id = ?'),
    join: db.prepare('INSERT INTO chat_members (conversation_id, user_id, joined_at, first_id, read_id) VALUES (?, ?, ?, ?, ?)'),
    leave: db.prepare('DELETE FROM chat_members WHERE conversation_id = ? AND user_id = ?'),
    read: db.prepare('UPDATE chat_members SET read_id = MAX(read_id, ?) WHERE conversation_id = ? AND user_id = ?'),
    mine: db.prepare('SELECT c.id FROM chat_conversations c JOIN chat_members m ON m.conversation_id = c.id WHERE m.user_id = ? ORDER BY c.updated_at DESC, c.id DESC'),
    unread: db.prepare('SELECT 1 FROM chat_messages WHERE conversation_id = ? AND id > ? AND id > ? AND sender_id <> ? LIMIT 1'),
    messages: db.prepare('SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? AND id < ? ORDER BY id DESC LIMIT ?'),
    send: db.prepare('INSERT INTO chat_messages (conversation_id, sender_id, content, created_at) VALUES (?, ?, ?, ?)'),
    last: db.prepare('SELECT MAX(id) AS id FROM chat_messages'),
    user: db.prepare('SELECT id, username FROM users WHERE id = ?'),
  };
  const sent = new Map();
  const parties = new Map();
  let nextParty = 1;

  const enabled = (userId) => settings.choice(userId, 'app-chat-privacy') !== 'NoOne';
  const mayChat = (a, b) => a !== b && social.isFriend(a, b) && !blocked(a, b) && enabled(a) && enabled(b);

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function tell(ids, type, detail) {
    for (const id of ids) publish(id, 'ChatNotifications', { Type: type, ...detail });
  }

  function view(conversationId, userId) {
    const c = q.conversation.get(conversationId);
    const me = c && q.member.get(conversationId, userId);
    if (!me) return null;
    const members = q.members.all(conversationId);
    if (c.type === ONE && !members.some((m) => mayChat(userId, m.id))) return null;
    return { c, me, members };
  }

  function shape({ c, me, members }) {
    const others = members.filter((m) => m.id !== me.user_id);
    const owner = members.find((m) => m.id === c.owner_id) ?? members[0];
    const fallback = others.map((m) => m.name).join(', ') || 'Chat Group';
    const title = c.type === ONE ? others[0].name : filter(c.title) || fallback;
    return {
      id: c.id,
      title,
      initiator: { type: 'User', targetId: owner.id, name: owner.name },
      hasUnreadMessages: Boolean(q.unread.get(c.id, me.read_id, me.first_id, me.user_id)),
      participants: members.map((m) => ({ type: 'User', targetId: m.id, name: m.name })),
      conversationType: c.type,
      conversationTitle: { titleForViewer: title, isDefaultTitle: c.type === ONE || !c.title },
      lastUpdated: new Date(c.updated_at).toISOString(),
    };
  }

  const visible = (userId) => q.mine.all(userId).map((r) => view(r.id, userId)).filter(Boolean);
  const list = (userId, page, size) => visible(userId).slice((page - 1) * size, page * size).map(shape);

  function messages({ c, me }, before, size) {
    return q.messages.all(c.id, me.first_id, before, size).map((m) => ({
      id: String(m.id),
      senderType: 'User',
      senderTargetId: m.sender_id,
      content: m.sender_id === me.user_id ? m.content : filter(m.content),
      sent: new Date(m.created_at).toISOString(),
      read: m.sender_id === me.user_id || m.id <= me.read_id,
    }));
  }

  function calm(userId) {
    const recent = (sent.get(userId) ?? []).filter((t) => t > now() - BURST_MS);
    if (recent.length >= BURST) return false;
    recent.push(now());
    sent.set(userId, recent);
    if (sent.size > 5000) for (const [id, times] of sent) if (times.at(-1) <= now() - BURST_MS) sent.delete(id);
    return true;
  }

  function start(type, owner, others, pair = null) {
    const first = type === GROUP ? q.last.get().id ?? 0 : 0;
    const id = transaction(() => {
      const made = Number(q.create.run(type, pair, '', owner, now()).lastInsertRowid);
      for (const member of [owner, ...others]) q.join.run(made, member, now(), first, first);
      return made;
    });
    tell(others, type === GROUP ? 'AddedToConversation' : 'NewConversation', { ConversationId: id });
    return id;
  }

  const api = {
    enabled,
    mayChat,
    conversations: (userId, page, size) => list(userId, page, size),
    unread: (userId, page, size) => visible(userId).map(shape).filter((c) => c.hasUnreadMessages).slice((page - 1) * size, page * size),
    unreadCount: (userId) => visible(userId).filter(({ c, me }) => q.unread.get(c.id, me.read_id, me.first_id, userId)).length,
    find: (userId, ids) => ids.map((id) => view(id, userId)).filter(Boolean).map(shape),
    messages(userId, id, before, size) {
      const v = view(id, userId);
      return v && messages(v, before, size);
    },
    transcript(userId, id, size = 10) {
      const v = view(id, userId);
      if (!v) return '';
      const names = new Map(v.members.map((m) => [m.id, m.name]));
      return q.messages.all(id, v.me.first_id, Number.MAX_SAFE_INTEGER, size).reverse().map((m) => `${names.get(m.sender_id) ?? `User ${m.sender_id}`}: ${m.content}`).join('\n');
    },
    oneToOne(userId, otherId) {
      if (!mayChat(userId, otherId)) return null;
      const pair = [userId, otherId].sort((a, b) => a - b).join(':');
      const id = q.pair.get(pair)?.id ?? start(ONE, userId, [otherId], pair);
      return shape(view(id, userId));
    },
    group(userId, ids) {
      const others = [...new Set(ids)].filter((id) => id !== userId);
      if (others.length < 2 || others.length >= MAX_MEMBERS || !others.every((id) => mayChat(userId, id))) return null;
      return shape(view(start(GROUP, userId, others), userId));
    },
    send(userId, id, text) {
      const v = view(id, userId);
      const content = clean(text);
      if (!v || !enabled(userId) || !content || content.length > MAX_MESSAGE) return { status: v && enabled(userId) ? 400 : 403 };
      if (!calm(userId)) return { status: 429 };
      const seen = filter(content);
      if (seen !== content && !/[\p{L}\p{N}]/u.test(seen)) return { resultType: MODERATED };
      const at = now();
      const messageId = transaction(() => {
        const made = Number(q.send.run(id, userId, content, at).lastInsertRowid);
        q.read.run(made, id, userId);
        q.bump.run(at, id);
        return made;
      });
      tell(v.members.map((m) => m.id).filter((m) => m !== userId), 'NewMessage', { ConversationId: id });
      setTimeout(() => tell([userId], 'NewMessageBySelf', { ConversationId: id }), SELF_DELAY_MS).unref();
      return { resultType: SUCCESS, messageId: String(messageId), sent: new Date(at).toISOString(), content, filteredForReceivers: seen !== content };
    },
    typing(userId, id, isTyping) {
      const v = view(id, userId);
      if (!v || !enabled(userId)) return false;
      tell(v.members.map((m) => m.id).filter((m) => m !== userId), 'ParticipantTyping', { ConversationId: id, ActorTargetId: userId, IsTyping: isTyping });
      return true;
    },
    read(userId, id, messageId) {
      if (!view(id, userId)) return false;
      q.read.run(Math.min(messageId, q.last.get().id ?? 0), id, userId);
      return true;
    },
    add(userId, id, ids) {
      const v = view(id, userId);
      const present = new Set(v?.members.map((m) => m.id));
      const fresh = [...new Set(ids)].filter((x) => !present.has(x));
      if (!v || v.c.type !== GROUP || !fresh.length || present.size + fresh.length > MAX_MEMBERS || !fresh.every((x) => mayChat(userId, x))) return false;
      const first = q.last.get().id ?? 0;
      transaction(() => fresh.forEach((x) => q.join.run(id, x, now(), first, first)));
      tell(fresh, 'AddedToConversation', { ConversationId: id });
      tell(present, 'ParticipantAdded', { ConversationId: id });
      return true;
    },
    remove(userId, id, target) {
      const v = view(id, userId);
      if (!v || v.c.type !== GROUP || !v.members.some((m) => m.id === target) || (target !== userId && v.c.owner_id !== userId)) return false;
      const rest = v.members.map((m) => m.id).filter((m) => m !== target);
      transaction(() => {
        q.leave.run(id, target);
        if (rest.length && v.c.owner_id === target) q.owner.run(rest[0], id);
        if (!rest.length) {
          q.dropMessages.run(id);
          q.dropMembers.run(id);
          q.drop.run(id);
        }
      });
      const party = partyOf(target);
      if (party?.conversationId === id) leaveParty(target);
      tell([target], 'RemovedFromConversation', { ConversationId: id });
      tell(rest, 'ParticipantLeft', { ConversationId: id });
      return true;
    },
    rename(userId, id, title) {
      const v = view(id, userId);
      const next = cleaned(clean(title), MAX_TITLE);
      if (!v || v.c.type !== GROUP || !next) return null;
      if (filter(next) !== next) return { resultType: MODERATED };
      q.title.run(next, id);
      tell(v.members.map((m) => m.id), 'ConversationTitleChanged', { ConversationId: id, ActorTargetId: userId });
      return { resultType: SUCCESS, conversationTitle: next };
    },
    privacyChanged(userId) {
      publish(userId, 'ChatPrivacySettingNotifications', { Type: enabled(userId) ? 'ChatEnabled' : 'ChatDisabled' });
    },
  };

  const person = (id) => ({ Id: id, Name: q.user.get(id)?.username ?? '' });
  const partyOf = (userId) => [...parties.values()].find((p) => p.members.includes(userId));
  const tellParty = (ids, type, party) => ids.forEach((id) => publish(id, 'PartyNotifications', { Type: type, PartyId: party.id }));

  function partyView(party) {
    const at = games.presence(party.leader);
    return {
      Id: party.id,
      ConversationId: party.conversationId,
      CreatorUser: person(party.creator),
      LeaderUser: person(party.leader),
      MemberUsers: party.members.map(person),
      GameId: at.jobId,
      GamePlaceId: at.placeId,
      GameName: at.placeId ? at.name : null,
    };
  }

  function partyNow(userId) {
    const party = partyOf(userId);
    if (!party) return null;
    for (const id of [...party.members]) if (!view(party.conversationId, id)) leaveParty(id);
    return party.members.includes(userId) ? party : null;
  }

  function leaveParty(userId) {
    const party = partyOf(userId);
    if (!party) return;
    party.members = party.members.filter((m) => m !== userId);
    tellParty([userId], 'ILeftParty', party);
    if (!party.members.length) {
      parties.delete(party.id);
      tellParty([...party.invited], 'PartyDeleted', party);
      return;
    }
    party.invited.add(userId);
    if (party.leader === userId) [party.leader] = party.members;
    tellParty(party.members, 'PartyUserLeft', party);
  }

  function invite(party, ids) {
    const present = new Set(q.members.all(party.conversationId).map((m) => m.id));
    const fresh = ids.filter((id) => present.has(id) && !party.members.includes(id) && !party.invited.has(id));
    fresh.forEach((id) => party.invited.add(id));
    tellParty(fresh, 'InvitedToParty', party);
  }

  api.party = {
    current: (userId) => {
      const party = partyNow(userId);
      return party ? partyView(party) : null;
    },
    invites: (userId) => [...parties.values()].filter((p) => p.invited.has(userId) && view(p.conversationId, userId)).map(partyView),
    forConversations: (userId, ids) => [...parties.values()].filter((p) => ids.includes(p.conversationId) && view(p.conversationId, userId)).map(partyView),
    create(userId, conversationId, ids) {
      if (!view(conversationId, userId) || !enabled(userId)) return null;
      const existing = [...parties.values()].find((p) => p.conversationId === conversationId);
      if (existing) {
        if (!existing.members.includes(userId)) {
          existing.invited.add(userId);
          api.party.join(userId, existing.id);
        }
        return partyView(existing);
      }
      leaveParty(userId);
      const party = { id: nextParty++, conversationId, creator: userId, leader: userId, members: [userId], invited: new Set() };
      parties.set(party.id, party);
      invite(party, ids);
      tellParty([userId], 'ICreatedParty', party);
      return partyView(party);
    },
    invite(userId, partyId, target) {
      const party = parties.get(partyId);
      if (!party?.members.includes(userId)) return false;
      invite(party, [target]);
      return true;
    },
    join(userId, partyId) {
      const party = parties.get(partyId);
      if (!party || party.members.includes(userId) || !party.invited.has(userId) || !view(party.conversationId, userId)) return false;
      leaveParty(userId);
      if (!parties.has(partyId)) return false;
      party.invited.delete(userId);
      const others = [...party.members];
      party.members.push(userId);
      tellParty([userId], 'IJoinedParty', party);
      tellParty(others, 'PartyUserJoined', party);
      return true;
    },
    leave(userId, partyId) {
      if (partyOf(userId)?.id !== partyId) return false;
      leaveParty(userId);
      return true;
    },
    remove(userId, partyId, target) {
      const party = parties.get(partyId);
      if (!party || (target !== userId && party.leader !== userId)) return false;
      if (party.members.includes(target)) leaveParty(target);
      party.invited.delete(target);
      return true;
    },
    presence(userId) {
      const party = partyNow(userId);
      if (!party) return;
      const at = games.presence(userId);
      if (!at.online) leaveParty(userId);
      else if (party.leader === userId && at.jobId !== (party.jobId ?? null)) {
        party.jobId = at.jobId;
        tellParty(party.members, at.jobId ? 'PartyJoinedGame' : 'PartyLeftGame', party);
      }
    },
  };
  return api;
}

export function createChatRoutes({ chat, games, social, json, csrfOk, readBody, headshot, placeImage, isUnder13, throttle }) {
  const denied = (res) => json(res, 403, { errors: [{ code: 0, message: 'Forbidden' }] });
  const values = (url, name) => [...url.searchParams].filter(([k]) => k.toLowerCase() === name.toLowerCase()).map(([, v]) => v);
  const ids = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_PAGE).map((v) => integer(v)).filter((v) => v > 0);
  const page = (url) => Math.max(1, integer(values(url, 'pageNumber')[0], 1));
  const size = (url, fallback = 30) => Math.min(MAX_PAGE, Math.max(1, integer(values(url, 'pageSize')[0], fallback)));
  const presence = (id) => ({ EndpointType: 'Presence', UserId: id, UserPresenceType: games.presence(id).type });

  const gets = {
    '/v2/get-user-conversations': (me, url) => chat.conversations(me, page(url), size(url)),
    '/v2/get-conversations': (me, url) => chat.find(me, ids(values(url, 'conversationIds'))),
    '/v2/get-unread-conversations': (me, url) => chat.unread(me, page(url), size(url)),
    '/v2/get-unread-conversation-count': (me) => ({ count: chat.unreadCount(me) }),
    '/v2/get-messages': (me, url) => chat.messages(me, integer(values(url, 'conversationId')[0]), integer(values(url, 'exclusiveStartMessageId')[0]) || Number.MAX_SAFE_INTEGER, size(url)),
    '/v2/multi-get-latest-messages': (me, url) => ids(values(url, 'conversationIds')).map((id) => ({ conversationId: id, chatMessages: chat.messages(me, id, Number.MAX_SAFE_INTEGER, size(url, 1)) })).filter((c) => c.chatMessages),
    '/v1.0/party/get-current': (me) => chat.party.current(me) ?? undefined,
    '/v1.0/party/get-invites': (me, url) => chat.party.invites(me).slice((page(url) - 1) * size(url), page(url) * size(url)),
    '/v1.0/party/get-parties-for-conversations': (me, url) => chat.party.forConversations(me, ids(values(url, 'conversationIds'))),
  };
  const done = (ok) => (ok ? { resultType: SUCCESS } : null);
  const party = (ok) => (ok ? { Success: true } : null);
  const posts = {
    '/v2/send-message': (me, b) => chat.send(me, integer(b.conversationId), b.message),
    '/v2/start-one-to-one-conversation': (me, b) => {
      const conversation = chat.oneToOne(me, integer(b.participantUserId ?? b.participantuserId));
      return conversation && { conversation, resultType: SUCCESS };
    },
    '/v2/start-group-conversation': (me, b) => {
      const conversation = chat.group(me, ids(b.participantUserIds));
      return conversation && { conversation, resultType: SUCCESS };
    },
    '/v2/add-to-conversation': (me, b) => (chat.add(me, integer(b.conversationId), ids(b.participantUserIds)) ? { conversationId: integer(b.conversationId), rejectedParticipants: [], resultType: SUCCESS } : null),
    '/v2/remove-from-conversation': (me, b) => (chat.remove(me, integer(b.conversationId), integer(b.participantUserId)) ? { conversationId: integer(b.conversationId), resultType: SUCCESS } : null),
    '/v2/rename-group-conversation': (me, b) => chat.rename(me, integer(b.conversationId), b.newTitle),
    '/v2/mark-as-read': (me, b) => done(chat.read(me, integer(b.conversationId), integer(b.endMessageId))),
    '/v2/mark-as-seen': () => done(true),
    '/v2/update-user-typing-status': (me, b) => done(chat.typing(me, integer(b.conversationId), b.isTyping === true)),
    '/v1.0/party/create': (me, b) => chat.party.create(me, integer(b.conversationId), ids(b.invitedUserIds)),
    '/v1.0/party/invite': (me, b) => party(chat.party.invite(me, integer(b.partyId), integer(b.invitedUserId))),
    '/v1.0/party/join': (me, b) => party(chat.party.join(me, integer(b.partyId))),
    '/v1.0/party/leave': (me, b) => party(chat.party.leave(me, integer(b.partyId))),
    '/v1.0/party/remove-from-party': (me, b) => party(chat.party.remove(me, integer(b.partyId), integer(b.userId))),
  };

  async function host(req, res, url, user) {
    const p = url.pathname.replace(/(.)\/$/, '$1').toLowerCase();
    if (!user) return json(res, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    if (req.method === 'GET' && gets[p]) {
      const answer = gets[p](user.id, url);
      return answer === null ? denied(res) : json(res, 200, answer ?? null);
    }
    if (req.method !== 'POST' || !posts[p]) return json(res, 404, { errors: [{ code: 0, message: 'NotFound' }] });
    if (!csrfOk(req, res)) return undefined;
    const asked = await readBody(req);
    if (!asked || typeof asked !== 'object') return json(res, 400, { errors: [{ code: 0, message: 'BadRequest' }] });
    const answer = posts[p](user.id, asked);
    if (!answer) return denied(res);
    if (answer.status) return json(res, answer.status, { errors: [{ code: 0, message: answer.status === 429 ? 'TooManyRequests' : answer.status === 403 ? 'Forbidden' : 'BadRequest' }] });
    return json(res, 200, answer);
  }

  function site(req, res, url, lower, user) {
    if (req.method !== 'GET' || !user) return false;
    if (lower === '/chat/data') {
      json(res, 200, {
        IsChatDisabledByPrivacySetting: !chat.enabled(user.id),
        IsAgeBracketLabelEnabled: true,
        IsUserUnder13: isUnder13(user),
        Username: user.username,
        TypingInChatFromSenderThrottleMs: throttle.sender,
        TypingInChatForReceiverExpirationMs: throttle.receiver,
        IsPresenceServiceInWebEnabled: false,
        IsChatEmbeddedDebugInDesktopEnabled: false,
      });
      return true;
    }
    if (lower === '/friends/list') {
      const from = Math.max(0, integer(values(url, 'startIndex')[0]));
      const friends = social.friends(user.id).filter((f) => chat.mayChat(user.id, f.id));
      json(res, 200, { UserId: user.id, TotalFriends: friends.length, Friends: friends.slice(from, from + size(url, 50)).map((f) => ({ Id: f.id, Username: f.username })) });
      return true;
    }
    if (lower === '/presence/users') {
      json(res, 200, ids(values(url, 'userIds')).map(presence));
      return true;
    }
    if (lower === '/presence/user') {
      json(res, 200, presence(integer(values(url, 'userId')[0])));
      return true;
    }
    if (lower === '/thumbnail/avatar-headshots' && values(url, 'userIds').length) {
      json(res, 200, ids(values(url, 'userIds')).map((id) => ({ EndpointType: 'Avatar', UserId: id, Url: headshot(id), Final: true, RetryUrl: null })));
      return true;
    }
    if (lower === '/thumbnail/place') {
      json(res, 200, { Url: placeImage(integer(values(url, 'placeId')[0])), Final: true, RetryUrl: null });
      return true;
    }
    return false;
  }

  return { host, site };
}
