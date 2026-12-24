import { readFileSync } from 'node:fs';
import path from 'node:path';
import { escapeHtml, render } from './templates.js';

const DOCUMENTS = { terms: 'Terms of Use', privacy: 'Privacy Policy' };

export function documentBody(text) {
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => (b.startsWith('# ') ? `<h3>${escapeHtml(b.slice(2))}</h3>` : `<p>${escapeHtml(b).replace(/\n/g, '<br>')}</p>`)).join('');
}

export function createInfoPages({ templates, page, html, redirect, config }) {
  const t = templates.pages;
  const show = (req, res, user, template, info, content = template.content) => (html(res, 200, page(req, user, { ...template, ...info }, content)), true);

  function text(name) {
    try {
      return readFileSync(path.join(path.dirname(config.newsFile), `${name}.txt`), 'utf8').trim();
    } catch {
      return '';
    }
  }

  function failure(req, res, user, status, errorTitle, errorMessage) {
    const template = t.requesterror;
    const content = render(template.content, { errorCode: status, errorTitle, errorMessage });
    const body = user
      ? page(req, user, { ...template, title: 'Roblox', path: '/request-error' }, content)
      : render(templates.signedOut, { title: errorMessage, pageCss: template.pageCss, content });
    html(res, status, body);
  }

  async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/money.aspx' || lower === '/transactions') return show(req, res, user, t.money, { title: 'Money', path: '/my/money.aspx' }, render(t.money.content, { userId: user.id }));
      if (/^\/upgrades\/robux(\.aspx)?$/.test(lower)) return show(req, res, user, t.robux2017, { title: 'Buy Robux', path: '/upgrades/robux' });
      if (/^\/(premium\/membership|upgrades\/buildersclubmemberships\.aspx)$/.test(lower)) return show(req, res, user, t.membership, { title: 'Builders Club', path: '/premium/membership' });
      if (lower === '/info/roblox-badges' || lower === '/badges.aspx') return show(req, res, user, t.robloxbadges, { title: 'Badges', path: '/info/roblox-badges' });
      if (lower === '/help') {
        redirect(res, 'https://en.help.roblox.com/');
        return true;
      }
      const doc = /^\/info\/(terms|privacy)(?:-of-service)?$/.exec(lower)?.[1];
      if (doc) {
        const content = render(t[doc].content, { heading: DOCUMENTS[doc], body: documentBody(text(doc) || 'The owner of this site has not published this document yet.') });
        if (user) return show(req, res, user, t[doc], { title: DOCUMENTS[doc], path: `/info/${doc}` }, content);
        html(res, 200, render(templates.signedOut, { title: DOCUMENTS[doc], pageCss: t[doc].pageCss, content }));
        return true;
      }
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
