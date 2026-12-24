import { hashPassword, hashToken, newToken, passwordValid } from './auth.js';
import { escapeHtml } from './templates.js';

const LINK_MS = 60 * 60 * 1000;
const STAFF_LINK_MS = 24 * LINK_MS;
const WINDOW = 15 * 60 * 1000;
const PER_VISITOR = 10;
const PER_EMAIL = 3;
const MAX_OPEN = 500;
const MAX_ACCOUNTS = 20;
const EMAIL = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;
const FLOODED = 'Too many attempts. Please try again later.';
const BAD_TICKET = "We couldn't load this security ticket.";
const NO_MAIL = 'This site can\'t send emails yet, so your request went to the staff. They can give you a link to reset your password.';
const RESET = '/login/reset-password';

export function createRecovery({ db, now, mail, templates, site, version, html, json, csrfOk, readBody, visitor }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      proof TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS recovery_requests (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      kind TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  const q = {
    accounts: db.prepare("SELECT u.id, u.username FROM user_settings s JOIN users u ON u.id = s.user_id WHERE s.name = 'email' AND s.value = ? COLLATE NOCASE ORDER BY u.id LIMIT ?"),
    user: db.prepare('SELECT id, username, password_hash AS hash FROM users WHERE id = ?'),
    email: db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND name = 'email'"),
    add: db.prepare('INSERT INTO password_resets (token_hash, user_id, proof, expires_at) VALUES (?, ?, ?, ?)'),
    find: db.prepare('SELECT * FROM password_resets WHERE token_hash = ?'),
    expired: db.prepare('DELETE FROM password_resets WHERE expires_at <= ?'),
    used: db.prepare('DELETE FROM password_resets WHERE user_id = ?'),
    password: db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?'),
    signOut: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    ask: db.prepare('INSERT INTO recovery_requests (email, kind, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET kind = excluded.kind, created_at = excluded.created_at'),
    trim: db.prepare('DELETE FROM recovery_requests WHERE email NOT IN (SELECT email FROM recovery_requests ORDER BY created_at DESC LIMIT ?)'),
    asked: db.prepare('SELECT * FROM recovery_requests ORDER BY created_at DESC'),
    close: db.prepare('DELETE FROM recovery_requests WHERE email = ?'),
  };
  const attempts = new Map();
  const www = site.origin('www');

  function allowed(key, limit) {
    const cutoff = now() - WINDOW;
    if (attempts.size > 5000) for (const [k, times] of attempts) if (times.at(-1) <= cutoff) attempts.delete(k);
    const recent = (attempts.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= limit) return false;
    attempts.set(key, [...recent, now()]);
    return true;
  }

  const proofOf = (user) => hashToken(`${user.hash}\n${(q.email.get(user.id)?.value ?? '').toLowerCase()}`);

  function link(userId, lifetime = STAFF_LINK_MS) {
    q.expired.run(now());
    const token = newToken();
    q.add.run(hashToken(token), userId, proofOf(q.user.get(userId)), now() + lifetime);
    return `${www}${RESET}?version=3&ticket=${token}`;
  }

  function ticketOwner(ticket) {
    const row = /^[\w-]{43}$/.test(ticket ?? '') ? q.find.get(hashToken(ticket)) : null;
    const user = row && q.user.get(row.user_id);
    if (!user || row.proof !== proofOf(user)) return { error: BAD_TICKET };
    if (row.expires_at <= now()) return { error: 'Sorry, this password reset request has expired. Try requesting another one.' };
    return { user };
  }

  function pass(email, kind) {
    q.ask.run(email, kind, now());
    q.trim.run(MAX_OPEN);
  }

  async function deliver(email, kind) {
    const accounts = q.accounts.all(email, MAX_ACCOUNTS);
    if (!accounts.length) return;
    try {
      if (kind === 'username') {
        const names = accounts.map((u) => u.username).join('\n');
        await mail({ to: email, subject: 'Ryzon Username', text: `We have received a request for the username of your Ryzon account.\n\n${names}\n\nIf you did not submit this request, please disregard this notice.` });
      } else {
        const links = accounts.map((u) => `${u.username}:\n${link(u.id, LINK_MS)}`).join('\n\n');
        await mail({ to: email, subject: 'Ryzon Account Password Reset', text: `We have received a request to reset the password for your Ryzon account.\n\nIf you submitted this request, please click the link below or paste it into a web browser to proceed.\nThis link will be active for 1 hour. If you do not wish to reset your password, please disregard this notice.\n\n${links}` });
      }
    } catch (err) {
      console.error(`mail: ${err.message}`);
      pass(email, kind);
    }
  }

  async function request(req, res, kind) {
    const email = String((await readBody(req)).email ?? '').trim();
    const answer = (success, message = '') => json(res, 200, { success, message, transmissionType: 'Email' });
    if (email.length > 254 || !EMAIL.test(email)) return answer(false, 'Invalid email');
    if (!allowed(`ip:${visitor(req)}`, PER_VISITOR)) return answer(false, FLOODED);
    const first = allowed(`email:${email.toLowerCase()}`, PER_EMAIL);
    if (!mail) {
      if (first) pass(email, kind);
      return answer(false, NO_MAIL);
    }
    answer(true);
    if (first) await deliver(email, kind);
  }

  const frame = (content) => `${templates.forgot.before}${content}${templates.forgot.after}`;

  function resetPage(res, ticket) {
    const { user, error } = ticketOwner(ticket);
    const field = (id, label, kind) => `<div class="form-group"><input id="${id}" name="${id}" type="password" class="form-control input-field" placeholder="${label}" aria-label="${label}" autocomplete="${kind}" minlength="8" maxlength="200" required></div>`;
    const inner = user
      ? `<form id="reset-password" class="form-horizontal" method="post"><p>Choose a new password for <span class="font-bold">${escapeHtml(user.username)}</span>.</p><input type="hidden" name="ticket" value="${escapeHtml(ticket)}"><input type="text" name="username" value="${escapeHtml(user.username)}" autocomplete="username" hidden>${field('newPassword', 'New Password', 'new-password')}${field('confirmPassword', 'Confirm Password', 'new-password')}<p class="form-control-label error-message text-error" role="alert"></p><button type="submit" class="btn-full-width btn-secondary-md">Submit</button></form><p id="reset-done" role="status" hidden>Password reset success! Please login again.<br><br><a class="btn-full-width btn-secondary-md" href="/">Log In</a></p><script src="/pages/reset.js?v=${version}"></script>`
      : `<p role="alert">${escapeHtml(error)}</p><a class="btn-full-width btn-secondary-md" href="/login/forgot-password-or-username">Forgot Password or Username</a>`;
    res.setHeader('Referrer-Policy', 'no-referrer');
    html(res, user ? 200 : 400, frame(`<div class="security-container security-password-container"><h1>Reset Password</h1><div id="form-forgot-credentials" class="section-content form-forgot-password-username"><div class="forgot-credentials-with-email-phone"><div class="credentials-image password-image"></div><div class="forgot-credentials-container">${inner}</div></div></div></div>`));
  }

  async function reset(req, res) {
    const input = await readBody(req);
    const refuse = (message) => json(res, 400, { success: false, message });
    if (!allowed(`reset:${visitor(req)}`, PER_VISITOR * 2)) return refuse(FLOODED);
    const { user, error } = ticketOwner(String(input.ticket ?? ''));
    if (error) return refuse(error);
    const next = String(input.newPassword ?? '');
    if (next !== String(input.confirmPassword ?? '')) return refuse('Passwords do not match');
    if (!passwordValid(next, user.username)) return refuse("Use a password of at least 8 characters that isn't your username.");
    if (!q.password.run(await hashPassword(next), user.id, user.hash).changes) return refuse(BAD_TICKET);
    q.used.run(user.id);
    q.signOut.run(user.id);
    json(res, 200, { success: true });
  }

  async function handle(req, res, url) {
    const path = url.pathname.toLowerCase().replace(/(.)\/+$/, '$1');
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (get && /^\/login\/forgot-?password(?:-or-username|orusername)?(?:\.aspx)?$/.test(path)) html(res, 200, frame(templates.forgot.content));
    else if (get && path === '/login/forgot-credentials-meta') json(res, 200, { IsPhoneFeatureEnabledForUsername: false, IsPhoneFeatureEnabledForPassword: false, IsOnPhone: false, ApiAuth: site.origin('auth'), ApiProxyDomain: site.origin('api'), CodeLength: 6 });
    else if (get && path === RESET) resetPage(res, url.searchParams.get('ticket'));
    else if (req.method === 'POST' && (path === '/login/getusernamebyemail' || path === '/login/getpasswordbyemail')) {
      if (csrfOk(req, res)) await request(req, res, path.includes('username') ? 'username' : 'password');
    } else if (req.method === 'POST' && path === RESET) {
      if (csrfOk(req, res)) await reset(req, res);
    } else return false;
    return true;
  }

  return {
    handle,
    link,
    emails: Boolean(mail),
    open: () => q.asked.all().map((r) => ({ ...r, accounts: q.accounts.all(r.email, MAX_ACCOUNTS) })),
    count: () => q.asked.all().length,
    close: (email) => q.close.run(email).changes > 0,
  };
}
