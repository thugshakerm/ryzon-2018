import { bars, card, icon, pill } from './adminview.js';
import { numbered } from './db.js';
import { MEMBERSHIPS } from './economy.js';
import { REASONS } from './reports.js';
import { ageOn } from './settings.js';
import { ACTIONS, actionOf, ROLES } from './staff.js';
import { escapeHtml as e } from './templates.js';

const PAGE = 25;
const DAY = 24 * 60 * 60 * 1000;
const KINDS = { purchase: 'Purchase', sale: 'Sale of Goods', trade: 'Trade', currency: 'Robux added or removed', grouppayout: 'Group payout', stipend: 'Builders Club stipend', bonus: 'Joining bonus' };
const number = (n) => (Number(n ?? 0) || 0).toLocaleString('en-US');
const words = (text) => String(text).replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, (m, a, b) => `${a} ${b.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());

export function createUserFile({ review, uploadOf, db, now, site, staff, games, economy, market, groups, products, avatars, social, image, ui, history, when, person }) {
  const { table, field, text, select, action, pager } = ui;
  const www = site.origin('www');
  const REPORT = "SELECT r.*, u.username AS reporter, t.username AS target FROM abuse_reports r LEFT JOIN users u ON u.id = r.reporter_id LEFT JOIN users t ON t.id = r.target_id AND r.kind IN ('user', 'userprofile', 'ingame')";
  const mine = "r.kind IN ('user', 'userprofile', 'ingame') AND r.target_id = ?";
  const q = {
    user: db.prepare('SELECT id, username, birthday, gender, robux, status, about, created_at AS created FROM users WHERE id = ?'),
    about: db.prepare(`${REPORT} WHERE ${mine} ORDER BY r.id DESC LIMIT 50`),
    sent: db.prepare(`${REPORT} WHERE r.reporter_id = ? ORDER BY r.id DESC LIMIT 50`),
    aboutCount: db.prepare(`SELECT COUNT(*) AS n FROM abuse_reports r WHERE ${mine}`),
    punished: db.prepare('SELECT COUNT(*) AS n FROM moderations WHERE user_id = ?'),
    ledger: db.prepare('SELECT l.*, u.username AS other FROM ledger l LEFT JOIN users u ON u.id = l.other_id WHERE l.user_id = ? ORDER BY l.id DESC LIMIT ? OFFSET ?'),
    ledgerCount: db.prepare('SELECT COUNT(*) AS n FROM ledger WHERE user_id = ?'),
    totals: db.prepare('SELECT kind, COUNT(*) AS n, SUM(MAX(amount, 0)) AS gained, SUM(MIN(amount, 0)) AS spent FROM ledger WHERE user_id = ? GROUP BY kind ORDER BY COUNT(*) DESC'),
    gained: db.prepare('SELECT created_at AS at, amount AS value FROM ledger WHERE user_id = ? AND amount > 0 AND created_at >= ?'),
    spent: db.prepare('SELECT created_at AS at, -amount AS value FROM ledger WHERE user_id = ? AND amount < 0 AND created_at >= ?'),
    partners: db.prepare('SELECT l.other_id AS id, u.username, COUNT(*) AS n, SUM(MAX(l.amount, 0)) AS gained, SUM(MIN(l.amount, 0)) AS spent FROM ledger l JOIN users u ON u.id = l.other_id WHERE l.user_id = ? GROUP BY l.other_id ORDER BY SUM(ABS(l.amount)) DESC LIMIT 10'),
    trades: numbered(db, 'SELECT t.*, s.username AS sender, r.username AS recipient FROM trades t JOIN users s ON s.id = t.sender_id JOIN users r ON r.id = t.recipient_id WHERE t.sender_id = ?1 OR t.recipient_id = ?1 ORDER BY t.id DESC LIMIT ?2 OFFSET ?3'),
    tradeCount: numbered(db, 'SELECT COUNT(*) AS n FROM trades WHERE sender_id = ?1 OR recipient_id = ?1'),
    tradeItems: db.prepare('SELECT * FROM trade_items WHERE trade_id = ?'),
    sessions: db.prepare('SELECT expires_at AS expires FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY expires_at DESC'),
    settings: db.prepare('SELECT name, value FROM user_settings WHERE user_id = ? ORDER BY name'),
    messages: numbered(db, 'SELECT COALESCE(SUM(sender_id = ?1), 0) AS sent, COALESCE(SUM(recipient_id = ?1), 0) AS received FROM messages WHERE sender_id = ?1 OR recipient_id = ?1'),
    blocked: db.prepare('SELECT u.id, u.username FROM friend_links b JOIN users u ON u.id = b.other_id WHERE b.kind = \'block\' AND b.user_id = ?'),
    blockedBy: db.prepare('SELECT COUNT(*) AS n FROM friend_links WHERE kind = \'block\' AND other_id = ?'),
    outfits: db.prepare('SELECT name FROM outfits WHERE user_id = ? ORDER BY id DESC'),
    visits: db.prepare('SELECT place_id AS id, visited_at AS at FROM place_visits WHERE user_id = ? ORDER BY visited_at DESC LIMIT 25'),
  };
  const worth = (item) => item?.average ?? item?.price ?? 0;
  const itemLink = (kind, id, name) => (id && name ? `<a href="/${kind === 'bundle' ? 'bundles' : 'catalog'}/${id}/item">${e(name)}</a>` : e(name ?? ''));
  const picture = (kind, id) => `<img class=thing alt="" loading=lazy src="${www}/${kind === 'bundle' ? 'bundle-thumbnail/image?bundleId' : 'asset-thumbnail/image?assetId'}=${id}&amp;width=150&amp;height=150&amp;format=png">`;
  const robux = (n) => `<span class="${n > 0 ? 'up' : n < 0 ? 'down' : ''}">${n > 0 ? '+' : ''}${number(n)}</span>`;
  const facts = (list) => `<dl class=list>${list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v === '' || v === null || v === undefined ? '<i>None</i>' : v}</dd></div>`).join('')}</dl>`;
  const people = (list, empty) => (list.length ? `<div class=people>${list.slice(0, 60).map((p) => `<a href="/admin/users/${p.id}"><img alt="" loading=lazy src="${e(image('headshot', p.id, 60))}">${e(p.username)}</a>`).join('')}</div>${list.length > 60 ? `<p class=note>and ${number(list.length - 60)} more</p>` : ''}` : `<p class=empty>${empty}</p>`);
  const since = (ms) => {
    const days = Math.floor((now() - ms) / DAY);
    if (days < 1) return 'today';
    if (days < 60) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
    return days < 730 ? `${Math.floor(days / 30.44)} months ago` : `${Math.floor(days / 365.25)} years ago`;
  };
  const gameLink = (g) => `<a href="/games/${g.id}/${g.slug}">${e(g.name)}</a>`;

  function side(trade, userId) {
    const items = q.tradeItems.all(trade.id).filter((i) => i.user_id === userId);
    const cash = trade.sender_id === userId ? trade.sender_robux : trade.recipient_robux;
    const value = items.reduce((n, i) => n + (i.average ?? worth(economy.item(i.item_id))), cash);
    const names = items.map((i) => `${itemLink('asset', i.item_id, economy.item(i.item_id)?.name ?? `Item ${i.item_id}`)}${i.serial ? ` #${i.serial}` : ''}`);
    if (cash) names.push(`R$ ${number(cash)}`);
    return { value, body: names.join('<br>') || '<i>Nothing</i>' };
  }

  function tradeRow(t, id) {
    const partner = t.sender_id === id ? [t.recipient_id, t.recipient] : [t.sender_id, t.sender];
    const [gave, got] = [side(t, id), side(t, partner[0])];
    const uneven = Math.max(gave.value, got.value) > 2 * Math.max(1, Math.min(gave.value, got.value));
    return [when(t.created_at), person(...partner), gave.body, got.body, robux(got.value - gave.value), `${pill({ Finished: 'Completed' }[t.status] ?? t.status, t.status === 'Finished' ? 'good' : '')}${uneven ? ` ${pill('Uneven', 'warn')}` : ''}`];
  }

  const line = (r) => {
    const label = KINDS[r.kind] ?? words(r.kind);
    return r.item_name ? `${label}: ${itemLink(r.item_kind, r.item_id, r.item_name)}` : label;
  };

  function timeline(u) {
    const events = [
      { at: Date.parse(u.created), glyph: 'users', text: 'Joined Ryzon' },
      ...q.ledger.all(u.id, 25, 0).map((r) => ({ at: r.created_at, glyph: 'items', text: `${line(r)}${r.other ? ` with ${person(r.other_id, r.other)}` : ''}`, extra: r.amount ? robux(r.amount) : '' })),
      ...staff.history(u.id).map((h) => ({ at: h.created_at, glyph: 'bans', text: `${e(actionOf(h.kind).heading)} by ${e(h.moderator ?? 'staff')}: ${e(h.reason)}` })),
      ...q.about.all(u.id).map((r) => ({ at: r.created_at, glyph: 'reports', text: `Reported by ${person(r.reporter_id, r.reporter) || 'a game server'}: ${e(r.reason)}` })),
      ...q.sent.all(u.id).map((r) => ({ at: r.created_at, glyph: 'reports', text: `Reported ${person(r.target_id, r.target) || e(`${r.kind} ${r.target_id}`)}: ${e(r.reason)}` })),
      ...q.trades.all(u.id, 25, 0).map((t) => ({ at: t.created_at, glyph: 'trade', text: t.sender_id === u.id ? `Sent a trade to ${person(t.recipient_id, t.recipient)}` : `Received a trade from ${person(t.sender_id, t.sender)}`, extra: pill(t.status === 'Finished' ? 'Completed' : t.status) })),
      ...q.visits.all(u.id).map((v) => ({ at: v.at, glyph: 'games', text: `Played ${games.game(v.id) ? gameLink(games.game(v.id)) : 'a deleted game'}` })),
    ].sort((a, b) => b.at - a.at).slice(0, 20);
    return `<ol class=events>${events.map((x) => `<li>${icon(x.glyph, 16)}<span>${x.text}</span>${x.extra ?? ''}<time>${when(x.at)}</time></li>`).join('')}</ol>`;
  }

  const punishments = (u) => table(['ID', 'Punishment Type', 'Moderator', 'Action Date', 'Expires', 'Reason', 'Note', 'Message', 'Offensive Item', 'Lifted'], staff.history(u.id).map((h) => [h.id, actionOf(h.kind).heading, h.moderator ? person(h.by_id, h.moderator) : '', when(h.created_at), when(h.until), e(h.reason), e(h.note), e(h.message), e(h.item), when(h.closed_at)]), 'There are no punishments against this user.');
  const reportRows = (list, about) => table(['Date', about ? 'From' : 'About', 'Reason', 'Comment', 'State'], list.map((r) => [when(r.created_at), about ? person(r.reporter_id, r.reporter) || 'Game server' : person(r.target_id, r.target) || e(`${r.kind} ${r.target_id}`), e(r.reason), `<div class=quote>${e(r.comment)}</div>`, r.closed_at ? pill('Closed') : pill('Open', 'warn')]), about ? 'Nobody has reported this user.' : 'This user has not reported anyone.');

  const TABS = [
    ['', 'Overview', 1, () => null, (u, c) => {
      const avatar = avatars.get(u.id);
      const worn = avatar.assets.map((a) => `<a class=tile href="/catalog/${a.id}/item">${picture('asset', a.id)}<span>${e(a.name)}</span></a>`).join('');
      const age = ageOn(u.birthday, now());
      return `<div class=grid2><div class=column>${card('Profile', facts([['Username', e(u.username)], ['User ID', u.id], ['Joined', `${when(Date.parse(u.created))} (${since(Date.parse(u.created))})`], ['Birthday', `${e(u.birthday)} (age ${age})`], ['Age group', age < 13 ? pill('Under 13', 'warn') : '13 or older'], ['Gender', { 2: 'Male', 3: 'Female' }[u.gender] ?? 'Not set'], ['Status', e(u.status)], ['About', u.about && `<div class=quote>${e(u.about)}</div>`]]))}
${card('Account', facts([['Role', e(ROLES[c.rank] || 'Player')], ['Membership', e(MEMBERSHIPS[c.member].label || 'None')], ['Active sessions', number(c.sessions.length)], ['Messages sent', number(c.messages.sent)], ['Messages received', number(c.messages.received)], ['Users blocked', number(c.blocked.length)], ['Blocked by', number(q.blockedBy.get(u.id).n)]]))}</div>
<div class=column>${card('Latest activity', timeline(u))}</div></div>${card(`Wearing (${avatar.assets.length})`, `${worn ? `<div class=tiles>${worn}</div>` : '<p class=empty>Nothing.</p>'}${facts([['Avatar type', e(avatar.type)], ...Object.entries(avatar.scales).map(([k, v]) => [e(`${words(k)} scale`), e(v)]), ['Saved outfits', q.outfits.all(u.id).map((o) => e(o.name)).join(', ')]])}`, 'wide')}`;
    }],
    ['moderation', 'Moderation', 1, (c) => c.punished + c.reports, (u, c) => {
      const m = c.moderation;
      const radios = [['none', 'None'], ...Object.entries(ACTIONS).map(([k, a]) => [k, a.label])].map(([k, l]) => `<label><input type=radio name=kind value=${k}${k === (m?.kind ?? 'none') ? ' checked' : ''}> ${l}</label>`).join('');
      const form = c.may ? action(`/admin/users/${u.id}/moderate`, '', `<fieldset class=radios><legend>Account State override:</legend>${radios}</fieldset>${field('Reason', select('reason', REASONS.map((r) => [r, r]), m?.reason))}${field('Moderation Note (only staff see this)', text('note', '', 'maxlength=500'))}${field('Message to User', '<textarea name=message rows=3 maxlength=500></textarea>')}${field('Offensive Item (what they wrote, shown to them)', '<textarea name=item rows=2 maxlength=500></textarea>')}`, 'Submit', { negative: true, confirm: `Change the account state of ${u.username}?` }) : '<p>You can only moderate people below your own role.</p>';
      return `<div class=grid2>${card('Moderate', form)}${card('Account state', facts([['Now', m ? pill(actionOf(m.kind).heading, 'bad') : pill('In good standing', 'good')], ['Since', when(m?.created_at)], ['Ends', m ? (m.until === null ? 'Never' : m.until <= now() ? 'When the user agrees to the rules' : when(m.until)) : ''], ['Reason', e(m?.reason ?? '')], ['Punishments', number(c.punished)], ['Reports against them', number(c.reports)], ['Reports they sent', number(q.sent.all(u.id).length)]]))}</div>
${card('Punishments', punishments(u), 'wide')}${card('Reports against them', reportRows(q.about.all(u.id), true), 'wide')}${card('Reports they sent', reportRows(q.sent.all(u.id), false), 'wide')}${card('Uploaded pictures', table(['', 'Date', 'Type', 'For', 'State', 'Reason'], review.byUser(u.id).map((r) => [`<img class=thing alt="" src="/admin/assets/${r.id}/picture">`, when(r.created_at), e(uploadOf(r).label), e(uploadOf(r).name), pill({ InReview: 'In review', Completed: 'Approved', Blocked: 'Blocked' }[r.state], { InReview: 'warn', Completed: 'good', Blocked: 'bad' }[r.state]), e(r.reason)]), 'No uploads.'), 'wide')}`;
    }],
    ['robux', 'Robux', 1, () => null, (u, c, params, at) => {
      const totals = q.totals.all(u.id);
      const rows = q.ledger.all(u.id, PAGE, (at - 1) * PAGE).map((r) => [when(r.created_at), line(r), person(r.other_id, r.other), robux(r.amount), r.release_at ? pill(`Pending until ${when(r.release_at)}`, 'warn') : '']);
      const forms = c.rank2 ? `${card('Change Robux', action(`/admin/users/${u.id}/robux`, '', field('Amount (use a minus sign to take Robux)', text('amount', '', 'required inputmode=numeric')), 'Change Robux'))}${card('Membership', action(`/admin/users/${u.id}/membership`, '', field('Level', select('level', MEMBERSHIPS.map((x, i) => [i, x.label || 'None']), c.member)), 'Save'))}` : '';
      const usual = [{ all: (start) => q.gained.all(u.id, start) }, { all: (start) => q.spent.all(u.id, start) }];
      return `<div class=grid2>${card('Totals', table(['Type', 'Times', 'Gained', 'Spent'], totals.map((t) => [e(KINDS[t.kind] ?? words(t.kind)), number(t.n), number(t.gained), number(-t.spent)]), 'No transactions.'))}${card('Biggest partners', table(['User', 'Times', 'Gained from', 'Paid to'], q.partners.all(u.id).map((p) => [person(p.id, p.username), number(p.n), number(p.gained), number(-p.spent)]), 'No dealings with other users.'))}${forms}</div>
${bars('Robux gained, last 30 days', history('month', usual[0]), 'Robux')}${bars('Robux spent, last 30 days', history('month', usual[1]), 'Robux')}${card(`Transactions (${number(q.ledgerCount.get(u.id).n)})`, table(['Date', 'Type', 'With', 'Amount', ''], rows, 'No transactions.') + pager(`/admin/users/${u.id}?tab=robux&`, at, q.ledgerCount.get(u.id).n), 'wide')}`;
    }],
    ['items', 'Items', 1, (c) => c.copies.length + c.plain.length, (u, c, params, at) => {
      const copies = [...c.copies].sort((a, b) => worth(b.item) - worth(a.item));
      const rows = copies.slice((at - 1) * PAGE, at * PAGE).map((a) => [picture('asset', a.itemId), itemLink('asset', a.itemId, a.item.name), a.serial ? `#${number(a.serial)} of ${number(a.item.stock)}` : '', number(worth(a.item)), a.price ? `R$ ${number(a.price)}` : '', when(a.created)]);
      const tiles = c.plain.slice(0, 120).map((i) => `<a class=tile href="/${i.kind === 'bundle' ? 'bundles' : 'catalog'}/${i.id}/item">${picture(i.kind, i.id)}<span>${e(i.name)}</span></a>`).join('');
      const give = c.rank2 ? card('Give or take an item', action(`/admin/users/${u.id}/item`, '', `${field('Asset ID', text('id', '', 'required inputmode=numeric'))}${field('Action', select('mode', [['give', 'Give'], ['take', 'Take']]))}`, 'Save')) : '';
      const passes = ['badge', 'gamepass'].map((kind) => [kind, products.owned(u.id, kind)]);
      return `<div class=grid2>${card('Collection', facts([['Limited copies', number(c.copies.length)], ['Different limiteds', number(new Set(c.copies.map((a) => a.itemId)).size)], ['Total value', `R$ ${number(c.value)}`], ['On sale now', number(c.copies.filter((a) => a.price).length)], ['Other items', number(c.plain.length)], ...passes.map(([kind, list]) => [kind === 'badge' ? 'Game badges' : 'Game passes', number(list.length)])]))}${give}</div>
${card('Limiteds', table(['', 'Item', 'Serial', 'Value', 'Selling for', 'Got it'], rows, 'No limiteds.') + pager(`/admin/users/${u.id}?tab=items&`, at, copies.length), 'wide')}${card('Everything else', tiles ? `<div class=tiles>${tiles}</div>${c.plain.length > 120 ? `<p class=note>and ${number(c.plain.length - 120)} more</p>` : ''}` : '<p class=empty>No other items.</p>', 'wide')}`;
    }],
    ['trades', 'Trades', 1, (c) => c.trades, (u, c, params, at) => card('Trades', `<p class=note>Values use each item's recent average price at the time of the trade. Uneven means one side was worth more than double the other.</p>${table(['Date', 'With', 'Gave', 'Got', 'Difference', 'State'], q.trades.all(u.id, PAGE, (at - 1) * PAGE).map((t) => tradeRow(t, u.id)), 'No trades.')}${pager(`/admin/users/${u.id}?tab=trades&`, at, c.trades)}`, 'wide')],
    ['social', 'Social', 1, (c) => c.friends.length, (u, c) => {
      const list = groups.of(u.id);
      return `${card(`Friends (${c.friends.length})`, people(c.friends, 'No friends yet.'), 'wide')}<div class=grid2>${card(`Followers (${social.followers(u.id).length})`, people(social.followers(u.id), 'No followers.'))}${card(`Following (${social.following(u.id).length})`, people(social.following(u.id), 'Not following anyone.'))}${card('Friend requests sent', people(social.sent(u.id), 'None waiting.'))}${card('Blocked users', people(c.blocked, 'Nobody is blocked.'))}</div>${card(`Groups (${list.length})`, table(['Group', 'Role', 'Rank', 'Members'], list.map((g) => [`<a href="/groups/${g.id}">${e(g.name)}</a>`, e(g.role), g.rank, number(g.members)]), 'Not in any groups.'), 'wide')}`;
    }],
    ['games', 'Games', 1, (c) => c.created.length, (u, c) => `${card('Created', table(['ID', 'Name', 'Playing', 'Visits', 'Updated', 'State'], c.created.map((g) => [g.id, gameLink(g), number(g.players), number(g.visits), when(g.updated), staff.takedown(g.id) ? pill('Taken down', 'bad') : pill('Public', 'good')]), 'No games.'), 'wide')}<div class=grid2>${card('Recently played', table(['Game', 'Last played'], q.visits.all(u.id).filter((v) => games.game(v.id)).map((v) => [gameLink(games.game(v.id)), when(v.at)]), 'Nothing yet.'))}${card('Favorites', table(['Game', 'Visits'], games.favoritesOf(u.id, 50).map((g) => [gameLink(g), number(g.visits)]), 'No favorites.'))}</div>`],
    ['account', 'Account', 1, () => null, (u, c) => {
      const tools = c.may ? `${card('Actions', `${action(`/admin/users/${u.id}/signout`, '', '', 'Sign Out Everywhere', { plain: true, confirm: `Sign ${u.username} out of every device?` })}${action(`/admin/users/${u.id}/clear`, '', '', 'Clear Status and About', { plain: true })}${c.rank2 ? action(`/admin/users/${u.id}/resetlink`, '', '', 'Make Password Reset Link', { plain: true }) + action(`/admin/users/${u.id}/password`, '', '', 'Reset Password', { plain: true, confirm: `Give ${u.username} a new password? The old one stops working and they are signed out everywhere.` }) : ''}`, 'stack')}${card('Send a message', action(`/admin/users/${u.id}/message`, '', `${field('Subject', text('subject', '', 'required maxlength=200'))}${field('Message', '<textarea name=body rows=5 maxlength=5000 required></textarea>')}`, 'Send'))}` : card('Actions', '<p>You can only do this for people below your own role.</p>');
      return `<div class=grid2><div class=column>${tools}</div><div class=column>${card(`Active sessions (${c.sessions.length})`, table(['', 'Ends'], c.sessions.map((s, i) => [i + 1, when(s.expires)]), 'Not signed in anywhere.'))}${card('Settings', q.settings.all(u.id).length ? facts(q.settings.all(u.id).map((s) => [e(words(s.name)), e(s.value)])) : '<p class=empty>Everything is on its default.</p>')}</div></div>`;
    }],
  ];

  return function file(viewer, id, params) {
    const u = q.user.get(id);
    if (!u) return null;
    const copies = economy.ownedAll(id);
    const c = {
      rank: staff.rank(id), rank2: viewer >= 2, may: viewer > staff.rank(id), member: economy.membershipOf(id), moderation: staff.moderation(id), copies,
      plain: market.inventory(id).filter((i) => !i.copyId), value: copies.reduce((n, a) => n + worth(a.item), 0), friends: social.friends(id), created: games.createdBy(id),
      sessions: q.sessions.all(id, now()), messages: q.messages.get(id), blocked: q.blocked.all(id), punished: q.punished.get(id).n, reports: q.aboutCount.get(id).n, trades: q.tradeCount.get(id).n,
    };
    const at = games.presence(id);
    const place = at.placeId ? games.game(at.placeId) : null;
    const chosen = TABS.find((t) => t[0] === (params.get('tab') ?? '')) ?? TABS[0];
    const number1 = Number(params.get('page'));
    const page = Number.isSafeInteger(number1) && number1 > 0 ? number1 : 1;
    let body;
    try {
      body = chosen[4](u, c, params, page);
    } catch (err) {
      console.error('admin tab failed:', id, chosen[1], err);
      body = ui.failure(err);
    }
    const metrics = [['Robux', number(u.robux), 'robux'], ['Limiteds value', number(c.value), 'items'], ['Friends', number(c.friends.length), 'social'], ['Trades', number(c.trades), 'trades'], ['Place visits', number(c.created.reduce((n, g) => n + g.visits, 0)), 'games'], ['Reports against', number(c.reports), 'moderation'], ['Punishments', number(c.punished), 'moderation']];
    const to = (tab) => `/admin/users/${id}${tab && `?tab=${tab}`}`;
    return [u.username, `<section class="card hero"><img alt="" src="${e(image('avatar', id, 352))}"><div><h1>${e(u.username)}</h1><p class=pills>${pill(c.rank ? ROLES[c.rank] : 'Player', c.rank ? 'staff' : '')}${pill(MEMBERSHIPS[c.member].label)}${place ? pill(`Playing ${place.name}`, 'good') : at.online ? pill('Online', 'good') : pill('Offline')}${c.moderation ? pill(actionOf(c.moderation.kind).heading, 'bad') : ''}</p>${u.status ? `<p class=status>“${e(u.status)}”</p>` : ''}<p class=note>User ID ${id} · Joined ${since(Date.parse(u.created))}</p><p class=links><a class=btn href="/users/${id}/profile">View Profile</a><a class=btn href="/users/${id}/inventory">Inventory</a>${c.may ? `<a class="btn stop" href="${to('moderation')}">Moderate</a>` : ''}</p></div><dl>${metrics.map(([k, v, tab]) => `<a href="${to(tab)}"><dd>${v}</dd><dt>${k}</dt></a>`).join('')}</dl></section>
<nav class=tabs aria-label="User file">${TABS.map((t) => `<a href="${to(t[0])}"${t === chosen ? ' aria-current=page' : ''}>${t[1]}${t[3](c) ? ` <span>${number(t[3](c))}</span>` : ''}</a>`).join('')}</nav>${body}`];
  };
}
