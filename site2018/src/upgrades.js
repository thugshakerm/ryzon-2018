import { MEMBERSHIPS, MEMBER_BONUS } from './economy.js';
import { escapeHtml, render } from './templates.js';

const ROBUX = { 470: 400, 471: 800, 472: 1700, 473: 4500, 474: 10000 };
const PLANS = { 1: [1, 'Monthly'], 34: [2, 'Monthly'], 28: [3, 'Monthly'], 24: [1, 'Annually'], 27: [2, 'Annually'], 33: [3, 'Annually'] };
const ADD_ONS = [1, 34, 28];
const PICTURES = { robux: 'b287f1d2c784965eec5faca26488cb4b', 1: 'ba707f47bb20a1f4804da461fb5d3c31', 2: 'd7eb3ed186e351d99ce8c11503675721', 3: 'ca1d0aef06c5fc06a2d8b23aea5e20d2' };
const DAYS = { Monthly: 30, Annually: 365 };
const DAY = 24 * 60 * 60 * 1000;
const PAGES = { robux: /^\/upgrades\/robux(\.aspx)?$/, club: /^\/(premium\/membership|upgrades\/buildersclubmemberships\.aspx)$/, order: /^\/upgrades\/(paymentmethods|purchase|complete)$/ };

const pick = (table, id) => (Object.hasOwn(table, id) ? table[id] : null);

export function createUpgrades({ templates, economy, page, html, json, csrfOk, form, version, count, cdn, now }) {
  const t = templates.pages;
  const picture = (name) => `${cdn('images')}/${PICTURES[name]}.png`;
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC' });
  const total = (robux, member) => robux + (member ? Math.floor(robux * MEMBER_BONUS) : 0);
  const send = (req, res, user, template, info, content) => (html(res, 200, page(req, user, { ...template, ...info }, content)), true);
  const message = '<div class="status-error form-message" role=alert style=display:none></div>';

  function robuxPage(req, res, user) {
    const member = economy.membershipOf(user.id) > 0;
    const content = member ? t.robux2019.content.replace(/(<div class="robux-bonus-nbc text-footer small">)Want to get (<span class=robux-bonus>[\s\S]*?Bonus Robux<\/span>)[\s\S]*?<\/a>/g, '$1You get $2') : t.robux2019.content;
    return send(req, res, user, t.robux2019, { title: 'Buy Robux', path: '/upgrades/robux' }, content);
  }

  function clubPage(req, res, user) {
    const level = economy.membershipOf(user.id);
    const cancel = level ? `<form data-post=/upgrades/cancel data-next=/premium/membership data-confirm="Cancel your ${MEMBERSHIPS[level].label} membership?">${message}<button type=submit class="btn-medium btn-negative">Cancel Membership</button></form>` : '';
    const content = render(t.membership.content, { active: String(level > 0), cancel })
      .replace(/<a data-pid=(\d+)[^>]*>Free<\/a>/g, (link, id) => (pick(PLANS, id)?.[0] === level ? '<span class="btn-medium btn-disabled-primary">Current</span>' : link));
    return send(req, res, user, t.membership, { title: 'Builders Club', path: '/premium/membership' }, `${content}<script src=/pages/forms.js?v=${version}></script>`);
  }

  function orderPage(req, res, user, id, done) {
    const plan = pick(PLANS, id);
    const robux = pick(ROBUX, id);
    if (!plan && !robux) return false;
    const level = economy.membershipOf(user.id);
    const product = plan ? MEMBERSHIPS[plan[0]].label : `${count(total(robux, level > 0))} Robux`;
    const addOns = robux && !level && !done ? `<div id=supercharge><div>Add monthly <span title="Builders Club members get more Robux when they purchase. If you add Builders Club you’ll get ${count(total(robux, true) - robux)} more Robux today.">Builders Club</span> to your purchase.</div><div id=supercharge-checkboxes>${ADD_ONS.map((ap) => `<div class=form-row-checkbox><input type=checkbox form=order-form id=add-${ap} name=upsell value=${ap} data-name="${escapeHtml(MEMBERSHIPS[PLANS[ap][0]].label)}"> <label for=add-${ap}>Add ${escapeHtml(MEMBERSHIPS[PLANS[ap][0]].label)} for free</label></div>`).join('')}</div></div>` : '<div style=clear:both></div>';
    const order = done
      ? `<div class=status-confirm>${plan ? `${escapeHtml(product)} is now active on your account.` : `${escapeHtml(product)} have been added to your account.`}</div><div id=payment-method-button><a class="btn-medium btn-neutral" href=/home>Continue</a></div>`
      : `<form id=order-form data-post=/upgrades/order><input type=hidden name=ap value=${id}>${message}<div id=payment-method-button><button type=submit class="submit-button btn-medium btn-primary">Submit Order</button> <a class="btn-medium btn-negative" href=${plan ? '/premium/membership' : '/upgrades/robux'}>Cancel</a></div></form>`;
    const content = render(t.payment.content, {
      heading: done ? 'Order Complete' : 'Complete Your Order', product, picture: picture(plan ? plan[0] : 'robux'), supercharge: addOns, order,
      duration: plan ? `<div><h5 class=product-duration>${plan[1]}</h5></div><div><h5 class=product-duration>Renews On: ${day(now() + DAYS[plan[1]] * DAY)}</h5></div>` : '',
    });
    const data = robux ? ` data-robux="${count(robux)} Robux" data-member-robux="${count(total(robux, true))} Robux"` : '';
    return send(req, res, user, t.payment, { title: done ? 'Order Complete' : 'Complete Your Order', path: `/upgrades/${done ? 'complete' : 'paymentmethods'}` }, `<div id=order${data}>${content}</div><script src=/pages/forms.js?v=${version}></script><script src=/pages/order.js?v=${version}></script>`);
  }

  async function post(req, res, lower, user) {
    if (lower !== '/upgrades/order' && lower !== '/upgrades/cancel') return false;
    if (!csrfOk(req, res)) return true;
    if (lower === '/upgrades/cancel') {
      economy.setMembership(user.id, 0);
      json(res, 200, { success: true });
      return true;
    }
    const f = await form(req);
    const plan = pick(PLANS, f.get('ap'));
    const robux = pick(ROBUX, f.get('ap'));
    if (!plan && !robux) return json(res, 400, { success: false, message: 'This product is not available.' }), true;
    const addOn = robux && ADD_ONS.includes(Number(f.get('upsell'))) && !economy.membershipOf(user.id) ? PLANS[f.get('upsell')] : null;
    economy.upgrade(user.id, { robux: robux ?? 0, level: (plan ?? addOn)?.[0] ?? null });
    json(res, 200, { success: true, next: `/upgrades/complete?ap=${f.get('ap')}` });
    return true;
  }

  return async function handle(req, res, lower, user, params) {
    if (req.method === 'POST') return post(req, res, lower, user);
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (PAGES.robux.test(lower)) return robuxPage(req, res, user);
    if (PAGES.club.test(lower)) return clubPage(req, res, user);
    return PAGES.order.test(lower) && orderPage(req, res, user, params.get('ap') ?? '', lower === '/upgrades/complete');
  };
}
