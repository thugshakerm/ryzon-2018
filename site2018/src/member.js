import { hashPassword, hashToken, passwordValid, verifyPassword } from './auth.js';
import { escapeHtml } from './templates.js';

const MESSAGE_PAGE = 20;
const SEND_PER_HOUR = 30;
const HOUR = 60 * 60 * 1000;

export function createMessages({ db, now }) {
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
  const columns = 'm.id, m.sender_id AS senderId, m.recipient_id AS recipientId, m.subject, m.body, m.created_at AS created, m.read, m.archived, s.username AS sender, r.username AS recipient FROM messages m JOIN users s ON s.id = m.sender_id JOIN users r ON r.id = m.recipient_id';
  const q = {
    inbox: db.prepare(`SELECT ${columns} WHERE m.recipient_id = ? AND m.archived = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`),
    sent: db.prepare(`SELECT ${columns} WHERE m.sender_id = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`),
    one: db.prepare(`SELECT ${columns} WHERE m.id = ? AND (m.recipient_id = ? OR m.sender_id = ?)`),
    unread: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE recipient_id = ? AND read = 0 AND archived = 0'),
    read: db.prepare('UPDATE messages SET read = 1 WHERE id = ? AND recipient_id = ?'),
    archive: db.prepare('UPDATE messages SET archived = ? WHERE id = ? AND recipient_id = ?'),
    recent: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > ?'),
    send: db.prepare('INSERT INTO messages (sender_id, recipient_id, subject, body, created_at) VALUES (?, ?, ?, ?, ?)'),
    user: db.prepare('SELECT id FROM users WHERE username = ?'),
  };
  return {
    list(userId, tab, page) {
      const offset = (page - 1) * MESSAGE_PAGE;
      const rows = tab === 'sent' ? q.sent.all(userId, MESSAGE_PAGE + 1, offset) : q.inbox.all(userId, tab === 'archive' ? 1 : 0, MESSAGE_PAGE + 1, offset);
      return { rows: rows.slice(0, MESSAGE_PAGE), more: rows.length > MESSAGE_PAGE };
    },
    open(userId, id) {
      const m = q.one.get(id, userId, userId);
      if (m && m.recipientId === userId) q.read.run(id, userId);
      return m ?? null;
    },
    unread: (userId) => q.unread.get(userId).n,
    archive: (userId, id, on) => q.archive.run(on ? 1 : 0, id, userId).changes > 0,
    send(userId, { to, subject, body }) {
      const target = q.user.get(String(to ?? '').trim());
      const title = String(subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 256);
      const text = String(body ?? '').trim().slice(0, 10000);
      if (!target) return 'There is no player with that username.';
      if (target.id === userId) return 'You cannot message yourself.';
      if (!title || !text) return 'Messages need a subject and a message.';
      if (q.recent.get(userId, now() - HOUR).n >= SEND_PER_HOUR) return 'You are sending messages too quickly. Please try again later.';
      q.send.run(userId, target.id, title, text, now());
      return null;
    },
  };
}

export function createMemberPages({ db, now, messages, page, json, html, csrfOk, form, version, css, token, image }) {
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'about')) db.exec("ALTER TABLE users ADD COLUMN about TEXT NOT NULL DEFAULT ''");
  const q = {
    user: db.prepare('SELECT id, username, password_hash AS hash, birthday, gender, about FROM users WHERE id = ?'),
    personal: db.prepare('UPDATE users SET about = ?, gender = ? WHERE id = ?'),
    password: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
    others: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'),
    sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?'),
  };
  const failures = new Map();
  const head = `<link rel=stylesheet href=/pages/extra.css?v=${version}>`;
  const script = `<script src=/pages/forms.js?v=${version} defer></script>`;
  const foot = '<p class="text-error form-message" role=alert></p>';
  const when = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' });

  function settings(req, user, tab) {
    const me = q.user.get(user.id);
    const tabs = [['info', 'Account Info'], ['security', 'Security']];
    const born = new Date(`${me.birthday}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'long' });
    const info = `<form data-post=/my/account/personal><h3>Account Info</h3><div class=section-content><p><span class=text-label>Username:</span> ${escapeHtml(me.username)}</p><p><span class=text-label>Birthday:</span> ${escapeHtml(born)}</p></div><h3>Personal</h3><div class=section-content><div class=form-group><label class=text-label for=about>About</label><textarea id=about name=about rows=5 maxlength=1000 class="form-control input-field">${escapeHtml(me.about)}</textarea></div><div class=form-group><label class=text-label for=gender>Gender</label><select id=gender name=gender class="form-control input-field">${[[1, 'Not specified'], [2, 'Male'], [3, 'Female']].map(([v, t]) => `<option value=${v}${v === me.gender ? ' selected' : ''}>${t}</option>`).join('')}</select></div>${foot}<button type=submit class=btn-control-md>Save</button></div></form>`;
    const security = `<form data-post=/my/account/password data-clear><h3>Change Password</h3><div class=section-content>${[['current', 'Current Password', 'current-password'], ['password', 'New Password', 'new-password'], ['confirm', 'Confirm New Password', 'new-password']].map(([n, t, a]) => `<div class=form-group><label class=text-label for=${n}>${t}</label><input id=${n} name=${n} type=password autocomplete=${a} required maxlength=200 class="form-control input-field"></div>`).join('')}<p class=text-footer>Changing your password signs you out everywhere else.</p>${foot}<button type=submit class=btn-control-md>Update</button></div></form><form data-post=/my/account/signout><h3>Secure Sign Out</h3><div class=section-content><p>Sign out of all other sessions. You are signed in on ${q.sessions.get(user.id, now()).n} in total.</p>${foot}<button type=submit class=btn-control-md>Sign Out</button></div></form>`;
    return page(req, user, { title: 'Settings', pageName: 'AccountSettings', path: '/my/account', pageCss: css }, `${head}<div class="row page-content" id=user-account><h1 class=user-account-header>My Settings</h1><div id=settings-container><div class=left-navigation><ul id=vertical-menu class="menu-vertical submenus">${tabs.map(([id, name]) => `<li class="menu-option${id === tab ? ' active' : ''}"><a class=rbx-tab-heading href="/my/account?tab=${id}"><span class=text-lead>${name}</span></a></li>`).join('')}</ul></div><div class="tab-content rbx-tab-content">${tab === 'security' ? security : info}</div></div></div>${script}`);
  }

  function box(req, user, params) {
    const tab = ['sent', 'archive', 'new'].includes(params.get('tab')) ? params.get('tab') : 'inbox';
    const id = Math.floor(Number(params.get('id')) || 0);
    const current = Math.max(1, Math.floor(Number(params.get('page')) || 1));
    const tabs = [['inbox', 'Inbox'], ['sent', 'Sent'], ['archive', 'Archive'], ['new', 'New Message']];
    const open = id ? messages.open(user.id, id) : null;
    let main;
    if (open) {
      const mine = open.senderId === user.id;
      const other = mine ? open.recipientId : open.senderId;
      const subject = /^re:/i.test(open.subject) ? open.subject : `RE: ${open.subject}`;
      main = `<div class="section-content message-view"><h3>${escapeHtml(open.subject)}</h3><div class=message-from><img alt="" width=48 height=48 src="${escapeHtml(image('headshot', open.senderId, 48))}"><div><a class=text-name href="/users/${other}/profile">${mine ? `To ${escapeHtml(open.recipient)}` : escapeHtml(open.sender)}</a><div class=text-footer>${escapeHtml(when(open.created))}</div></div></div><pre class="text message-body">${escapeHtml(open.body)}</pre>${mine ? '' : `<form data-post=/my/messages/${open.id}/${open.archived ? 'restore' : 'archive'}><a class=btn-secondary-sm href="${escapeHtml(`/my/messages?tab=new&to=${encodeURIComponent(open.sender)}&subject=${encodeURIComponent(subject)}`)}">Reply</a> <button type=submit class=btn-control-sm>${open.archived ? 'Move to Inbox' : 'Archive'}</button>${foot}</form>`}</div>`;
    } else if (tab === 'new') {
      main = `<form class=section-content data-post=/my/messages/send><div class=form-group><label class=text-label for=to>To</label><input id=to name=to required maxlength=20 class="form-control input-field" value="${escapeHtml(params.get('to') ?? '')}"></div><div class=form-group><label class=text-label for=subject>Subject</label><input id=subject name=subject required maxlength=256 class="form-control input-field" value="${escapeHtml(params.get('subject') ?? '')}"></div><div class=form-group><label class=text-label for=body>Message</label><textarea id=body name=body required rows=10 maxlength=10000 class="form-control input-field"></textarea></div>${foot}<button type=submit class=btn-primary-md>Send</button></form>`;
    } else {
      const { rows, more } = messages.list(user.id, tab, current);
      const go = (n) => `/my/messages?tab=${tab}&amp;page=${n}`;
      main = `<div class=section-content><ul class=message-list>${rows.map((m) => `<li class="${!m.read && tab === 'inbox' ? 'unread' : ''}"><a href="/my/messages?tab=${tab}&amp;id=${m.id}"><img alt="" width=48 height=48 src="${escapeHtml(image('headshot', tab === 'sent' ? m.recipientId : m.senderId, 48))}"><span class=message-text><span class=text-name>${escapeHtml(tab === 'sent' ? m.recipient : m.sender)}</span><span class="message-subject text-overflow">${escapeHtml(m.subject)}</span></span><span class=text-footer>${escapeHtml(when(m.created))}</span></a></li>`).join('') || '<li class=empty-note>There are no messages here.</li>'}</ul>${current > 1 || more ? `<div class=catalog-pager>${current > 1 ? `<a class=btn-control-sm href="${go(current - 1)}">Previous</a>` : ''}<span>Page ${current}</span>${more ? `<a class=btn-control-sm href="${go(current + 1)}">Next</a>` : ''}</div>` : ''}</div>`;
    }
    return page(req, user, { title: 'Messages', pageName: 'Messages', path: '/my/messages', pageCss: css }, `${head}<div class="row page-content messages-page"><h1>Messages</h1><div class=rbx-tabs-horizontal><ul class="nav nav-tabs">${tabs.map(([t, name]) => `<li class="rbx-tab${t === tab ? ' active' : ''}"><a class=rbx-tab-heading href="/my/messages?tab=${t}"><span class=text-lead>${name}</span></a></li>`).join('')}</ul></div>${main}</div>${script}`);
  }

  return async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/account') return html(res, 200, settings(req, user, params.get('tab') === 'security' ? 'security' : 'info')), true;
      if (lower === '/my/messages') return html(res, 200, box(req, user, params)), true;
      return false;
    }
    const message = /^\/my\/messages\/(\d+)\/(archive|restore)$/.exec(lower);
    if (req.method !== 'POST' || !(message || ['/my/account/personal', '/my/account/password', '/my/account/signout', '/my/messages/send'].includes(lower))) return false;
    if (!csrfOk(req, res)) return true;
    const done = (error, extra = {}) => (json(res, error ? 400 : 200, error ? { success: false, message: error } : { success: true, message: 'Saved.', ...extra }), true);
    if (message) return done(messages.archive(user.id, Number(message[1]), message[2] === 'archive') ? null : 'This message is not in your inbox.', { next: '/my/messages' });
    const f = await form(req);
    if (lower === '/my/messages/send') return done(messages.send(user.id, { to: f.get('to'), subject: f.get('subject'), body: f.get('body') }), { next: '/my/messages?tab=sent' });
    if (lower === '/my/account/signout') {
      q.others.run(user.id, hashToken(token(req)));
      return done(null, { message: 'You were signed out everywhere else.' });
    }
    if (lower === '/my/account/personal') {
      const gender = Number(f.get('gender'));
      if (![1, 2, 3].includes(gender)) return done('Choose a gender from the list.');
      q.personal.run(String(f.get('about') ?? '').trim().slice(0, 1000), gender, user.id);
      return done(null);
    }
    const recent = (failures.get(user.id) ?? []).filter((t) => t > now() - HOUR / 4);
    if (recent.length >= 10) return done('Too many attempts. Please try again later.');
    const next = f.get('password') ?? '';
    if (next !== f.get('confirm')) return done('The new passwords do not match.');
    if (!passwordValid(next, user.username)) return done('Passwords need at least 8 characters and cannot be your username.');
    failures.set(user.id, [...recent, now()]);
    if (!(await verifyPassword(f.get('current') ?? '', q.user.get(user.id).hash))) return done('Your current password is incorrect.');
    failures.delete(user.id);
    q.password.run(await hashPassword(next), user.id);
    q.others.run(user.id, hashToken(token(req)));
    return done(null, { message: 'Your password was changed.' });
  };
}
