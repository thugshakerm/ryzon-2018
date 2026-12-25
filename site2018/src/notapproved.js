import { actionOf } from './staff.js';
import { escapeHtml, render } from './templates.js';

const OPEN = /^\/(pages\/|images\/|js\/|info\/|help$|authentication\/logout$)/;

const when = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });

export function createNotApproved({ staff, templates, html, json, csrfOk, version, now }) {
  function show(res, m) {
    const over = m.until !== null && m.until <= now();
    const { heading, days } = actionOf(m.kind);
    const outcome = m.kind === 'delete'
      ? '<p>Your account has been terminated.</p>'
      : over ? '<form data-post=/membership/notapproved.aspx><p>You may re-activate your account by agreeing to our <a href=/info/terms target=_blank>Terms of Service</a>.</p><p class=middle><label><input type=checkbox required> I Agree</label></p><div class="form-message middle" role=alert style=display:none></div><p class=middle><button type=submit>Reactivate My Account</button></p></form>'
        : `<p>Your account has been disabled for ${days} day${days > 1 ? 's' : ''}. You may re-activate it after ${when(m.until)}.</p>`;
    const content = `<link rel=stylesheet href=/pages/extra.css?v=${version}><div class=not-approved><h2>${heading}</h2>
<p>Our content monitors have determined that your behavior at Ryzon has been in violation of our Terms of Service.${m.kind === 'delete' ? '' : ' We will terminate your account if you do not abide by the rules.'}</p>
<p>Reviewed: <b>${when(m.created_at)}</b></p>${m.message ? `<p>Moderator Note: <b>${escapeHtml(m.message)}</b></p>` : ''}
<div class=not-approved-item><div><strong>Reason:</strong> ${escapeHtml(m.reason)}</div>${m.item ? `<div class=not-approved-words><strong>Offensive Item:</strong> <blockquote>${escapeHtml(m.item)}</blockquote></div>` : ''}</div>
${m.kind === 'delete' ? '' : '<p>Please abide by the <a href=/info/terms>Ryzon Community Guidelines</a> so that Ryzon can be fun for users of all ages.</p>'}${outcome}
<form data-post=/authentication/logout data-next=/ class=middle><div class=form-message role=alert style=display:none></div><button type=submit>Logout</button></form></div><script src=/pages/forms.js?v=${version}></script>`;
    html(res, 200, render(templates.signedOut, { title: 'Disabled Account', pageCss: '', content }));
  }

  return function gate(req, res, sub, path, user) {
    const m = user && staff.moderation(user.id);
    if (!m) return false;
    const lower = path.toLowerCase().replace(/(.)\/+$/, '$1');
    if (sub === 'www' && lower === '/membership/notapproved.aspx' && req.method === 'POST') {
      if (!csrfOk(req, res)) return true;
      const ok = staff.reactivate(user.id);
      json(res, ok ? 200 : 403, ok ? { success: true, next: '/home' } : { success: false, message: 'Your account cannot be reactivated yet.' });
      return true;
    }
    if (sub === 'www' && OPEN.test(lower)) return false;
    if (sub === 'www' && req.method === 'GET' && /\btext\/html\b/.test(req.headers.accept ?? '')) show(res, m);
    else json(res, 403, { errors: [{ code: 0, message: 'User is moderated' }] });
    return true;
  };
}
