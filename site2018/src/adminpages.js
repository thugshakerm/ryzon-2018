import { createCopyAdmin } from './admincopy.js';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createUserFile } from './adminuser.js';
import { hashPassword } from './auth.js';
import { SECTIONS, bars, card, gauge, goto, head, icon, pill, segments, shell } from './adminview.js';
import { productUrl } from './productpages.js';
import { MEMBERSHIPS } from './economy.js';
import { TYPE_NAMES } from './market.js';
import { slug } from './games.js';
import { DOCUMENTS } from './news.js';
import { REASONS } from './reports.js';
import { ACTIONS, actionOf, ROLES } from './staff.js';
import { escapeHtml } from './templates.js';

const PAGE = 25;
const DAY = 24 * 60 * 60 * 1000;
const RANGES = { day: ['Day', 24, DAY / 24], week: ['Week', 7, DAY], month: ['Month', 30, DAY], 90: ['90 days', 90, DAY] };
const REVIEWS = { InReview: 'In review', Completed: 'Approved', Blocked: 'Blocked' };
const CHOICES = ['day', 'week', 'month', '90'].map((id) => [id, RANGES[id][0]]);
const when = (ms) => (ms ? new Date(ms).toLocaleString('en-US', { timeZone: 'UTC', month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const whole = (text) => (/^-?\d{1,12}$/.test(String(text ?? '').trim()) ? Number(text) : null);
const e = escapeHtml;
const failure = (err) => `<section class="card wide"><p>Something in the site's data could not be read. Send this to whoever runs the server:</p><pre class=fault>${e(String(err?.stack ?? err).split('\n').slice(0, 4).map((l) => l.replace(/\(?file:\/\/\S*\/(\w+\.js:\d+)[:\d]*\)?/, '$1').trim()).join('\n'))}</pre></section>`;

export function createAdminPages({ forums, creations, recovery, copier, roblox, feed, review, gameDir, db, now, staff, reports, news, games, gameServers, economy, market, groups, products, avatars, social, messages, site, json, html, form, csrfOk, version, image }) {
  const q = {
    count: db.prepare('SELECT COUNT(*) AS users, COALESCE(SUM(robux), 0) AS robux, COALESCE(SUM(created_at >= ?), 0) AS fresh FROM users'),
    banned: db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM moderations WHERE closed_at IS NULL'),
    find: db.prepare("SELECT id, username, robux, created_at AS created FROM users WHERE username LIKE ? ESCAPE '\\' OR id = ? ORDER BY id = ? DESC, LENGTH(username), username LIMIT ? OFFSET ?"),
    findCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\' OR id = ?"),
    user: db.prepare('SELECT id, username, birthday, robux, status, created_at AS created FROM users WHERE id = ?'),
    byName: db.prepare('SELECT id, username FROM users WHERE username = ?'),
    signOut: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    ids: db.prepare('SELECT id FROM users'),
    joined: db.prepare('SELECT created_at AS at, 1 AS value FROM users WHERE created_at >= ?'),
    spent: db.prepare("SELECT created_at AS at, -amount AS value FROM ledger WHERE kind = 'purchase' AND amount < 0 AND created_at >= ?"),
    reported: db.prepare('SELECT created_at AS at, 1 AS value FROM abuse_reports WHERE created_at >= ?'),
    acted: db.prepare('SELECT created_at AS at, 1 AS value FROM moderations WHERE created_at >= ?'),
    active: db.prepare('SELECT m.*, u.username, b.username AS moderator FROM moderations m JOIN users u ON u.id = m.user_id LEFT JOIN users b ON b.id = m.by_id WHERE m.closed_at IS NULL ORDER BY m.id DESC LIMIT ? OFFSET ?'),
    about: db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'about'"),
    clearStatus: db.prepare("UPDATE users SET status = '' WHERE id = ?"),
  };
  const person = (id, name) => (name ? `<a href="/admin/users/${id}">${e(name)}</a>` : '');
  const table = (heads, rows, empty) => (rows.length ? `<div class=scroll><table><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>` : `<p class=empty>${empty}</p>`);
  const message = '<div class="status-error form-message" role=alert style=display:none></div>';
  const field = (label, control) => `<label class=field><span>${label}</span>${control}</label>`;
  const text = (name, value = '', more = '') => `<input name=${name} value="${e(value)}" ${more}>`;
  const select = (name, options, chosen) => `<select name=${name}>${options.map(([v, l]) => `<option value="${e(v)}"${String(v) === String(chosen) ? ' selected' : ''}>${e(l)}</option>`).join('')}</select>`;
  const action = (to, title, body, button, { confirm = '', negative = false, plain = false } = {}) => `<form data-post="${to}"${confirm ? ` data-confirm="${e(confirm)}"` : ''}>${title ? `<h2>${title}</h2>` : ''}${body}${message}<button type=submit class="btn ${negative ? 'stop' : plain ? '' : 'main'}">${button}</button></form>`;
  const small = (to, label, confirm = '', hidden = '') => `<form class=inline data-post="${to}"${confirm ? ` data-confirm="${e(confirm)}"` : ''}>${hidden}<button type=submit class=btn>${label}</button><span class="status-error form-message" role=alert style=display:none></span></form>`;
  const finder = (to, word, hint) => `<form method=get action=${to} class=finder>${text('q', word, `placeholder="${hint}" aria-label="${hint}"`)}<button type=submit class="btn blue">${icon('search', 15)}Search</button></form>`;
  const pager = (base, at, total, size = PAGE) => {
    const last = Math.max(1, Math.ceil(total / size));
    if (last < 2) return '';
    const link = (n, label) => (n >= 1 && n <= last ? `<a href="${e(`${base}page=${n}`)}">${label}</a>` : `<span>${label}</span>`);
    return `<div class=pages>${link(at - 1, 'Previous')}<b>Page ${at} of ${last}</b>${link(at + 1, 'Next')}</div>`;
  };
  const pageOf = (params) => Math.max(1, whole(params.get('page')) ?? 1);

  const logo = `${site.cdnOrigin('static')}/images/Logo/roblox_logo_11212016.svg`;

  function send(res, user, rank, section, heading, body, crumbs = []) {
    const total = q.ids.all().length;
    html(res, 200, shell({ version, logo, section, heading, crumbs, body, counts: { users: total, assets: review.count('InReview'), reports: reports.openCount(), bans: q.banned.get().n, recovery: rank >= 2 ? recovery.count() : 0, games: games.all().length }, me: { rank, id: user.id, name: user.username, role: ROLES[rank], picture: image('headshot', user.id, 60) } }));
    return true;
  }

  const rangeOf = (params) => (Object.hasOwn(RANGES, params.get('range') ?? '') ? params.get('range') : 'week');

  function history(id, query, iso = false) {
    const [, count, size] = RANGES[id];
    const start = Math.floor(now() / size) * size - (count - 1) * size;
    const hours = size < DAY;
    const at = (ms, options) => new Date(ms).toLocaleString('en-US', { timeZone: 'UTC', ...options });
    const buckets = Array.from({ length: count }, (_, i) => {
      const ms = start + i * size;
      return { value: 0, label: at(ms, hours ? { hour: 'numeric' } : { month: 'short', day: 'numeric' }), full: at(ms, hours ? { month: 'short', day: 'numeric', hour: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' }) };
    });
    for (const row of query.all(iso ? new Date(start).toISOString() : start)) {
      const bucket = buckets[Math.floor(((iso ? Date.parse(row.at) : row.at) - start) / size)];
      if (bucket) bucket.value += row.value;
    }
    return buckets;
  }

  const logRows = (list) => list.map((l) => [when(l.created_at), person(l.staff_id, l.username) || 'Console', e(l.action), e(l.target), e(l.detail)]);
  const LOG = ['Date', 'Staff', 'Action', 'Target', 'Details'];

  const copyAdmin = createCopyAdmin({ playerMade: (id) => Boolean(creations.used(id)), version, cdn: site.cdnOrigin('static'), market, copier, roblox, economy, www: site.origin('www'), log: (...entry) => staff.log(...entry), ui: { table, field, text, select, small, action, pager, person, when } });

  const show = {
    '': (rank, params, me) => {
      const range = rangeOf(params);
      const c = q.count.get(new Date(now() - DAY).toISOString());
      const joined = history(range, q.joined, true);
      const fresh = joined.reduce((n, b) => n + b.value, 0);
      const online = q.ids.all().filter((u) => games.presence(u.id).online).length;
      const open = reports.openCount();
      const closed = reports.count('closed');
      const percent = open + closed ? Math.floor((closed / (open + closed)) * 100) : 100;
      const facts = [['Online', online], ['Games', games.all().length], ['Banned', q.banned.get().n], ['Servers', gameServers.jobs.size]];
      const places = [['/admin/users', 'users', 'Find a user'], ['/admin/assets', 'assets', 'Pending assets'], ['/admin/reports', 'reports', 'Abuse reports'], ...(rank >= 2 ? [['/admin/items', 'items', 'Limiteds'], ['/admin/content', 'content', 'Post news']] : [['/admin/games', 'games', 'Games'], ['/admin/bans', 'bans', 'Bans']])];
      const span = { day: 'in the last day', week: 'this week', month: 'this month', 90: 'in 90 days' }[range];
      return ['Overview', `${head(`<img alt="" src="${e(image('headshot', me.id, 60))}">Hi ${e(me.username)}`, "Here's a quick overview of <b>Ryzon</b>", segments('/admin', CHOICES, range))}
<div class=grid3>${card('Reports', `<div class=safe>${gauge(percent)}<div><b>${open ? `${open.toLocaleString('en-US')} waiting` : 'All caught up'}</b><p>${open + closed ? `${closed.toLocaleString('en-US')} of ${(open + closed).toLocaleString('en-US')} reports handled` : 'Nobody has sent a report yet'}</p><a class="btn blue" href=/admin/reports>Open Reports</a></div></div>`)}
${card('Members', `<div class=big>${c.users.toLocaleString('en-US')}</div><p class=gain>${fresh.toLocaleString('en-US')} joined ${span}</p><dl class=facts>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v.toLocaleString('en-US')}</dd></div>`).join('')}</dl>`)}
${card('Go to', goto(places))}</div>
${bars('New members', joined, 'joined')}
${card('Newest reports', reportTable(reports.page('open', 5, 0)), 'wide')}${rank >= 2 ? card('Latest staff actions', table(LOG, logRows(staff.entries(6)), 'Nothing yet.'), 'wide') : ''}`];
    },
    assets: (rank, params) => {
      const at = pageOf(params);
      const state = Object.hasOwn(REVIEWS, params.get('state') ?? '') ? params.get('state') : 'InReview';
      const tab = (id) => `<a href="/admin/assets?state=${id}"${id === state ? ' aria-current=page' : ''}>${REVIEWS[id]} (${review.count(id)})</a>`;
      const cards = review.list(state, 12, (at - 1) * 12).map((r) => {
        const u = uploadOf(r);
        const approve = state === 'Completed' ? '' : `<form data-post=/admin/assets/${r.id}><input type=hidden name=state value=Completed><button type=submit class="btn main">Approve</button><span class="status-error form-message" role=alert style=display:none></span></form>`;
        const block = state === 'Blocked' ? '' : `<form data-post=/admin/assets/${r.id} class=block><input type=hidden name=state value=Blocked><select name=reason aria-label=Reason>${REASONS.map((x) => `<option>${e(x)}</option>`).join('')}</select><button type=submit class="btn stop">Block</button><span class="status-error form-message" role=alert style=display:none></span></form>`;
        const done = r.reviewed_at ? `<p class=note>${REVIEWS[r.state]} by ${e(r.moderator ?? 'staff')}, ${when(r.reviewed_at)}${r.reason ? `: ${e(r.reason)}` : ''}</p>` : '';
        return `<article class=upload><a class=shot href="/admin/assets/${r.id}/picture" target=_blank><img alt="${e(u.name)}" loading=lazy src="/admin/assets/${r.id}/picture"></a><div><b>${u.url ? `<a href="${e(u.url)}">${e(u.name)}</a>` : e(u.name)}</b><p class=note>${e(u.label)} by ${person(r.user_id, r.username)}<br>${when(r.created_at)}</p>${done}${approve}${block}</div></article>`;
      }).join('');
      return ['Pending Assets', `${head('Pending Assets', 'Pictures players uploaded. Nobody else sees them until they are approved.')}${card('', `<div class=tabs>${Object.keys(REVIEWS).map(tab).join('')}</div>${cards ? `<div class=uploads>${cards}</div>` : `<p class=empty>${state === 'InReview' ? 'Nothing is waiting for review.' : 'Nothing here.'}</p>`}${pager(`/admin/assets?state=${state}&`, at, review.count(state), 12)}`)}`];
    },
    analytics: (rank, params) => {
      const range = rangeOf(params);
      return ['Analytics', head('Analytics', 'What happened on the site, in UTC time', segments('/admin/analytics', CHOICES, range)) + bars('New members', history(range, q.joined, true), 'joined') + bars('Robux spent', history(range, q.spent), 'Robux') + bars('Reports sent', history(range, q.reported), 'reports') + bars('Moderation actions', history(range, q.acted), 'actions')];
    },
    bans: (rank, params) => {
      const at = pageOf(params);
      const rows = q.active.all(PAGE, (at - 1) * PAGE).map((m) => [person(m.user_id, m.username), pill(actionOf(m.kind).heading, 'bad'), e(m.reason), e(m.moderator ?? ''), when(m.created_at), m.until === null ? 'Never' : m.until <= now() ? 'Waiting for the user' : when(m.until), rank > staff.rank(m.user_id) ? small(`/admin/users/${m.user_id}/lift`, 'Lift') : '']);
      return ['Bans', head('Bans', 'Everyone who is warned or banned right now') + card('', table(['User', 'Action', 'Reason', 'By', 'Date', 'Ends', ''], rows, 'Nobody is banned.') + pager('/admin/bans?', at, q.banned.get().n))];
    },
    users: (rank, params) => {
      const word = (params.get('q') ?? '').trim().slice(0, 50);
      const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
      const id = whole(word) ?? -1;
      const at = pageOf(params);
      const rows = q.find.all(like, id, id, PAGE, (at - 1) * PAGE).map((u) => [`<img alt="" src="${e(image('headshot', u.id, 48))}">`, u.id, person(u.id, u.username), Number(u.robux).toLocaleString('en-US'), pill(ROLES[staff.rank(u.id)], 'staff'), pill(staff.moderation(u.id) ? ACTIONS[staff.moderation(u.id).kind].heading : '', 'bad'), when(Date.parse(u.created))]);
      return ['Users', head('Users', 'Look someone up by name or ID') + card('', finder('/admin/users', word, 'Username or ID') + table(['', 'ID', 'Username', 'Robux', 'Role', 'Moderation', 'Joined'], rows, 'No users found.') + pager(`/admin/users?q=${encodeURIComponent(word)}&`, at, q.findCount.get(like, id).n))];
    },
    recovery: (rank, params, me) => {
      const kinds = { password: 'Forgot password', username: 'Forgot username' };
      const rows = recovery.open().map((r) => [
        when(r.created_at), e(r.email), kinds[r.kind] ?? '',
        r.accounts.map((u) => person(u.id, u.username)).join('<br>') || 'No account uses this email',
        `${r.accounts.filter((u) => staff.rank(u.id) < rank).map((u) => small(`/admin/users/${u.id}/resetlink`, `Link for ${e(u.username)}`, `Make a link that lets someone choose a new password for ${u.username}? Only give it to the owner of the account.`)).join(' ')} ${small('/admin/recovery/close', 'Done', '', `<input type=hidden name=email value="${e(r.email)}">`)}`,
      ]);
      const about = recovery.emails ? 'The site emails people their links by itself. Requests show up here only when an email could not be sent.' : 'Email is not set up, so people who forgot their password or username show up here. Set MAIL_HOST and the other MAIL_ lines in .env to have the site email them.';
      return ['Password Resets', head('Password Resets', about) + card('', table(['Date', 'Email', 'Request', 'Accounts', ''], rows, 'Nobody is waiting.'))];
    },
    reports: (rank, params) => {
      const state = params.get('state') === 'closed' ? 'closed' : 'open';
      const at = pageOf(params);
      const tab = (id, label) => `<a href="/admin/reports?state=${id}"${id === state ? ' aria-current=page' : ''}>${label} (${reports.count(id)})</a>`;
      return ['Reports', `${head('Reports', 'What players have reported')}${card('', `<div class=tabs>${tab('open', 'Open')}${tab('closed', 'Closed')}</div>${reportTable(reports.page(state, PAGE, (at - 1) * PAGE))}${pager(`/admin/reports?state=${state}&`, at, reports.count(state))}`)}`];
    },
    games: () => {
      const rows = games.all().sort((a, b) => b.players - a.players || b.visits - a.visits).map((g) => {
        const down = staff.takedown(g.id);
        const job = gameServers.jobs.get(g.id);
        return [g.id, `<a href="/games/${g.id}/${g.slug}">${e(g.name)}</a>`, g.groupId ? `<a href="/${e(g.creatorPath)}">${e(g.creatorName)}</a>` : person(g.creatorId, q.user.get(g.creatorId)?.username), g.players, g.visits.toLocaleString('en-US'), down ? pill('Taken down', 'bad') : job ? pill(job.state, 'good') : '',
          `${job ? small(`/admin/games/${g.id}/shutdown`, 'Shut Down', 'Shut down this game\'s servers? Everyone playing will be disconnected.') : ''}${down ? small(`/admin/games/${g.id}/restore`, 'Restore') : small(`/admin/games/${g.id}/takedown`, 'Take Down', 'Take this game down? It will be hidden and nobody can join it.')}`];
      });
      return ['Games', head('Games', 'Shut down servers or take a game off the site') + card('', table(['ID', 'Name', 'Creator', 'Playing', 'Visits', 'Server', ''], rows, 'There are no games.'))];
    },
    items: (rank, params) => {
      const word = (params.get('q') ?? '').trim().slice(0, 50).toLowerCase();
      const at = pageOf(params);
      const list = economy.limiteds().filter((i) => !word || i.name.toLowerCase().includes(word) || String(i.id) === word);
      const rows = list.slice((at - 1) * PAGE, at * PAGE).map((i) => [i.id, `<a href="/catalog/${i.id}/item">${e(i.name)}</a>`, `<form class=inline data-post=/admin/items/${i.id}><input name=price aria-label=Price size=7 value=${i.price} title=Price> <input name=stock aria-label=Stock size=5 value=${i.stock} title=Stock> ${select('sale', [['on', 'On sale'], ['off', 'Off sale']], i.onSale ? 'on' : 'off')} <button type=submit class=btn>Save</button><span class="status-error form-message" role=alert style=display:none></span></form>`, `${i.sold} of ${i.stock}`, i.average === null ? '' : i.average.toLocaleString('en-US')]);
      const release = action('/admin/items/release', 'Release a new limited', `${field('Asset ID', text('id', '', 'required inputmode=numeric'))}${field('Name', text('name', '', 'required maxlength=100'))}${field('Type', select('type', Object.entries(TYPE_NAMES), 8))}${field('Kind', select('kind', [['limitedu', 'Limited U (serial numbers)'], ['limited', 'Limited']]))}${field('Price', text('price', '', 'required inputmode=numeric'))}${field('Stock', text('stock', '', 'required inputmode=numeric'))}`, 'Release Item');
      return ['Limiteds', head('Limiteds', 'Change prices and stock, or release something new') + card('', finder('/admin/items', word, 'Name or ID') + table(['ID', 'Name', 'Price, stock and sale', 'Sold', 'Average'], rows, 'No limiteds found.') + pager(`/admin/items?q=${encodeURIComponent(word)}&`, at, list.length), 'wide') + card('', release)];
    },
    content: () => {
      const posts = news.posts().map((p, i) => [when(p.date), `<a href="${e(p.url)}">${e(p.title)}</a>`, small('/admin/content/news/remove', 'Delete', 'Delete this post?', `<input type=hidden name=index value=${i}><input type=hidden name=title value="${e(p.title)}">`)]);
      const docs = Object.entries(DOCUMENTS).map(([id, title]) => card('', action(`/admin/content/${id}`, title, `${field(news.text(id) ? `<a href="/info/${id}">View this page</a>` : 'Not written yet', `<textarea name=text rows=8 maxlength=60000>${e(news.text(id))}</textarea>`)}`, 'Save'))).join('');
      return ['News & Pages', `${head('News &amp; Pages', 'Leave a blank line between paragraphs. Start a line with # for a heading.')}<div class=grid2>${card('Blog News', table(['Date', 'Title', ''], posts, 'There is no news yet.'))}${card('', action('/admin/content/news', 'New post', `${field('Title', text('title', '', 'required maxlength=120'))}${field('Text', '<textarea name=body rows=6 maxlength=20000 required></textarea>')}`, 'Post'))}</div><div class=grid2>${docs}</div>`];
    },
    copy: (rank, params) => copyAdmin.show(rank, params),
    log: (rank, params) => {
      const at = pageOf(params);
      const rows = staff.entries(PAGE + 1, (at - 1) * PAGE);
      return ['Staff Log', head('Staff Log', 'Everything staff have done, newest first') + card('', `${table(LOG, logRows(rows.slice(0, PAGE)), 'Nothing yet.')}<div class=pages>${at > 1 ? `<a href="/admin/log?page=${at - 1}">Newer</a>` : ''}${rows.length > PAGE ? `<a href="/admin/log?page=${at + 1}">Older</a>` : ''}</div>`)];
    },
    staff: () => ['Staff', `${head('Staff', 'Who can use this panel')}<div class=grid2>${card('Team', table(['Username', 'Role', 'Since'], staff.list().map((s) => [person(s.id, s.username), pill(ROLES[s.rank], 'staff'), when(s.addedAt)]), 'There is no staff.'))}${card('', `${action('/admin/staff', 'Change a role', `${field('Username', text('username', '', 'required'))}${field('Role', select('rank', [[1, ROLES[1]], [2, ROLES[2]], [3, ROLES[3]], [0, 'Not staff']], 1))}`, 'Save')}<p class=empty>Moderators handle reports, users and games. Administrators can also change Robux, limiteds, news and pages. Owners can also choose staff.</p>`)}</div>`],
  };

  function subject(r) {
    if (['user', 'userprofile', 'ingame'].includes(r.kind) || r.kind === 'message') {
      const u = r.kind === 'message' ? null : q.user.get(r.target_id);
      if (u) return person(u.id, u.username);
    }
    if (r.kind === 'groupwallpost') {
      const post = groups.wallPost(r.target_id);
      return post ? `Group wall post by ${person(post.userId, post.username)} in <a href="/groups/${post.groupId}">${e(groups.get(post.groupId)?.name ?? 'a group')}</a><div class=quote>${e(post.body)}</div>` : 'Deleted group wall post';
    }
    if (r.kind === 'forumpost') {
      const found = forums.locate(r.target_id);
      return found ? `Forum post by ${person(found.post.userId, found.post.username)} in <a href="/Forum/ShowPost.aspx?PostID=${found.post.id}#${found.post.id}">${e(found.thread.subject)}</a><div class=quote>${e(found.post.body.slice(0, 1000))}</div>` : 'Deleted forum post';
    }
    if (r.kind === 'groupstatus') {
      const g = groups.get(r.target_id);
      return g ? `Shout in <a href="/groups/${g.id}">${e(g.name)}</a><div class=quote>${e(g.status)}</div>` : 'Deleted group shout';
    }
    if (r.kind === 'group' || r.kind === 'grouproleset') return groups.get(r.target_id) ? `<a href="/groups/${r.target_id}">${e(groups.get(r.target_id).name)}</a>` : `Group ${r.target_id}`;
    const g = games.game(r.target_id);
    if (r.kind === 'asset' && g) return `<a href="/games/${g.id}/${g.slug}">${e(g.name)}</a>`;
    return e(`${r.kind} ${r.target_id}`);
  }

  function reportTable(list) {
    return table(['Date', 'From', 'About', 'Reason', 'Comment', ''], list.map((r) => [when(r.created_at), person(r.reporter_id, r.reporter) || 'Game server', subject(r), e(r.reason), `<div class=quote>${e(r.comment)}</div>`, r.closed_at ? `${e(r.outcome)} ${when(r.closed_at)}` : small(`/admin/reports/${r.id}/close`, 'Close')]), 'No reports.');
  }

  function uploadOf(r) {
    if (r.kind === 'group') {
      const g = groups.get(r.target_id);
      return { label: 'Group Emblem', name: g?.name ?? 'Deleted group', url: g ? `/groups/${g.id}` : '', file: groups.emblemFile(r.target_id) };
    }
    if (r.kind === 'product') {
      const p = products.find(r.target_id);
      return { label: p ? `${p.typeName} Icon` : 'Icon', name: p?.name ?? 'Deleted item', url: p ? productUrl('', p) : '', file: path.join(gameDir, 'products', `${r.target_id}.png`) };
    }
    if (r.kind === 'creation') {
      const c = creations.find(r.target_id);
      return { label: c?.label ?? 'Upload', name: c?.name ?? 'Deleted item', url: c && creations.approved(c.id) ? `/catalog/${c.id}/${slug(c.name)}` : '', file: creations.pictureFile(r.target_id) };
    }
    const g = games.game(r.target_id);
    return { label: 'Game Thumbnail', name: g?.name ?? 'Hidden game', url: g ? `/games/${g.id}/${g.slug}` : '', file: path.join(gameDir, 'places', `${r.target_id}.png`) };
  }

  const userFile = createUserFile({ review, uploadOf, db, now, site, staff, games, economy, market, groups, products, avatars, social, image, history, when, person, ui: { failure, table, field, text, select, action, pager } });

  const ok = (note = 'Saved.', next = null) => ({ success: true, message: note, ...(next ? { next } : {}) });
  const no = (note) => ({ success: false, message: note });

  const userActions = {
    moderate: [1, true, (u, f, me) => {
      const kind = f.get('kind');
      const reason = f.get('reason');
      if (kind === 'none') return userActions.lift[2](u, f, me);
      if (!Object.hasOwn(ACTIONS, kind) || !REASONS.includes(reason)) return no('Choose an action and a reason.');
      const [note, words, item] = ['note', 'message', 'item'].map((n) => String(f.get(n) ?? '').trim().slice(0, 500));
      staff.moderate(u.id, kind, { reason, note, message: words, item }, me.id);
      gameServers.kick?.(games.presence(u.id).jobId, u.id);
      staff.log(me.id, ACTIONS[kind].label, u.username, `${reason}${note ? `: ${note}` : ''}`);
      return ok('Moderated.', `/admin/users/${u.id}?tab=moderation`);
    }],
    lift: [1, true, (u, f, me) => {
      if (!staff.lift(u.id)) return no('This user is not moderated.');
      staff.log(me.id, 'Lifted moderation', u.username);
      return ok('Lifted.', `/admin/users/${u.id}?tab=moderation`);
    }],
    signout: [1, true, (u, f, me) => {
      const { changes } = q.signOut.run(u.id);
      staff.log(me.id, 'Signed out', u.username, `${changes} sessions`);
      return ok(`Signed out of ${changes} ${changes === 1 ? 'session' : 'sessions'}.`);
    }],
    clear: [1, true, (u, f, me) => {
      q.clearStatus.run(u.id);
      feed.clear(u.id);
      if (q.about.get()) db.prepare("UPDATE users SET about = '' WHERE id = ?").run(u.id);
      staff.log(me.id, 'Cleared profile text', u.username);
      return ok('Cleared.');
    }],
    message: [1, true, (u, f, me) => {
      const [subject, body] = ['subject', 'body'].map((n) => String(f.get(n) ?? '').trim());
      if (!subject || !body) return no('Your message needs a subject and some text.');
      messages.notify(me.id, u.id, subject.slice(0, 200), body.slice(0, 5000));
      staff.log(me.id, 'Sent message', u.username, subject.slice(0, 200));
      return ok('Sent.');
    }],
    password: [2, true, async (u, f, me) => {
      const fresh = `${randomBytes(9).toString('base64url')}${randomBytes(1)[0] % 10}`;
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(fresh), u.id);
      q.signOut.run(u.id);
      staff.log(me.id, 'Reset password', u.username);
      return ok(`New password: ${fresh}  (shown only once)`);
    }],
    resetlink: [2, true, (u, f, me) => {
      staff.log(me.id, 'Made a password reset link', u.username);
      return ok(`${recovery.link(u.id)}  (works once, for 24 hours)`);
    }],
    robux: [2, false, (u, f, me) => {
      const amount = whole(f.get('amount'));
      if (!amount || Math.abs(amount) > 1000000000) return no('Enter a whole number up to 1,000,000,000.');
      const answer = economy.grant(u.id, amount);
      if (answer.error) return no(answer.error);
      staff.log(me.id, amount > 0 ? 'Gave Robux' : 'Took Robux', u.username, Math.abs(amount).toLocaleString('en-US'));
      return ok('Saved.', `/admin/users/${u.id}?tab=robux`);
    }],
    membership: [2, false, (u, f, me) => {
      const level = whole(f.get('level'));
      if (!MEMBERSHIPS[level]) return no('Choose a membership.');
      economy.setMembership(u.id, level);
      staff.log(me.id, 'Set membership', u.username, MEMBERSHIPS[level].label || 'None');
      return ok('Saved.', `/admin/users/${u.id}?tab=robux`);
    }],
    item: [2, false, (u, f, me) => {
      const item = market.find('asset', whole(f.get('id')));
      if (!item) return no('There is no item with this ID.');
      if (f.get('mode') === 'take') {
        const done = market.remove(u.id, item);
        if (!(done?.changes ?? done)) return no(`${u.username} doesn't own this item.`);
        if (!market.owns(u.id, item)) avatars.remove(u.id, item.id);
      } else if (item.limited) {
        const answer = economy.award(u.id, item.id);
        if (answer.error) return no(answer.error);
      } else if (!market.add(u.id, item).changes) return no(`${u.username} already owns this item.`);
      const taken = f.get('mode') === 'take';
      staff.log(me.id, taken ? 'Took item' : 'Gave item', u.username, `${item.name} (${item.id})`);
      return ok(`${taken ? 'Took' : 'Gave'} ${item.name}.`);
    }],
  };

  async function post(lower, rank, me, f) {
    if (lower.startsWith('/admin/copy/')) return rank >= 2 ? copyAdmin.post(lower, f, me) : null;
    const forUser = /^\/admin\/users\/(\d+)\/([a-z]+)$/.exec(lower);
    if (forUser && Object.hasOwn(userActions, forUser[2])) {
      const u = q.user.get(Number(forUser[1]));
      const [needs, below, act] = userActions[forUser[2]];
      if (!u || rank < needs) return null;
      if (below && staff.rank(u.id) >= rank) return no('You can only do this to people below your own role.');
      return act(u, f, me);
    }
    const report = /^\/admin\/reports\/(\d+)\/close$/.exec(lower);
    if (report) {
      if (!reports.close(Number(report[1]), `Closed by ${me.username}`)) return no('This report is already closed.');
      staff.log(me.id, 'Closed report', `#${report[1]}`);
      return ok('Closed.', '/admin/reports');
    }
    const game = /^\/admin\/games\/(\d+)\/(shutdown|takedown|restore)$/.exec(lower);
    if (game) {
      const g = games.game(Number(game[1]));
      if (!g) return null;
      if (game[2] === 'restore') staff.restore(g.id);
      else {
        if (game[2] === 'takedown') staff.takeDown(g.id, 'Taken down by staff');
        await gameServers.shutdown(g.id);
      }
      staff.log(me.id, { shutdown: 'Shut down servers', takedown: 'Took down game', restore: 'Restored game' }[game[2]], `${g.name} (${g.id})`);
      return ok('Done.', '/admin/games');
    }
    if (rank < 2) return null;
    const upload = /^\/admin\/assets\/(\d+)$/.exec(lower);
    if (upload) {
      const r = review.find(Number(upload[1]));
      const state = f.get('state');
      const reason = String(f.get('reason') ?? '');
      if (!r) return no('This picture was replaced or removed. Reload the page.');
      if (state === 'Blocked' ? !REASONS.includes(reason) : state !== 'Completed') return no('Choose what to do.');
      review.decide(r.id, state, me.id, state === 'Blocked' ? reason : '');
      staff.log(me.id, state === 'Blocked' ? 'Blocked picture' : 'Approved picture', r.username, `${uploadOf(r).label}: ${uploadOf(r).name}${state === 'Blocked' ? ` (${reason})` : ''}`);
      return ok('Done.', '/admin/assets');
    }
    if (lower === '/admin/recovery/close') return rank >= 2 && recovery.close(String(f.get('email') ?? '')) ? ok('Done.', '/admin/recovery') : null;
    if (lower === '/admin/items/release') {
      const [id, type, price, stock] = ['id', 'type', 'price', 'stock'].map((n) => whole(f.get(n)));
      const name = String(f.get('name') ?? '').trim().slice(0, 100);
      if (!(id > 0) || !TYPE_NAMES[type] || !(price >= 0) || !(stock > 0) || !name) return no('Fill in every box with a valid value.');
      if (games.game(id) || products.find(id) || creations.used(id) || market.find('asset', id)) return no('This ID is already used on the site.');
      if (!economy.add({ id, type, unique: f.get('kind') === 'limitedu', price, stock, name })) return no('This limited already exists.');
      staff.log(me.id, 'Released limited', `${name} (${id})`, `${stock} for R$${price}`);
      return ok('Released.', `/admin/items?q=${id}`);
    }
    const item = /^\/admin\/items\/(\d+)$/.exec(lower);
    if (item) {
      const [price, stock] = [whole(f.get('price')), whole(f.get('stock'))];
      if (!(price >= 0) || !(stock >= 0) || price === null || stock === null) return no('Enter whole numbers.');
      if (!economy.configure(Number(item[1]), { price, stock, onSale: f.get('sale') === 'on' })) return null;
      staff.log(me.id, 'Changed limited', `${economy.item(Number(item[1])).name} (${item[1]})`, `R$${price}, ${stock} copies, ${f.get('sale') === 'on' ? 'on' : 'off'} sale`);
      return ok();
    }
    if (lower === '/admin/content/news') {
      const [title, body] = ['title', 'body'].map((n) => String(f.get(n) ?? '').trim());
      if (!title || !body) return no('Your post needs a title and some text.');
      news.add(title.slice(0, 120), body.slice(0, 20000));
      staff.log(me.id, 'Posted news', title.slice(0, 120));
      return ok('Posted.', '/admin/content');
    }
    if (lower === '/admin/content/news/remove') {
      if (!news.remove(whole(f.get('index')), f.get('title'))) return no('This post has changed. Reload the page and try again.');
      staff.log(me.id, 'Deleted news', f.get('title'));
      return ok('Deleted.', '/admin/content');
    }
    const doc = /^\/admin\/content\/([a-z]+)$/.exec(lower)?.[1];
    if (doc && Object.hasOwn(DOCUMENTS, doc)) {
      news.setText(doc, String(f.get('text') ?? '').trim().slice(0, 60000));
      staff.log(me.id, 'Changed page', DOCUMENTS[doc]);
      return ok();
    }
    if (lower === '/admin/staff' && rank === 3) {
      const u = q.byName.get(String(f.get('username') ?? '').trim());
      const level = whole(f.get('rank'));
      if (!u) return no('There is no such user.');
      if (!(level >= 0 && level <= 3)) return no('Choose a role.');
      const problem = staff.setRank(u.id, level);
      if (problem) return no(problem);
      staff.log(me.id, 'Set role', u.username, ROLES[level] || 'Not staff');
      return ok('Saved.', '/admin/staff');
    }
    return null;
  }

  async function handle(req, res, lower, user, params) {
    if (lower !== '/admin' && !lower.startsWith('/admin/')) return false;
    const rank = staff.rank(user.id);
    if (!rank) return false;
    if (req.method === 'POST') {
      if (!csrfOk(req, res)) return true;
      const answer = await post(lower, rank, user, await form(req));
      json(res, answer ? (answer.success ? 200 : 400) : 404, answer ?? no('This is not available.'));
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const one = /^\/admin\/users\/(\d+)$/.exec(lower);
    if (one) {
      const id = Number(one[1]);
      const file = userFile(rank, id, params) ?? ['No such user', `<section class="card wide"><p class=empty>There is no user with the ID ${id}. They may not have signed up yet, or the ID is wrong.</p><p><a href="/admin/users">Back to Users</a></p></section>`];
      return send(res, user, rank, 'users', ...file, [file[0]]);
    }
    const shot = /^\/admin\/assets\/(\d+)\/picture$/.exec(lower);
    if (shot) {
      const r = review.find(Number(shot[1]));
      if (!r) return false;
      let data;
      try {
        data = fs.readFileSync(uploadOf(r).file);
      } catch {
        return false;
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': data.length, 'Cache-Control': 'private, no-store' });
      res.end(data);
      return true;
    }
    const id = lower.slice(7);
    const section = SECTIONS.find(([s, , needs]) => s === id && rank >= needs);
    if (id === 'copy/progress' && rank >= 2) {
      json(res, 200, copyAdmin.progress());
      return true;
    }
    if (id === 'copy/results' && rank >= 2) {
      const left = new AbortController();
      res.on('close', () => left.abort());
      const found = await copyAdmin.results(params, left.signal);
      if (!res.destroyed) json(res, 200, found);
      return true;
    }
    if (id === 'copy/ready' && rank >= 2) {
      json(res, 200, copyAdmin.ready(params));
      return true;
    }
    if (id === 'copy/states' && rank >= 2) {
      json(res, 200, copyAdmin.states(params));
      return true;
    }
    return section ? send(res, user, rank, id, ...show[id](rank, params, user)) : false;
  }

  return async (req, res, lower, user, params) => {
    try {
      return await handle(req, res, lower, user, params);
    } catch (err) {
      const rank = staff.rank(user.id);
      if (!rank || res.headersSent || req.method !== 'GET') throw err;
      console.error('admin page failed:', req.url, err);
      return send(res, user, rank, SECTIONS.find(([s]) => s === lower.slice(7).split('/')[0])?.[0] ?? '', 'This page could not be shown', failure(err));
    }
  };
}
