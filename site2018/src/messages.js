import { escapeHtml, render } from './templates.js';
import { wholeFrom } from './numbers.js';
import { cleaned } from './text.js';

const PAGE = 20;
const SEND_PER_HOUR = 30;
const HOUR = 60 * 60 * 1000;
const TABS = { 0: 'inbox', 1: 'sent', 3: 'archive' };
const COLUMNS = 'm.id, m.sender_id AS senderId, m.recipient_id AS recipientId, m.subject, m.body, m.created_at AS created, m.read, m.archived, s.username AS sender, r.username AS recipient FROM messages m JOIN users s ON s.id = m.sender_id JOIN users r ON r.id = m.recipient_id';

export function countModel(url, total) {
  return { Url: url, TotalCount: total, DiaplayCount: total > 99 ? '99+' : total > 0 ? String(total) : '' };
}

export function createMessages({ db, now, onMessage = () => {} }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_recipient ON messages (recipient_id, archived, id);
    CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender_id, id);
  `);
  const q = {
    received: db.prepare(`SELECT ${COLUMNS} WHERE m.recipient_id = ? AND m.archived = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`),
    receivedCount: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE recipient_id = ? AND archived = ?'),
    sent: db.prepare(`SELECT ${COLUMNS} WHERE m.sender_id = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`),
    sentCount: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id = ?'),
    one: db.prepare(`SELECT ${COLUMNS} WHERE m.id = ? AND (m.recipient_id = ? OR m.sender_id = ?)`),
    unread: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE recipient_id = ? AND read = 0 AND archived = 0'),
    read: db.prepare('UPDATE messages SET read = ? WHERE id = ? AND recipient_id = ?'),
    archive: db.prepare('UPDATE messages SET archived = ? WHERE id = ? AND recipient_id = ?'),
    recent: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > ?'),
    send: db.prepare('INSERT INTO messages (sender_id, recipient_id, subject, body, created_at) VALUES (?, ?, ?, ?, ?)'),
    user: db.prepare('SELECT id FROM users WHERE id = ?'),
  };
  function deliver(from, to, subject, body) {
    const sent = q.send.run(from, to, subject, body, now());
    onMessage(to, from, Number(sent.lastInsertRowid));
    return sent;
  }
  const each = (ids, act) => ids.reduce((n, id) => n + Number(act(id).changes), 0);
  return {
    list(userId, tab, page, size = PAGE) {
      const box = tab === 'archive' ? 1 : 0;
      return tab === 'sent'
        ? { rows: q.sent.all(userId, size, page * size), total: q.sentCount.get(userId).n }
        : { rows: q.received.all(userId, box, size, page * size), total: q.receivedCount.get(userId, box).n };
    },
    get: (userId, id) => q.one.get(id, userId, userId) ?? null,
    unread: (userId) => q.unread.get(userId).n,
    mark: (userId, ids, on) => each(ids, (id) => q.read.run(on ? 1 : 0, id, userId)),
    archive: (userId, ids, on) => each(ids, (id) => q.archive.run(on ? 1 : 0, id, userId)),
    notify: (from, to, subject, body) => deliver(from, to, subject, body),
    send(userId, { to, subject, body, allowed = () => true }) {
      const title = cleaned(String(subject ?? '').replace(/\s+/g, ' '), 256);
      const text = cleaned(String(body ?? ''));
      if (!Number.isSafeInteger(to) || !q.user.get(to)) return 'The recipient could not be found.';
      if (to === userId) return 'You cannot send a message to yourself.';
      if (!title) return 'Your message needs a subject.';
      if (!text) return 'Your message is empty.';
      if (text.length > 10000) return 'Your message is too long.';
      if (!allowed(to)) return 'The recipient\'s privacy settings prevent you from sending this message.';
      if (q.recent.get(userId, now() - HOUR).n >= SEND_PER_HOUR) return 'You are sending too many messages too quickly.';
      deliver(userId, to, title, text);
      return null;
    },
  };
}

const stamp = (ms) => {
  const d = new Date(ms);
  const date = d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: '2-digit', year: 'numeric' });
  return `${date} | ${d.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })}`;
};

export function createMessagePages({ db, messages, templates, page, json, html, csrfOk, form, image, profileUrl, version, canMessage }) {
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?');
  const list = (value) => String(value ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
  const picture = (id) => ({ Final: true, Url: image('headshot', id, 48), RetryUrl: null });

  const model = (m) => ({
    Id: m.id,
    Sender: { UserId: m.senderId, UserName: m.sender, BuildersClubStatus: 0 },
    Recipient: { UserId: m.recipientId, UserName: m.recipient, BuildersClubStatus: 0 },
    SenderThumbnail: picture(m.senderId),
    RecipientThumbnail: picture(m.recipientId),
    SenderAbsoluteUrl: profileUrl(m.senderId),
    RecipientAbsoluteUrl: profileUrl(m.recipientId),
    Subject: m.subject,
    Body: escapeHtml(m.body).replace(/\r?\n/g, '<br />'),
    Created: stamp(m.created),
    IsRead: Boolean(m.read),
    IsSystemMessage: m.senderId === 1,
    IsReportAbuseDisplayed: false,
    AbuseReportAbsoluteUrl: '',
  });

  function compose(req, me, target) {
    const content = `<div class="row page-content compose-page"><h1>Send New Message</h1><form id=compose-message class=section-content data-recipient-id=${target.id}><div class=form-group><span class=text-label>From:</span> <a class=text-name href="${profileUrl(me.id)}">${escapeHtml(me.username)}</a></div><div class=form-group><span class=text-label>To:</span> <a class=text-name href="${profileUrl(target.id)}">${escapeHtml(target.username)}</a></div><div class=form-group><label class=text-label for=subject>Subject:</label><input type=text id=subject name=subject maxlength=256 class="form-control input-field"></div><div class=form-group><label class=text-label for=body>Body:</label><textarea id=body name=body rows=15 maxlength=10000 class="form-control input-field"></textarea></div><p class="text-error"><i>Remember, RYZON Staff will never ask for your password. People who ask for your password are trying to steal your account.</i></p><p class="text-error" id=compose-error role=alert></p><button type=submit class="btn-control-md">Send</button></form></div><script src=/pages/compose.js?v=${version} defer></script>`;
    return page(req, me, { title: 'Send New Message', pageName: 'Messages', path: `/messages/compose?recipientId=${target.id}` }, content);
  }

  return async function handle(req, res, lower, me, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/messages') {
        const t = templates.pages.messages;
        html(res, 200, page(req, me, { ...t, path: '/my/messages/' }, render(t.content, { robloxThumbnail: image('headshot', 1, 48), robloxProfile: profileUrl(1) })));
        return true;
      }
      if (lower === '/messages/compose') {
        const target = user.get(Number(params.get('recipientid')) || 0);
        if (!target || target.id === me.id) return false;
        html(res, 200, compose(req, me, target));
        return true;
      }
      const single = /^\/messages\/api\/get-message\/(\d+)$/.exec(lower);
      if (single) {
        const found = messages.get(me.id, Number(single[1]));
        json(res, found ? 200 : 404, found ? model(found) : { message: 'The message does not exist.' });
        return true;
      }
      if (lower === '/messages/api/get-messages') {
        const current = wholeFrom(params.get('pagenumber'), 0);
        const size = Math.min(50, Math.max(1, Math.floor(Number(params.get('pagesize')) || PAGE)));
        const { rows, total } = messages.list(me.id, TABS[Number(params.get('messagetab')) || 0] ?? 'inbox', current, size);
        json(res, 200, { Collection: rows.map(model), TotalCollectionSize: total, TotalPages: Math.ceil(total / size), PageNumber: current });
        return true;
      }
      if (lower === '/notifications/api/get-notifications') {
        json(res, 200, { Collection: [], TotalCollectionSize: 0, TotalPages: 0, PageNumber: 0 });
        return true;
      }
      if (lower === '/messages/api/unread-messages-summary') {
        json(res, 200, countModel('/my/messages/#!/inbox', messages.unread(me.id)));
        return true;
      }
      return false;
    }
    const act = /^\/messages\/api\/(archive-messages|unarchive-messages|mark-messages-read|mark-messages-unread|send-message)$/.exec(lower);
    if (req.method !== 'POST' || !act) return false;
    if (!csrfOk(req, res)) return true;
    const f = await form(req);
    if (act[1] === 'send-message') {
      const replied = messages.get(me.id, Number(f.get('replymessageid')) || 0);
      const subject = replied && !/^re: /i.test(replied.subject) ? `RE: ${replied.subject}` : (replied?.subject ?? f.get('subject'));
      const previous = f.get('includepreviousmessage') === 'true' ? replied : null;
      const quoted = previous ? `\n\n------------------------------\nOn ${stamp(previous.created)}, ${previous.sender} wrote:\n${previous.body}` : '';
      const text = String(f.get('body') ?? '').trim();
      const error = text ? messages.send(me.id, { to: Number(f.get('recipientid')), subject, body: `${text}${quoted}`.slice(0, Math.max(text.length, 10000)), allowed: (id) => canMessage(me.id, id) }) : 'Your message is empty.';
      json(res, 200, { success: !error, shortMessage: error ? 'Error' : 'Message sent.', message: error ?? 'Successfully sent message.' });
      return true;
    }
    const ids = list(f.get('messageids'));
    if (act[1].endsWith('archive-messages')) messages.archive(me.id, ids, act[1] === 'archive-messages');
    else messages.mark(me.id, ids, act[1] === 'mark-messages-read');
    json(res, 200, { failedMessages: [] });
    return true;
  };
}
