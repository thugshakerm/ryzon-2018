import { readFileSync } from 'node:fs';
import path from 'node:path';
import { escapeHtml, render } from './templates.js';

const PAGE = 20;
const PERIODS = ['day', 'week', 'month', 'year'];
const DOCUMENTS = { terms: 'Terms of Use', privacy: 'Privacy Policy' };

export function documentBody(text) {
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => (b.startsWith('# ') ? `<h3>${escapeHtml(b.slice(2))}</h3>` : `<p>${escapeHtml(b).replace(/\n/g, '<br>')}</p>`)).join('');
}

export function createInfoPages({ market, templates, page, json, html, redirect, form, www, config }) {
  const t = templates.pages;
  const show = (req, res, user, template, info, content = template.content) => (html(res, 200, page(req, user, { ...template, ...info }, content)), true);

  function text(name) {
    try {
      return readFileSync(path.join(path.dirname(config.newsFile), `${name}.txt`), 'utf8').trim();
    } catch {
      return '';
    }
  }

  function transactions(user, type, start) {
    const list = type === 'purchase' ? market.purchases(user.id) : [];
    const rows = list.slice(start, start + PAGE);
    return {
      Data: rows.map((r) => JSON.stringify({ Date: new Date(r.at).toLocaleDateString('en-US', { timeZone: 'UTC' }), Member: 'Roblox', Member_ID: '1', MemberIsGroup: 'False', Description: 'Purchased', Amount: '0', Amount_Class: 'robux', Item_Url: `${www}/${r.item.kind === 'bundle' ? 'bundles' : 'catalog'}/${r.item.id}`, Item_Name: escapeHtml(r.item.name), Has_Payments: false, Successful_Payments: 0, Sale_ID: start })),
      StartIndex: String(start + rows.length),
      TotalCount: String(list.length),
    };
  }

  return async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/money.aspx' || lower === '/transactions') return show(req, res, user, t.money, { title: 'Money', path: '/my/money.aspx' });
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
    const call = /^\/my\/money\.aspx\/(getmytransactions|getsummary|getmyitemtrades)$/.exec(lower)?.[1];
    if (!call || req.method !== 'POST') return false;
    const body = await form(req);
    let answer;
    if (call === 'getmytransactions') answer = transactions(user, body.get('transactiontype'), Math.max(0, Math.floor(Number(body.get('startindex'))) || 0));
    else if (call === 'getmyitemtrades') answer = { Data: [], totalCount: '0', tradeWriteEnabled: 'False' };
    else answer = PERIODS.includes(body.get('timeperiod')) ? { BCStipend: '', BCStipendBonus: '', R_SaleOfGoods: '', CurrencyPurchase: '', R_TradeSystem: '', PromotedPageConversionRevenue: '', GamePageConversionRevenue: '', R_PendingSales: '', R_GroupPayouts: '', R_Total: '0', T_Total: '' } : { HasCurrencyOperationError: true, CurrencyOperationErrorMessage: 'Pick a time period.' };
    json(res, 200, { d: JSON.stringify(answer) });
    return true;
  };
}
