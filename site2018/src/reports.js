import { escapeHtml } from './templates.js';

const MAX_COMMENT = 1000;
const MAX_XML = 256 * 1024;
const HOURLY = 20;
export const REASONS = [
  'Inappropriate Language - Profanity & Adult Content',
  'Asking for or Giving Private Information',
  'Bullying, Harassment, Discrimination',
  'Dating',
  'Exploiting, Cheating, Scamming',
  'Account Theft - Phishing, Hacking, Trading',
  'Inappropriate Content - Place, Image, Model',
  'Real Life Threats & Suicide Threats',
  'Other rule violation',
];

export function createReports({ db, now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS abuse_reports (
    id INTEGER PRIMARY KEY, reporter_id INTEGER NOT NULL, kind TEXT NOT NULL, target_id INTEGER NOT NULL,
    reason TEXT NOT NULL, comment TEXT NOT NULL, created_at INTEGER NOT NULL
  )`);
  const columns = new Set(db.prepare('PRAGMA table_info(abuse_reports)').all().map((c) => c.name));
  if (!columns.has('closed_at')) db.exec("ALTER TABLE abuse_reports ADD COLUMN closed_at INTEGER; ALTER TABLE abuse_reports ADD COLUMN outcome TEXT NOT NULL DEFAULT ''");
  const where = (state) => (state === 'closed' ? 'closed_at IS NOT NULL' : 'closed_at IS NULL');
  const count = (state) => db.prepare(`SELECT COUNT(*) AS n FROM abuse_reports WHERE ${where(state)}`).get().n;
  const insert = db.prepare('INSERT INTO abuse_reports (reporter_id, kind, target_id, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const recent = db.prepare('SELECT COUNT(*) AS n FROM abuse_reports WHERE reporter_id = ? AND created_at > ?');
  return {
    add(reporterId, kind, targetId, reason, comment) {
      if (reporterId && recent.get(reporterId, now() - 3600000).n >= HOURLY) return false;
      insert.run(reporterId, kind, targetId, reason, comment, now());
      return true;
    },
    count,
    openCount: () => count('open'),
    page: (state, limit, offset) => db.prepare(`SELECT r.*, u.username AS reporter FROM abuse_reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.${where(state)} ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(limit, offset),
    close: (id, outcome) => db.prepare('UPDATE abuse_reports SET closed_at = ?, outcome = ? WHERE id = ? AND closed_at IS NULL').run(now(), outcome, id).changes > 0,
    list: (limit = 100) => db.prepare('SELECT r.*, u.username AS reporter FROM abuse_reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.id DESC LIMIT ?').all(limit),
  };
}

const labelled = (label, text) => (text ? `${label}:\n${text}` : '');

export function createReportPages({ reports, page, json, html, form, csrfOk, version, subject, transcript = () => '' }) {
  return async function handle(req, res, lower, user, params) {
    const kind = /^\/abusereport\/([a-z]{1,32})$/.exec(lower)?.[1];
    if (!kind) return false;
    const id = Number(params.get('id'));
    const target = Number.isSafeInteger(id) && id > 0 ? subject(kind, id) : null;
    if (!target) return false;
    const conversation = kind === 'chat' ? Number(params.get('conversationid')) || 0 : 0;
    const address = `/abusereport/${kind}?id=${id}${conversation ? `&conversationId=${conversation}` : ''}`;
    if (req.method === 'POST') {
      if (!csrfOk(req, res)) return true;
      const body = await form(req);
      const reason = REASONS[Number(body.get('reason') || NaN)];
      const comment = String(body.get('comment') ?? '').trim();
      if (!reason) json(res, 400, { success: false, message: 'Please choose a category.' });
      else if (comment.length > MAX_COMMENT) json(res, 400, { success: false, message: `Please keep your comment under ${MAX_COMMENT} characters.` });
      else if (!reports.add(user.id, kind, id, reason, [comment, labelled('Reported text', target.text), labelled('Chat', conversation && transcript(user.id, conversation))].filter(Boolean).join('\n\n'))) json(res, 429, { success: false, message: 'You have sent too many reports. Please try again later.' });
      else json(res, 200, { success: true, message: 'Thanks for your report! We\'ve received your report and will review it.' });
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const content = `<div class="row page-content compose-page"><h1>Report Abuse</h1><form class=section-content data-clear data-post="${address}"><p>Tell us how you think <a class=text-name href="${escapeHtml(target.url)}">${escapeHtml(target.name)}</a> is breaking the RYZON Rules of Conduct.</p><div class=form-group><label class=text-label for=reason>Subject:</label><div class="rbx-select-group select-group"><select id=reason name=reason required class="input-field rbx-select select-option"><option value="">Select a category</option>${REASONS.map((r, i) => `<option value=${i}>${escapeHtml(r)}</option>`).join('')}</select><span class="icon-arrow icon-down-16x16"></span></div></div><div class=form-group><label class=text-label for=comment>Comment:</label><textarea id=comment name=comment rows=8 maxlength=${MAX_COMMENT} class="form-control input-field"></textarea></div><p class=form-message role=alert style="display:none"></p><button type=submit class="btn-control-md">Report Abuse</button></form></div><script src=/pages/forms.js?v=${version} defer></script>`;
    html(res, 200, page(req, user, { title: 'Report Abuse', path: address }, content));
    return true;
  };
}

export function createGameReportRoute({ reports, fromServer, readBody, userExists }) {
  return async function handle(req, res, lower) {
    if (lower !== '/abusereport/ingamechathandler.ashx' || req.method !== 'POST') return false;
    const reply = (status) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(status === 200 ? 'OK' : 'Forbidden');
      return true;
    };
    if (!fromServer(req)) return reply(403);
    const xml = await readBody(req, MAX_XML, true);
    const reporter = Number(/<report\b[^>]*\buserID="(\d+)"/i.exec(xml)?.[1] ?? 0);
    const target = Number(/AbuserID:(\d+)/i.exec(xml)?.[1] ?? 0);
    reports.add(userExists(reporter) ? reporter : 0, 'ingame', target, 'In-game report', xml);
    return reply(200);
  };
}
