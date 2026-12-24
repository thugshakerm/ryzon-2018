import { DOCUMENTS } from './news.js';
import { escapeHtml, render } from './templates.js';

export function documentBody(text) {
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => (b.startsWith('# ') ? `<h3>${escapeHtml(b.slice(2))}</h3>` : `<p>${escapeHtml(b).replace(/\n/g, '<br>')}</p>`)).join('');
}

export function createInfoPages({ templates, page, html, redirect, news }) {
  const t = templates.pages;
  const show = (req, res, user, template, info, content = template.content) => (html(res, 200, page(req, user, { ...template, ...info }, content)), true);

  function document(req, res, user, heading, path, body) {
    const content = render(t.terms.content, { heading, body });
    if (user) return show(req, res, user, t.terms, { title: heading, path }, content);
    html(res, 200, render(templates.signedOut, { title: heading, pageCss: t.terms.pageCss, content }));
    return true;
  }

  const post = (n) => `<div id="post-${n.id ?? ''}"><h3>${n.own ? escapeHtml(n.title) : `<a href="${escapeHtml(n.url)}" class=text-link>${escapeHtml(n.title)}</a>`}</h3>${n.date ? `<p class=text-date-hint>${new Date(n.date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' })}</p>` : ''}${documentBody(n.body ?? '')}</div>`;

  function failure(req, res, user, status, errorTitle, errorMessage) {
    const template = t.requesterror;
    const content = render(template.content, { errorCode: status, errorTitle, errorMessage });
    const body = user
      ? page(req, user, { ...template, title: 'Ryzon', path: '/request-error' }, content)
      : render(templates.signedOut, { title: errorMessage, pageCss: template.pageCss, content });
    html(res, status, body);
  }

  async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/transactions') return redirect(res, '/my/money.aspx'), true;
      if (lower === '/my/money.aspx') return show(req, res, user, t.money, { title: 'Money', path: '/my/money.aspx' }, render(t.money.content, { userId: user.id }));
      if (/^\/upgrades\/robux(\.aspx)?$/.test(lower)) return show(req, res, user, t.robux2019, { title: 'Buy Robux', path: '/upgrades/robux' });
      if (/^\/(premium\/membership|upgrades\/buildersclubmemberships\.aspx)$/.test(lower)) return show(req, res, user, t.membership, { title: 'Builders Club', path: '/premium/membership' });
      if (lower === '/info/roblox-badges' || lower === '/badges.aspx') return show(req, res, user, t.robloxbadges, { title: 'Badges', path: '/info/roblox-badges' });
      if (lower === '/help') {
        redirect(res, '/info/help');
        return true;
      }
      const doc = /^\/info\/(terms|privacy|about|jobs|parents|help)(?:-of-service)?$/.exec(lower)?.[1];
      if (doc) return document(req, res, user, DOCUMENTS[doc], `/info/${doc}`, documentBody(news.text(doc) || 'The owner of this site has not published this page yet.'));
      if (lower === '/info/blog' || lower === '/blog') return document(req, res, user, 'Blog', '/info/blog', news.posts().map(post).join('') || '<p>There is no news yet.</p>');
      if (lower === '/develop/library' || lower === '/develop/library/') {
        redirect(res, `/catalog/?Keyword=${encodeURIComponent(params.get('keyword') ?? '')}`);
        return true;
      }
      return false;
    }
    return false;
  }

  return { handle, failure };
}
