import { BODY_MAX, FORUM_GROUPS, SUBJECT_MAX } from './forums.js';
import { escapeHtml as e } from './templates.js';

const DAYS = [[0, 'All Days'], [1, 'Today'], [3, 'Past 3 Days'], [7, 'Past Week'], [14, 'Past 2 Weeks'], [30, 'Past Month'], [90, 'Past 3 Months'], [180, 'Past 6 Months'], [360, 'Past Year']];
const SIZES = [10, 25, 50];
const OVERLAYS = ['', 'bc', 'tbc', 'obc'];
const MESSAGES = {
  6: ['Error: Unknown forum', 'The forum you requested does not exist.'],
  7: ['Error: Unknown post', 'The post you requested does not exist.'],
};
const SPACE = '&nbsp;';
const two = (n) => String(n).padStart(2, '0');

function clock(at) {
  const d = new Date(at);
  return `${two(d.getUTCHours() % 12 || 12)}:${two(d.getUTCMinutes())} ${d.getUTCHours() < 12 ? 'AM' : 'PM'}`;
}

const date = (at) => {
  const d = new Date(at);
  return `${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}-${d.getUTCFullYear()}`;
};

const joined = (at) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(at));
const options = (list, chosen) => list.map(([value, label]) => `<option value="${value}"${String(value) === String(chosen) ? ' selected' : ''}>${label}</option>`).join('');

export function createForumPages({ forums, staff, games, groups, templates, page, json, html, redirect, csrfOk, form, version, www, count, image, profileUrl, membershipOf, now }) {
  const url = (name, query) => `/Forum/${name}.aspx?${new URLSearchParams(query)}`;
  const postUrl = (id) => `${url('ShowPost', { PostID: id })}#${id}`;
  const when = (at) => (date(at) === date(now()) ? clock(at) : date(at));
  const icon = (name) => `/images/Forums/${name}.gif`;
  const message = '<span class="form-message validationWarningSmall" role=alert style=display:none></span>';
  const act = (to, fields, label) => `<form class=forum-act data-post="${e(to)}">${Object.entries(fields).map(([k, v]) => `<input type=hidden name=${k} value="${e(v)}">`).join('')}<button type=submit class=linkSmall>${label}</button>${message}</form>`;
  const button = 'class="btn-control btn-control-medium forum-btn-control-medium"';

  const nav = '<div id="forum-nav" style="text-align: right"><a class="menuTextLink first" href="/Forum/Default.aspx">Home</a> <a class="menuTextLink" href="/Forum/Search/default.aspx">Search</a> <a class="menuTextLink" href="/Forum/User/MyForums.aspx">MyForums</a></div>';

  function whereami(group, forum) {
    const part = (name, to) => `<nobr><span class="normalTextSmallBold"> » </span><a class="linkMenuSink notranslate" href="${to}">${e(name)}</a></nobr>`;
    return `<span name="Whereami"><div><nobr><a class="linkMenuSink notranslate" href="/Forum/Default.aspx">RYZON Forum</a></nobr>${group ? part(group.name, url('ShowForumGroup', { ForumGroupID: group.id })) : ''}${forum ? part(forum.name, url('ShowForum', { ForumID: forum.id })) : ''}</div></span>`;
  }

  function show(req, res, user, where, title, content, status = 200) {
    const body = `<link rel=stylesheet href=/pages/forum.css?v=${version}><div id="BodyWrapper"><div id="RepositionBody"><div id="Body" class="body-width"><table width="100%" cellspacing="0" cellpadding="0" border="0"><tr valign="top"><td class="LeftColumn">${SPACE.repeat(3)}</td><td width="95%" class="CenterColumn"><br>${content}</td><td class="CenterColumn">${SPACE.repeat(3)}</td></tr></table><div style="clear:both"></div></div></div></div><script src=/pages/forms.js?v=${version}></script>`;
    html(res, status, page(req, user, { ...templates.pages.develop, pageScripts: '', title, path: where }, body));
    return true;
  }

  const fail = (req, res, user, id) => {
    const [title, text] = MESSAGES[id];
    return show(req, res, user, `/Forum/Msgs/default.aspx?MessageId=${id}`, 'RYZON Forum', `${nav}<br><table class="tableBorder" cellspacing="1" cellpadding="3" width="100%"><tr class="forum-table-header"><th class="tableHeaderText" align="left">${SPACE}${title}</th></tr><tr class="forum-table-row"><td><span class="normalTextSmall">${text}<p><a href="/Forum/Default.aspx">Return to Forum Home</a></p></span></td></tr></table>`, 404);
  };

  const searchBox = (label, forumId) => `<form action="/Forum/Search/default.aspx"><span><span class="normalTextSmallBold">${label}</span> <input name="SearchText" type="text" maxlength="50" class="notranslate" size="20"> ${forumId ? `<input type=hidden name=ForumID value=${forumId}>` : ''}<input type="submit" value="Go" ${button.replace('class="', 'class="translate ')}></span></form>`;

  const groupRows = (g) => `<tr class="table-header forum-table-header"><th class="first" colspan="2"><a class="forumTitle" href="${url('ShowForumGroup', { ForumGroupID: g.id })}">${e(g.name)}</a></th><th style="width:50px;white-space:nowrap;">${SPACE.repeat(2)}Threads${SPACE.repeat(2)}</th><th style="width:50px;white-space:nowrap;">${SPACE.repeat(2)}Posts${SPACE.repeat(2)}</th><th style="width:135px;white-space:nowrap;">${SPACE}Last Post${SPACE}</th></tr>${g.forums.map((f) => {
    const s = forums.summary(f.id);
    const last = s.last ? `<a class="last-post" href="${postUrl(s.last.postId)}"><span class="normalTextSmaller"><div><b>${when(s.last.at)}</b></div></span><span class="normalTextSmaller notranslate"><div class="notranslate">${e(s.last.username)}</div></span></a>` : `<span class="normalTextSmaller">-</span>`;
    const total = (n) => `<td class="forum-centered-cell" align="center"><span class="normalTextSmaller">${count(n)}</span></td>`;
    return `<tr class="forum-table-row"><td colspan="2" style="width:80%;"><a class="forum-summary" href="${url('ShowForum', { ForumID: f.id })}"><div class="forumTitle">${e(f.name)}</div><div>${e(f.about)}</div></a></td>${total(s.threads)}${total(s.posts)}<td align="center">${last}</td></tr>`;
  }).join('')}`;

  function index(req, res, user, group) {
    const head = group ? `<table cellpadding="0" width="100%"><tr><td align="left">${whereami(group)}</td><td align="right">${nav}</td></tr></table>` : nav;
    const time = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(now());
    return show(req, res, user, group ? url('ShowForumGroup', { ForumGroupID: group.id }) : '/Forum/Default.aspx', group ? `${group.name} - RYZON Forum` : 'RYZON Forum', `${head}<br><table cellpadding="0" cellspacing="2" width="100%"><tr><td align="left"><span class="normalTextSmallBold">Current time: </span><span class="normalTextSmall">${time}, ${clock(now()).replace(/^0/, '')}</span></td><td align="right">${searchBox('Search Ryzon Forums:')}</td></tr></table><div style="height:7px;"></div><table cellpadding="2" cellspacing="1" border="0" width="100%" class="table">${(group ? [group] : FORUM_GROUPS).map(groupRows).join('')}</table><p></p>`);
  }

  function links(at, pages, to) {
    const wanted = [...new Set([1, 2, 3, at - 1, at, at + 1, pages - 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    return wanted.map((n, i) => `${i && n - wanted[i - 1] > 1 ? ' ... ' : i ? ', ' : ''}${n === at ? n : `<a class="normalTextSmallBold" href="${e(to(n))}">${n}</a>`}`).join('');
  }

  const pager = (at, pages, to) => `<table cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;"><tr><td><span class="normalTextSmallBold">Page ${count(at)} of ${count(pages)}</span></td>${pages > 1 ? `<td align="right"><span class="normalTextSmallBold">Go to page: ${links(at, pages, to)}${at < pages ? `${SPACE}<a class="normalTextSmallBold" href="${e(to(at + 1))}">Next</a>` : ''}</span></td>` : ''}</tr></table>`;

  function threadRow(t) {
    const popular = forums.popular(t);
    const [name, title] = popular ? ['topic-popular', 'Popular post'] : t.seen ? ['topic', 'Post'] : ['topic_notread', 'Post'];
    const pages = Math.ceil((t.replies + 1) / 25);
    const jump = pages > 1 ? ` <span class="normalTextSmaller">(Page: ${links(0, pages, (n) => url('ShowPost', { PostID: t.id, PageIndex: n })).replaceAll('normalTextSmallBold', 'linkSmall')})</span>` : '';
    const cell = (n) => `<td class="forum-centered-cell" align="center"><span class="normalTextSmaller">${n ? count(n) : '-'}</span></td>`;
    return `<tr class="forum-table-row"><td align="center" valign="middle" style="width:25px;"><img title="${title}${t.seen ? '' : ' (Not Read)'}" src="${icon(name)}" alt="" style="border-width:0px;"></td><td style="height:25px;"><a class="post-list-subject" href="${url('ShowPost', { PostID: t.id })}"><div class="thread-link-outer-wrapper"><div class="thread-link-container notranslate${t.seen ? '' : ' thread-unread'}">${e(t.subject)}</div></div></a>${jump}</td><td>${t.locked ? '<span class="normalTextSmaller">Locked</span>' : ''}</td><td align="left" style="width:100px;"><a class="post-list-author notranslate" href="${e(profileUrl(t.user_id))}"><span class="normalTextSmaller">${e(t.author)}</span></a></td>${cell(t.replies)}${cell(t.views)}<td align="center" style="width:140px;"><a class="last-post" href="${postUrl(t.last_post_id)}"><span class="normalTextSmaller"><div><b>${t.pinned ? 'Pinned Post' : when(t.last_at)}</b></div><div class="notranslate">${e(t.lastUser)}</div></span></a></td></tr>`;
  }

  const threadTable = (rows, empty) => `<table class="tableBorder" cellspacing="1" cellpadding="3" border="0" style="width:100%;"><tr class="forum-table-header"><th class="tableHeaderText" align="left" colspan="3" style="height:25px;">${SPACE}Subject${SPACE}</th><th class="tableHeaderText" style="white-space:nowrap;">${SPACE}Author${SPACE}</th><th class="tableHeaderText">${SPACE}Replies${SPACE}</th><th class="tableHeaderText">${SPACE}Views${SPACE}</th><th class="tableHeaderText" style="white-space:nowrap;">${SPACE}Last Post${SPACE}</th></tr>${rows.map(threadRow).join('') || `<tr class="forum-table-row"><td colspan="7"><span class="normalTextSmall">${empty}</span></td></tr>`}<tr class="forum-table-footer"><td colspan="7">${SPACE}</td></tr></table>`;

  function threadList(req, res, user, forum, params) {
    const days = DAYS.some(([n]) => n === Number(params.get('daystoshow'))) ? Number(params.get('daystoshow')) : 0;
    const list = forums.threads(user.id, forum.id, Number(params.get('pageindex')), days);
    const to = (n) => url('ShowForum', { ForumID: forum.id, ...(days ? { DaysToShow: days } : {}), PageIndex: n });
    const group = forums.group(forum.group);
    const start = `<a ${button} href="${url('AddPost', { ForumID: forum.id })}">New Thread</a>`;
    return show(req, res, user, url('ShowForum', { ForumID: forum.id }), `${forum.name} - RYZON Forum`, `<table cellpadding="0" width="100%"><tr><td align="left">${whereami(group, forum)}</td><td align="right">${nav}</td></tr><tr><td colspan="2">${SPACE}</td></tr><tr><td valign="bottom" align="left">${start}</td><td align="right">${searchBox('Search this forum:', forum.id)}</td></tr><tr><td valign="top" colspan="2">${threadTable(list.rows, 'There are no threads to display.')}${pager(list.page, list.pages, to)}</td></tr><tr><td colspan="2">${SPACE}</td></tr><tr><td align="left" valign="top">${whereami(group, forum)}</td><td align="right"><form action="/Forum/ShowForum.aspx"><input type=hidden name=ForumID value=${forum.id}><span class="normalTextSmallBold">Display threads for: </span><select name="DaysToShow" onchange="this.form.submit()">${options(DAYS, days)}</select></form>${act('/Forum/markread', { forumid: forum.id }, 'Mark all threads as read')}</td></tr></table>`);
  }

  function author(p) {
    const online = games.presence(p.userId).online;
    const overlay = OVERLAYS[membershipOf(p.userId)];
    const primary = groups.of(p.userId).find((g) => g.isPrimary);
    const name = e(p.username);
    const link = e(profileUrl(p.userId));
    const row = (x) => `<tr><td>${x}</td></tr>`;
    return `<table border="0">${row(`<img src="${icon(online ? 'user_IsOnline' : 'user_IsOffline')}" alt="${name} is ${online ? '' : 'not '}online." style="border-width:0px;">${SPACE}<a class="normalTextSmallBold notranslate" href="${link}">${name}</a><br>`)}${row(`<a href="${link}" style="display:inline-block;width:100px;height:100px;position:relative;"><img src="${e(image('avatar', p.userId, 100))}" alt="" style="border-width:0px;width:100px;height:100px;">${overlay ? `<img src="/images/Icons/overlay_${overlay}Only.png" alt="" style="border-width:0px;position:absolute;left:0px;bottom:0px;">` : ''}</a>`)}${staff.rank(p.userId) ? row('<span class="normalTextSmaller"><b>Forum Moderator</b></span>') : ''}${row(`<span class="normalTextSmaller"><b>Joined:</b> ${joined(p.joined)}</span>`)}${row(`<span class="normalTextSmaller"><b>Total Posts: </b>${p.total}</span>`)}<tr><td style="height:20px;">${primary ? `<span class="normalTextSmaller primaryGroupInfo notranslate"><a href="/groups/${primary.id}" title="${e(primary.name)}">${e(primary.name)}</a></span>` : ''}</td></tr></table>`;
  }

  function thread(req, res, user, { thread: t, post }, params) {
    const forum = forums.forum(t.forum_id);
    const group = forums.group(forum.group);
    const list = forums.posts(t, Number(params.get('pageindex')) || forums.pageOf(post));
    forums.viewed(user.id, t, list.rows.at(-1).id);
    const moderator = staff.rank(user.id) > 0;
    const { previous, next } = forums.neighbours(t);
    const step = (id, label) => (id ? `<a class="linkSmallBold" href="${url('ShowPost', { PostID: id })}">${label}</a>` : `<span class="normalTextSmallBold">${label}</span>`);
    const bar = `<tr><td class="forumHeaderBackgroundAlternate" colspan="2" style="height:20px;"><table class="forum-table-header" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;"><tr><td align="left" style="width:50%;"></td><td class="tableHeaderText table-header-right-align" align="right">${step(previous, 'Previous Thread')}${SPACE}<span class="normalTextSmallBold">::</span>${SPACE}${step(next, 'Next Thread')}${SPACE}</td></tr></table></td></tr>`;
    const here = url('ShowPost', { PostID: t.id });
    const reply = (id) => (t.locked && !moderator ? '' : `<a ${button} href="${url('AddPost', { PostID: id })}">Reply</a>`);
    const rows = list.rows.map((p) => `<tr class="forum-post"><td class="forum-content-background" valign="top" style="width:150px;white-space:nowrap;">${author(p)}</td><td class="forum-content-background" valign="top"><table cellspacing="0" cellpadding="3" border="0" style="width:100%;border-collapse:collapse;table-layout:fixed;overflow:hidden;word-wrap:break-word;"><tr><td colspan="2"><span class="normalTextSmaller">${date(p.at)} ${clock(p.at)}<a name="${p.id}"></a></span></td></tr><tr><td valign="top" colspan="2" style="height:125px;"><span class="normalTextSmall notranslate linkify">${e(p.body).replace(/\n/g, '<br>')}</span></td></tr><tr><td colspan="2" style="height:2px;"><div class="post-response-options">${reply(p.id)}${moderator ? act('/Forum/delete', { postid: p.id }, p.id === t.id ? 'Delete Thread' : 'Delete Post').replace('<form', `<form data-confirm="${p.id === t.id ? 'Delete this whole thread?' : 'Delete this post?'}"`) : ''}<span class="ReportAbuse"><span class="AbuseButton"><a href="/abuseReport/forumpost?id=${p.id}&amp;RedirectUrl=${encodeURIComponent(`${www}${postUrl(p.id)}`)}">Report Abuse</a></span></span></div></td></tr></table></td></tr>`).join('<tr><td class="flatViewSpacing" colspan="2"></td></tr>');
    const tools = moderator ? `<div class=forum-tools>${act('/Forum/moderate', { postid: t.id, pinned: t.pinned ? 0 : 1 }, t.pinned ? 'Unpin Thread' : 'Pin Thread')}${act('/Forum/moderate', { postid: t.id, locked: t.locked ? 0 : 1 }, t.locked ? 'Unlock Thread' : 'Lock Thread')}</div>` : '';
    return show(req, res, user, here, `${t.subject} - RYZON Forum`, `<table cellpadding="0" width="100%"><tr><td align="left">${whereami(group, forum)}</td><td align="right">${nav}</td></tr><tr><td align="left" colspan="2">${SPACE}</td></tr><tr><td align="left" colspan="2"><h2 class="notranslate" style="margin-bottom:20px">${e(t.subject)}</h2></td></tr><tr><td valign="middle" align="left"><form class=forum-act data-post="/Forum/track"><input type=hidden name=postid value=${t.id}><span class="normalTextSmallBold"><label><input type="checkbox" name="on" value="1"${forums.isTracked(user.id, t.id) ? ' checked' : ''} onchange="this.form.requestSubmit(this.form.querySelector('button'))">Track Thread</label></span><button type=submit hidden></button>${message}</form></td><td align="right">${t.locked ? '<span class="normalTextSmallBold">This thread is locked.</span> ' : ''}${tools}</td></tr><tr><td colspan="2"><table class="tableBorder" cellspacing="1" cellpadding="0" border="0" style="width:100%;">${bar}${rows}${bar}</table>${pager(list.page, list.pages, (n) => url('ShowPost', { PostID: t.id, PageIndex: n }))}</td></tr><tr><td colspan="2">${SPACE}</td></tr><tr><td align="left" colspan="2">${whereami(group, forum)}</td></tr></table>`);
  }

  function compose(req, res, user, forum, found) {
    const moderator = staff.rank(user.id) > 0;
    const line = (label, control) => `<tr><td valign="top" align="right" style="white-space:nowrap;"><span class="normalTextSmallBold">${label}</span></td><td align="left">${control}</td></tr>`;
    const quoted = found ? `<tr class="forum-table-header"><th class="tableHeaderText" align="left">${SPACE}Original Message</th></tr><tr class="forum-post"><td class="forum-content-background" style="padding:8px"><span class="normalTextSmallBold notranslate">${e(found.thread.subject)}</span><br><span class="normalTextSmaller">Posted by <a href="${e(profileUrl(found.post.userId))}">${e(found.post.username)}</a> on ${date(found.post.at)} ${clock(found.post.at)}</span><p class="normalTextSmall notranslate">${e(found.post.body).replace(/\n/g, '<br>')}</p></td></tr>` : '';
    const subject = found ? `<span class="normalTextSmall notranslate">Re: ${e(found.thread.subject)}</span>` : `<input name="subject" type="text" maxlength="${SUBJECT_MAX}" size="55" style="max-width:100%;box-sizing:border-box" required>`;
    const label = found ? 'Reply to an Existing Message' : 'Post a New Message';
    const back = found ? postUrl(found.post.id) : url('ShowForum', { ForumID: forum.id });
    return show(req, res, user, url('AddPost', found ? { PostID: found.post.id } : { ForumID: forum.id }), `${label} - RYZON Forum`, `<table cellpadding="0" width="100%"><tr><td align="left">${whereami(forums.group(forum.group), forum)}</td><td align="right">${nav}</td></tr></table><br><table class="tableBorder" cellspacing="1" cellpadding="3" width="100%">${quoted}<tr class="forum-table-header"><th class="tableHeaderText" align="left">${SPACE}${label}</th></tr><tr class="forum-table-row"><td><form data-post="/Forum/AddPost.aspx"><input type=hidden name=${found ? 'postid' : 'forumid'} value=${found ? found.post.id : forum.id}><table cellspacing="1" cellpadding="3" border="0" width="100%">${line('Author:', `<span class="normalTextSmall notranslate">${e(user.username)}</span>`)}${line('Subject:', subject)}${line('Message:', `<textarea name="body" rows="15" maxlength="${BODY_MAX}" style="width:95%;box-sizing:border-box" required></textarea>`)}${moderator && !found ? line('', '<label class="normalTextSmall"><input type=checkbox name=pinned value=1> Pinned Post</label>') : ''}<tr><td></td><td align="left"><button type="submit" ${button}>Post</button> <a ${button} href="${back}">Cancel</a> ${message}</td></tr></table></form></td></tr></table>`);
  }

  function search(req, res, user, params) {
    const text = String(params.get('searchtext') ?? '').slice(0, 100);
    const forumId = Number(params.get('forumid')) || 0;
    const by = params.get('find') === 'user' ? 'user' : 'post';
    const match = ['any', 'phrase'].includes(params.get('match')) ? params.get('match') : 'all';
    const size = SIZES.includes(Number(params.get('results'))) ? Number(params.get('results')) : 25;
    const r = forums.search({ text, by, forumId, match, size, page: Number(params.get('pageindex')) });
    const line = (label, control) => `<tr class="forum-table-row"><td align="right" style="white-space:nowrap;width:25%"><span class="normalTextSmallBold">${label}</span></td><td>${control}</td></tr>`;
    const choices = [[0, 'All Forums'], ...FORUM_GROUPS.flatMap((g) => g.forums.map((f) => [f.id, e(f.name)]))];
    const to = (n) => `/Forum/Search/default.aspx?${new URLSearchParams({ SearchText: text, ForumID: forumId, Find: by, Match: match, Results: size, PageIndex: n })}`;
    const found = !text.trim() ? '' : `<br><table class="tableBorder" cellspacing="1" cellpadding="3" width="100%"><tr class="forum-table-header"><th class="tableHeaderText" align="left">${SPACE}Search Results: ${count(r.total)} ${r.total === 1 ? 'post' : 'posts'} found</th></tr>${r.rows.map((p) => `<tr class="forum-table-row"><td><a class="post-list-subject notranslate" href="${postUrl(p.id)}"><b>${e(p.subject)}</b></a><br><span class="normalTextSmall notranslate">${e(p.body.length > 300 ? `${p.body.slice(0, 300)}...` : p.body)}</span><br><span class="normalTextSmaller">Posted by <a class=notranslate href="${e(profileUrl(p.userId))}">${e(p.username)}</a> on ${date(p.at)} ${clock(p.at)} in <a href="${url('ShowForum', { ForumID: p.forumId })}">${e(forums.forum(p.forumId)?.name ?? '')}</a></span></td></tr>`).join('') || '<tr class="forum-table-row"><td><span class="normalTextSmall">Your search did not return any results.</span></td></tr>'}</table>${pager(r.page, r.pages, to)}`;
    return show(req, res, user, '/Forum/Search/default.aspx', 'Search - RYZON Forum', `<table cellpadding="0" width="100%"><tr><td align="left">${whereami()}</td><td align="right">${nav}</td></tr></table><br><form action="/Forum/Search/default.aspx"><table class="tableBorder" cellspacing="1" cellpadding="3" width="100%"><tr class="forum-table-header"><th class="tableHeaderText" align="left" colspan="2">${SPACE}Search Ryzon Forums</th></tr>${line('Search:', `<input name="SearchText" type="text" maxlength="50" size="40" value="${e(text)}"> <input type="submit" value="Search" ${button}>`)}${line('Forums:', `<select name="ForumID">${options(choices, forumId)}</select>`)}${line('Results Per Page:', `<select name="Results">${options(SIZES.map((n) => [n, n]), size)}</select>`)}${line('Find:', `<select name="Find">${options([['post', 'Posts'], ['user', 'Posted By']], by)}</select>`)}${line('Match:', `<select name="Match">${options([['all', 'All Words'], ['any', 'Any Words'], ['phrase', 'Exact Phrase']], match)}</select>`)}</table></form>${found}`);
  }

  const mine = (req, res, user) => show(req, res, user, '/Forum/User/MyForums.aspx', 'MyForums - RYZON Forum', `<table cellpadding="0" width="100%"><tr><td align="left">${whereami()}</td><td align="right">${nav}</td></tr></table><br><h2 style="margin-bottom:20px">MyForums</h2><p class="normalTextSmallBold">Threads you are tracking</p>${threadTable(forums.tracked(user.id), 'You are not tracking any threads.')}<br><p class="normalTextSmallBold">Threads you have participated in</p>${threadTable(forums.participated(user.id), 'You have not posted in any threads.')}`);

  async function post(req, res, lower, user) {
    if (!['addpost.aspx', 'delete', 'moderate', 'track', 'markread'].includes(lower.slice(7))) return false;
    if (!csrfOk(req, res)) return true;
    const f = await form(req);
    const moderator = staff.rank(user.id) > 0;
    const no = (status, text) => (json(res, status, { success: false, message: text }), true);
    const done = (next) => (json(res, 200, { success: true, next }), true);
    const action = lower.slice(7);
    if (action === 'markread') {
      const forum = forums.forum(Number(f.get('forumid')));
      if (!forum) return no(404, MESSAGES[6][1]);
      forums.markAll(user.id, forum.id);
      return done(url('ShowForum', { ForumID: forum.id }));
    }
    if (action === 'addpost.aspx') {
      const reply = Number(f.get('postid'));
      const result = reply ? forums.reply(user, reply, { body: f.get('body'), staff: moderator }) : forums.start(user, Number(f.get('forumid')), { subject: f.get('subject'), body: f.get('body'), pinned: f.get('pinned') === '1', staff: moderator });
      return result.error ? no(400, result.error) : done(postUrl(result.id));
    }
    const found = forums.locate(Number(f.get('postid')));
    if (!found) return no(404, MESSAGES[7][1]);
    if (action === 'track') {
      forums.track(user.id, found.thread.id, f.get('on') === '1');
      json(res, 200, { success: true, message: f.get('on') === '1' ? 'You are tracking this thread.' : 'You are no longer tracking this thread.' });
      return true;
    }
    if (!moderator) return no(403, 'You cannot do this.');
    if (action === 'moderate') {
      const flags = Object.fromEntries(['pinned', 'locked'].filter((k) => f.has(k)).map((k) => [k, f.get(k) === '1']));
      forums.flag(found.thread, flags);
      staff.log(user.id, 'forum', found.thread.subject, Object.entries(flags).map(([k, on]) => `${on ? '' : 'not '}${k}`).join(', '));
      return done(url('ShowPost', { PostID: found.thread.id }));
    }
    const left = forums.remove(found);
    staff.log(user.id, 'forum', found.thread.subject, `deleted ${left ? 'a post' : 'the thread'} by ${found.post.username}`);
    return done(left ? url('ShowPost', { PostID: left }) : url('ShowForum', { ForumID: found.thread.forum_id }));
  }

  return async function handle(req, res, lower, user, params) {
    if (lower !== '/forum' && !lower.startsWith('/forum/')) return false;
    if (req.method === 'POST') return post(req, res, lower, user);
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (['/forum', '/forum/default.aspx'].includes(lower)) return index(req, res, user);
    if (['/forum/search', '/forum/search/default.aspx'].includes(lower)) return search(req, res, user, params);
    if (lower === '/forum/user/myforums.aspx') return mine(req, res, user);
    if (lower === '/forum/msgs/default.aspx') return fail(req, res, user, MESSAGES[params.get('messageid')] ? params.get('messageid') : 6);
    if (lower === '/forum/showforumgroup.aspx') {
      const group = forums.group(Number(params.get('forumgroupid')));
      return group ? index(req, res, user, group) : fail(req, res, user, 6);
    }
    if (lower === '/forum/showforum.aspx') {
      const forum = forums.forum(Number(params.get('forumid')));
      return forum ? threadList(req, res, user, forum, params) : fail(req, res, user, 6);
    }
    const found = params.has('postid') ? forums.locate(Number(params.get('postid'))) : null;
    if (lower === '/forum/showpost.aspx') return found ? thread(req, res, user, found, params) : fail(req, res, user, 7);
    if (lower === '/forum/addpost.aspx') {
      if (found) {
        if (!found.thread.locked || staff.rank(user.id)) return compose(req, res, user, forums.forum(found.thread.forum_id), found);
        redirect(res, postUrl(found.post.id));
        return true;
      }
      const forum = forums.forum(Number(params.get('forumid')));
      return forum ? compose(req, res, user, forum, null) : fail(req, res, user, params.has('postid') ? 7 : 6);
    }
    return false;
  };
}
