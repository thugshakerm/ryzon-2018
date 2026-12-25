import { fee } from './economy.js';
import { escapeHtml } from './templates.js';

const PAGE = 14;
const ROWS = 20;
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const NONE = '--';
const TRADE_TYPES = [[0, 'All'], [8, 'Hat'], [41, 'Hair'], [42, 'Face Accessory'], [43, 'Neck'], [44, 'Shoulder'], [45, 'Front'], [46, 'Back'], [47, 'Waist'], [18, 'Face'], [19, 'Gear']];
const STATUS = { Finished: 'Completed' };
const PERIODS = ['day', 'week', 'month', 'year'];
const shortDate = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'numeric', day: 'numeric', year: '2-digit' });
const digits = (n) => Number(n).toLocaleString('en-US');

export function createTrading({ groupOf = () => null, market, avatars, messages, names, page, json, html, csrfOk, form, www, cdn, image, templates, version, user: userOf }) {
  const { economy } = market;
  const { link, picture, profileUrl } = names;

  const describe = (asset, item, average = item.average) => ({
    UserAssetID: asset.id, Name: item.name, ItemLink: link(item), ImageLink: picture(item, 110), AveragePrice: average ?? NONE, OriginalPrice: item.original ?? NONE,
    SerialNumber: asset.serial ?? NONE, SerialNumberTotal: item.unique ? item.stock : NONE, MembershipLevel: BLANK,
  });

  function release(trade, itemIds) {
    for (const id of [trade.senderId, trade.recipientId]) for (const itemId of itemIds) if (!economy.owned(id, itemId).length) avatars.remove(id, itemId);
  }

  function pull(userId, id) {
    const trade = economy.getTrade(userId, id);
    if (!trade) return null;
    const offer = (agent, robux) => {
      const mine = trade.items.filter((i) => i.userId === agent);
      return {
        AgentID: agent, OfferRobux: robux, OfferValue: mine.reduce((n, i) => n + (i.average ?? 0), 0) + robux - (agent === userId ? 0 : fee(robux)),
        OfferList: mine.map((i) => (i.missing || !i.item ? { UserAssetID: 0 } : describe({ id: i.assetId, serial: i.serial }, i.item, i.average))),
      };
    };
    return { AgentOfferList: [offer(trade.senderId, trade.senderRobux), offer(trade.recipientId, trade.recipientRobux)], IsActive: trade.status === 'Open' && trade.recipientId === userId, StatusType: trade.status, Expiration: `/Date(${trade.expires})/` };
  }

  const notify = (from, to, subject, body) => messages.notify(from.id, to.id, subject, `Hi ${to.username},\n\n${body}\n\nYou can view your trades on the Trade page:\n${www}/My/Money.aspx#/#TradeItems_tab`);

  async function command(req, res, user) {
    const f = await form(req);
    const cmd = f.get('cmd');
    const id = Number(f.get('tradeid'));
    const fail = (msg) => json(res, 200, { success: false, msg, data: '' });
    const done = (data = '') => json(res, 200, { success: true, msg: '', data });
    if (cmd === 'pull') {
      const data = pull(user.id, id);
      return data ? done(JSON.stringify(data)) : fail('This trade could not be found');
    }
    if (!csrfOk(req, res)) return undefined;
    if (cmd === 'maketrade') {
      const answer = economy.acceptTrade(user.id, id);
      if (answer.error) return fail(answer.error);
      release(answer.trade, new Set(economy.getTrade(user.id, id).items.map((i) => i.itemId)));
      notify(user, userOf(answer.trade.senderId), 'Your trade was accepted', `${user.username} accepted your trade.`);
      return done();
    }
    if (cmd === 'decline') {
      const answer = economy.declineTrade(user.id, id);
      if (answer.error) return fail(answer.error);
      if (answer.trade.recipientId === user.id) notify(user, userOf(answer.trade.senderId), 'Your trade was declined', `${user.username} declined your trade.`);
      return done();
    }
    if (cmd === 'send' || cmd === 'counter') {
      let offers;
      try {
        offers = JSON.parse(f.get('tradejson') ?? '')?.AgentOfferList;
      } catch {
        return fail('The trade is not valid.');
      }
      const partner = userOf(Number(f.get('partnerid')));
      if (!partner) return fail('The user could not be found.');
      const answer = economy.sendTrade(user.id, partner.id, offers, cmd === 'counter' ? id : null);
      if (answer.error) return fail(answer.error);
      notify(user, partner, cmd === 'counter' ? `${user.username} countered your trade` : `You have a Trade request from ${user.username}`, cmd === 'counter' ? `${user.username} sent you a counter offer.` : `${user.username} would like to trade with you.`);
      return done(JSON.stringify({ TradeID: answer.id }));
    }
    return fail('The request is not valid.');
  }

  function inventory(user, params) {
    const owner = Number(params.get('userid'));
    if (owner !== user.id && economy.mayTrade(user.id, owner)) return { success: false, msg: 'This inventory is not available.', data: '' };
    const type = Number(params.get('filter')) || 0;
    const start = (Math.max(1, Math.floor(Number(params.get('page')) || 1)) - 1) * PAGE;
    const list = economy.ownedAll(owner).filter((a) => a.item && !a.item.onSale && (!type || a.item.type === type));
    return { success: true, msg: '', data: JSON.stringify({ agentID: owner, totalNumber: list.length, InventoryItems: list.slice(start, start + PAGE).map((a) => describe(a, a.item)) }) };
  }

  function windowPage(user, params) {
    const partner = userOf(Number(params.get('tradepartnerid')));
    const session = Number(params.get('tradesessionid')) || 0;
    const trade = session ? economy.getTrade(user.id, session) : null;
    const problem = !partner ? 'The user could not be found.' : session && !(trade?.status === 'Open' && trade.recipientId === user.id && trade.senderId === partner.id) ? 'This trade is no longer open.' : economy.mayTrade(user.id, partner.id);
    const money = templates.pages.money;
    const from = money.content.indexOf('<div id="InventoryItemTemplate"');
    const itemTemplates = money.content.slice(from, money.content.indexOf('<div id="RobuxTemplate"', from));
    const coin = `<img class="OfferRobux" width="18" height="12" src="${cdn('images')}/a65931a25b2dec839012a81e5d217494.png" alt="RBX">`;
    const offer = (index, id, title) => `<div class="OfferList" list-id="OfferList${index}" data-agent="${id}"><div class="OfferHeaderWrapper"><h3 class="OfferHeader" style="display:inline">${title}</h3><div class="OfferValueContainer">Value: ${coin}<span class="OfferValue">0</span></div></div><div class="OfferItems"></div><div style="clear:both"></div><div class="OfferRobuxWrapper"><span class="RobuxTopLinePositionElement">Plus ${coin} <input class="AddRobuxBox" type="text" maxlength="9" autocomplete="off" placeholder="Robux amount"></span></div></div>`;
    const stock = (id, title) => `<div class="InventoryContainer" data-owner="${id}"><div class="InventoryHeaderWrapper"><span class="InventoryHeader">${title}</span><div class="InventoryDropDowns"><div class="InventoryDropDownContainer">Category: <select class="InventorySmall">${TRADE_TYPES.map(([v, name]) => `<option value="${v}">${name}</option>`).join('')}</select></div></div></div><div class="InventoryHandle"><div class="InventoryRowContainer"></div></div><div class="PagingContainerDivTop"><span class="paging_previous disabled"></span><div class="paging_wrapper">Page <span class="paging_pagenums_container">1</span> of <span class="paging_total">1</span></div><span class="paging_next disabled"></span></div></div>`;
    const body = problem
      ? `<div class="TradeWindowContainer"><div class="TradeHeader"><span class="ExitText">Close</span></div><div class="status-error">${escapeHtml(problem)}</div></div>`
      : `<div class="TradeWindowContainer" data-user="${user.id}" data-partner="${partner.id}" data-session="${session}"><div class="TradeHeader"><span class="TradingPartner">Trading with <a class="TradePartnerName" target="_blank" href="${profileUrl(partner.id)}">${escapeHtml(partner.username)}</a></span><span class="ExitText">Close</span></div><div class="Inventories">${stock(user.id, 'My Inventory')}<div class="TradeDivider"></div>${stock(partner.id, `${escapeHtml(partner.username)}'s Inventory`)}</div><div class="Offer TradeSystemRobux">${offer(0, user.id, 'Your Offer')}${offer(1, partner.id, 'Your Request')}<div class="SendTrade" role="button" tabindex="0" title="Send Request"></div></div><div class="FeeNote">* A 30% fee will be taken from Robux.</div><div class="status-error" hidden></div></div>${itemTemplates}`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Trade - Ryzon</title>${money.pageCss}<link rel="stylesheet" href="/pages/trade.css?v=${version}"></head><body class="trade-window">${body}<script src="/pages/trade.js?v=${version}"></script></body></html>`;
  }

  function salesData(id) {
    const item = economy.item(id);
    if (!item) return { isValid: false };
    const line = (key) => economy.chart(id).map((d) => `${d.day * 86400000},${d[key]}`).join('|');
    return { isValid: true, data: { AssetId: id, QuantitySold: item.sold, OriginalPrice: item.original, AveragePrice: item.average, HundredEightyDaySalesChart: line('price'), HundredEightyDayVolumeChart: line('volume') } };
  }

  function resellers(params) {
    const item = economy.item(Number(params.get('productid')));
    if (!item) return { isValid: false };
    const start = Math.max(0, Math.floor(Number(params.get('startindex')) || 0));
    const rows = Math.min(50, Math.max(1, Math.floor(Number(params.get('maxrows')) || 10)));
    const list = economy.resellers(item.id, start, rows + 1);
    return { isValid: true, data: { TotalAvailable: item.stock, AreMoreAvailable: list.length > rows, Resellers: list.slice(0, rows).map((a) => ({ SellerId: a.userId, SellerName: a.owner, ProfileUrl: profileUrl(a.userId), Thumbnail: { Final: true, Url: image('headshot', a.userId, 60), RetryUrl: null }, Price: a.price, UserAssetId: a.id, SerialNumber: a.serial })) } };
  }

  function transactions(user, type, start) {
    const kind = { purchase: 'purchase', sale: 'sale', grouppayout: 'grouppayout' }[type];
    const { rows, total } = kind ? economy.history(user.id, kind, ROWS, start) : { rows: [], total: 0 };
    return {
      Data: rows.map((r) => ({ ...r, group: r.groupId ? groupOf(r.groupId) : null })).map((r) => JSON.stringify({
        Date: shortDate(r.at), Member: escapeHtml(r.group?.name ?? r.other ?? 'RYZON'), Member_ID: r.group ? String(-r.groupId) : r.other ? String(r.otherId) : '1', MemberIsGroup: r.group ? 'True' : 'False', Group_ID: r.groupId, Description: { sale: 'Sold', purchase: 'Purchased', grouppayout: '' }[kind],
        Amount: digits(Math.abs(r.amount)), Amount_Class: 'robux', Item_Url: r.itemId ? link({ kind: r.itemKind, id: r.itemId, name: r.itemName ?? '' }) : '', Item_Name: escapeHtml(r.itemName ?? (kind === 'grouppayout' ? 'Group Revenue Payout' : '')), Has_Payments: false, Successful_Payments: 0, Sale_ID: r.id,
      })),
      StartIndex: String(start + rows.length), TotalCount: String(total),
    };
  }

  function summary(user, period) {
    if (!PERIODS.includes(period)) return { HasCurrencyOperationError: true, CurrencyOperationErrorMessage: 'Pick a time period.' };
    const s = economy.summary(user.id, period);
    const show = (n) => (n > 0 ? digits(n) : '');
    const total = ['stipend', 'bonus', 'sale', 'currency', 'trade', 'grouppayout'].reduce((n, k) => n + Math.max(0, s[k] ?? 0), 0);
    return { BCStipend: show(s.stipend), BCStipendBonus: show(s.bonus), R_SaleOfGoods: show(s.sale), CurrencyPurchase: show(s.currency), R_TradeSystem: show(s.trade), PromotedPageConversionRevenue: '', GamePageConversionRevenue: '', R_PendingSales: show(s.pending), R_GroupPayouts: show(s.grouppayout), R_Total: digits(total), T_Total: '' };
  }

  function trades(user, box, start) {
    const found = economy.trades(user.id, box, ROWS, start) ?? { rows: [], total: 0 };
    return {
      Data: found.rows.map((t) => {
        const sent = t.senderId === user.id;
        return JSON.stringify({ Date: shortDate(t.created), Expires: t.status === 'Open' ? shortDate(t.expires) : '', TradePartner: escapeHtml(sent ? t.recipient : t.sender), TradePartnerID: sent ? t.recipientId : t.senderId, Status: STATUS[t.status] ?? t.status, StatusAddon: '', TradeSessionID: t.id });
      }),
      totalCount: String(found.total), tradeWriteEnabled: 'True',
    };
  }

  async function handle(req, res, lower, user, params) {
    const send = (body) => (json(res, 200, body), true);
    if (req.method === 'GET' || req.method === 'HEAD') {
      const sales = /^\/asset\/(\d+)\/sales-data$/.exec(lower);
      if (sales) return send(salesData(Number(sales[1])));
      if (lower === '/asset/resellers') return send(resellers(params));
      if (lower === '/trade/inventoryhandler.ashx') return send(inventory(user, params));
      if (lower === '/trade/tradewindow.aspx') return html(res, 200, windowPage(user, params)), true;
      return false;
    }
    if (req.method !== 'POST') return false;
    const money = /^\/my\/money\.aspx\/(getmytransactions|getsummary|getmyitemtrades)$/.exec(lower)?.[1];
    if (money) {
      const f = await form(req);
      const start = Math.max(0, Math.floor(Number(f.get('startindex'))) || 0);
      economy.settle();
      const answer = money === 'getsummary' ? summary(user, f.get('timeperiod')) : money === 'getmyitemtrades' ? trades(user, f.get('statustype'), start) : transactions(user, f.get('transactiontype'), start);
      return send({ d: JSON.stringify(answer) });
    }
    if (lower === '/trade/tradehandler.ashx') return await command(req, res, user), true;
    if (lower === '/asset/toggle-sale') {
      if (!csrfOk(req, res)) return true;
      const f = await form(req);
      return send({ isValid: economy.toggleSale(user.id, { assetId: Number(f.get('userassetid')), itemId: Number(f.get('assetid')), sell: f.get('sell') === 'true', price: Number(f.get('price')) }) });
    }
    return false;
  }

  function purchase(user, item, { price, copy = 0, seller = 0 }) {
    const answer = copy ? economy.buyCopy(user.id, copy, price, seller) : market.buy(user.id, item, price);
    if (!answer.error && answer.sellerId && !economy.owned(answer.sellerId, item.id).length) avatars.remove(answer.sellerId, item.id);
    return answer;
  }

  return { handle, purchase };
}
