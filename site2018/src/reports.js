import { escapeHtml } from './templates.js';

const MAX_COMMENT = 1000;
const MAX_XML = 256 * 1024;
const HOURLY = 20;
export const REASONS = [
  'Inappropriate Language - Profanity & Adult Content',
  'Asking for or Giving Private Information',
  'Bullying, Harassment, Hate Speech',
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

export function createReportPages({ reports, template, page, json, html, form, csrfOk, version, subject, transcript = () => '' }) {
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
    const rules = ['No swear words', 'No account sharing or trading', 'No dating - no asking for boyfriends or girlfriends', 'No asking real life info about each other - no asking for phone numbers or email addresses'];
    const content = `<div id="Body" class="body-width"><div id="report-container"><h1>Report Abuse</h1><div id="report-body"><div id="report-header"><h2>Tell us how you think <a href="${escapeHtml(target.url)}">${escapeHtml(target.name)}</a> is breaking the rules of Ryzon.</h2></div><div id="report-form"><form id="form" data-clear data-post="${address}"><div id="form-row-subject"><label class="form-label" for="ReportCategory">Subject:</label> <select id="ReportCategory" name="reason" class="form-element" required><option value="" selected>Please select a category</option>${REASONS.map((r, i) => `<option value="${i}">${escapeHtml(r)}</option>`).join('')}</select></div><div id="form-row-comment"><label class="form-label" for="Comment">Comment:</label> <textarea class="form-element" id="Comment" name="comment" rows="5" maxlength="${MAX_COMMENT}"></textarea></div><p class="form-message" role="alert" style="display:none"></p><div><span class="form-label">&nbsp;</span> <button type="submit" id="report-abuse" class="btn-medium btn-primary">Report Abuse</button></div></form></div><div class="basic-rules-preface">Not sure if the thing you are trying to report is really against the rules?</div><div class="basic-rules-preface">Some of the basic rules of RYZON include the following:</div><div id="basic-rules-list-container"><ul id="basic-rules-list">${rules.map((rule) => `<li>${rule}</li>`).join('')}</ul></div><div id="basic-rules-link"><a href="/info/terms" target="_blank">See all rules.</a></div><div id="basic-rules-footer">Users who don't follow the rules will get a warning at first but if they keep it up we may ask them to not come to RYZON anymore. That way we can keep RYZON fun and safe!</div></div></div></div><script src=/pages/forms.js?v=${version} defer></script>`;
    html(res, 200, page(req, user, { ...template, pageScripts: '', title: 'Report Abuse', path: address }, content));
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
