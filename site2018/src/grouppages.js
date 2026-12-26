import { readRaw } from './creator.js';
import { slug } from './games.js';
import { createGroupApi } from './groupapi.js';
import { createGroupAdmin } from './groupadmin.js';
import { EMBLEM_MAX } from './groups.js';
import { escapeHtml } from './templates.js';
import { wholeFrom } from './numbers.js';

const RESULTS = 10;
const POPULAR = 20;

const whole = (value) => Math.max(1, Math.floor(Number(value)) || 1);

export function createGroupPages({ games, funds, itemUrl, economyApi, onShout = () => {}, membershipOf, setting, readBody, review, groups, templates, page, json, html, sendFile, redirect, csrfOk, form, version, www, image, profileUrl, user: findUser }) {
  const details = templates.pages.groupdetails;
  const emblem = (g) => `${www}/group-thumbnail/image?groupId=${g.id}&v=${g.emblem}-${review.state('group', g.id)}`;
  const address = (g) => `/groups/${g.id}/${slug(g.name)}`;
  const groupUrl = (g) => `${www}${address(g)}`;
  const script = `<script src=/pages/groups.js?v=${version}></script>`;
  const admin = createGroupAdmin({ funds, itemUrl, economyApi, groups, review, template: templates.pages.groupadmin, page, json, html, form, csrfOk, version, image, profileUrl, findUser, emblem, address });

  function show(req, res, user, g) {
    const about = `${g.name} is a group on Ryzon with ${groups.memberCount(g.id)} members. ${g.description}`.slice(0, 300);
    html(res, 200, page(req, user, { ...details, title: g.name, description: about, path: `/groups/${g.id}/${slug(g.name)}` }, details.content));
  }

  function list(req, res, user) {
    html(res, 200, page(req, user, { ...details, title: 'Groups', path: '/my/groups.aspx' }, details.content.replace('<div group-base class="group-details-container"></div>', '<div groups-list-base></div>')));
  }

  function createPage(req, res, user) {
    const field = (label, id, control) => `<div class=form-group><label class="text-label" for=${id}>${label}</label>${control}</div>`;
    const choice = (value, id, label, on) => `<div class=radio><input type=radio name=approval id=${id} value=${value}${on ? ' checked' : ''}><label for=${id}>${label}</label></div>`;
    const body = `<div class="row page-content compose-page"><h1>Create a Group</h1><form id=create-group class=section-content>${field('Name:', 'group-name', '<input type=text class="form-control input-field" id=group-name name=name maxlength=50 required>')}${field('Description:', 'group-description', '<textarea class="form-control input-field" id=group-description name=description rows=6 maxlength=1000></textarea>')}${field('Emblem (PNG):', 'group-emblem', '<input type=file id=group-emblem name=emblem accept="image/png" required>')}<div class=form-group><span class=text-label>Require Approval</span>${choice(false, 'approval-no', 'Anyone can join', true)}${choice(true, 'approval-yes', 'Manual approval')}</div><div class="status-error text-error" style="display:none"></div><button type=submit class="btn-secondary-md">Create Group</button></form></div>${script}`;
    html(res, 200, page(req, user, { title: 'Create a Group', path: '/my/creategroup.aspx' }, body));
  }

  function noGroups(req, res, user) {
    const cards = groups.search('', 0, POPULAR).rows.map((g) => `<li class=list-item><a class=group-search-name-link href="${escapeHtml(address(g))}"><div class=group-card><img class=group-card-thumb src="${escapeHtml(emblem(g))}" alt=""><div class=group-card-text><h5 class="text-title group-card-name text-overflow">${escapeHtml(g.name)}</h5><div class="small text-secondary group-card-desc">${escapeHtml(g.description)}</div></div><div class=group-card-info><div class=group-card-members><span class=icon-nav-group></span> <span>${g.members.toLocaleString('en-US')}</span></div><div class="group-card-access font-bold ${g.approval ? 'text-label private-group">Private' : 'text-robux public-group">Public'}</div></div></div></a></li>`).join('');
    const body = `<div class="row page-content"><div class=create-group-row><h1>Groups</h1><a class="btn-control-md create-group-button" id=CreateGroupBtn href="/my/creategroup.aspx">Create Group</a></div><div class=search-container><form class=form-search action="/search/groups" role=form><div class=input-group><input id=GroupSearchField name=keyword class="form-control input-field" placeholder="Search All Groups"><div class=input-group-btn><button id=GroupSearchButton class=input-addon-btn type=submit><span class=icon-search></span></button></div></div></form></div>${cards ? `<ul class="hlist group-cards">${cards}</ul>` : ''}</div>`;
    html(res, 200, page(req, user, { pageCss: templates.pages.groupsearch.pageCss, title: 'Groups', path: '/my/groups.aspx' }, body));
  }

  function sendEmblem(req, res, id) {
    const g = groups.get(id);
    if (!g) return false;
    if (review.held(req, res, 'group', g.id)) return true;
    sendFile(res, groups.emblemFile(g.id), { type: 'image/png', maxAge: 86400 });
    return true;
  }

  async function handle(req, res, lower, user, params) {
    if (await admin.handle(req, res, lower, user, params)) return true;
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/groups.aspx') {
        const mine = groups.of(user.id);
        const g = groups.get(Number(params.get('gid'))) ?? mine.find((m) => m.isPrimary) ?? mine[0];
        if (res.phone && mine.length && !params.get('gid')) list(req, res, user);
        else if (g) redirect(res, address(g));
        else noGroups(req, res, user);
        return true;
      }
      if (lower === '/my/creategroup.aspx' || lower === '/groups/create') return createPage(req, res, user), true;
      if (lower === '/groups/search.aspx' || lower === '/groups') return redirect(res, `/search/groups?keyword=${encodeURIComponent(params.get('val') ?? params.get('keyword') ?? '')}`), true;
      if (lower === '/my/groupadmin.aspx') {
        const g = admin.managed(user, Number(params.get('gid')));
        if (g) admin.show(req, res, user, g);
        else redirect(res, '/my/groups.aspx');
        return true;
      }
      const view = /^\/groups\/(\d+)(?:\/.*)?$/.exec(lower) ?? (lower === '/groups/group.aspx' ? [null, params.get('gid')] : null);
      const g = view && groups.get(Number(view[1]));
      if (g && /^\/groups\/\d+\/./.test(lower)) show(req, res, user, g);
      else if (g) redirect(res, address(g));
      return Boolean(g);
    }
    const done = (ok, error = 'Sorry, an error occurred.') => (json(res, 200, { success: ok, message: ok ? '' : error }), true);
    if (lower === '/groups/create') {
      if (!csrfOk(req, res)) return true;
      const made = groups.create(user.id, { name: params.get('name'), description: params.get('description'), approval: params.get('approval') === 'true' }, await readRaw(req, EMBLEM_MAX));
      if (!made.error) review.submit('group', made.id, user.id);
      json(res, 200, made.error ? { success: false, message: made.error } : { success: true, url: address(groups.get(made.id)) });
      return true;
    }
    if (lower === '/groups/exile') {
      if (!csrfOk(req, res)) return true;
      const body = await form(req);
      return done(groups.exile(Number(body.get('selectedgroupid')), user.id, Number(body.get('userid')), body.get('deleteallpostsoption') === 'true'));
    }
    const action = /^\/groups\/(\d+)\/(configure|emblem|roles|add-role|remove-role)$/.exec(lower);
    if (!action) return false;
    if (!csrfOk(req, res)) return true;
    const id = Number(action[1]);
    if (action[2] === 'emblem') {
      const problem = groups.emblem(id, user.id, await readRaw(req, EMBLEM_MAX));
      if (!problem) review.submit('group', id, user.id);
      return done(!problem, problem);
    }
    const body = await form(req);
    if (action[2] === 'configure') return done(groups.configure(id, user.id, { description: body.has('description') ? body.get('description') : undefined, approval: body.has('approval') ? body.get('approval') === 'true' : undefined }));
    let problem;
    if (action[2] === 'add-role') problem = groups.addRole(id, user.id, { name: body.get('name'), description: body.get('description'), rank: body.get('rank') });
    else if (action[2] === 'remove-role') problem = groups.removeRole(id, user.id, Number(body.get('roleid')));
    else {
      try {
        problem = groups.saveRoles(id, user.id, JSON.parse(body.get('roles') ?? '[]'));
      } catch {
        problem = 'Those roles could not be read.';
      }
    }
    return done(!problem, problem);
  }

  return {
    api: createGroupApi({ games, funds, groups, membershipOf, setting, onShout, findUser, json, csrfOk, readBody, image, emblem, www }),
    emblem,
    handle,
    sendEmblem,
    search(params) {
      const keyword = String(params.get('keyword') ?? '').trim().slice(0, 50);
      const rows = Math.min(50, whole(params.get('maxrows') ?? RESULTS));
      const start = wholeFrom(params.get('startindex'), 0);
      const short = keyword.length < 2;
      const found = short ? { total: 0, rows: [] } : groups.search(keyword, start, rows);
      return {
        Keyword: keyword, StartIndex: start, MaxRows: rows, TotalResults: found.total, IsResultEmpty: !found.rows.length, IsKeywordTooShort: short, SearchKeywordMinLength: 2,
        GroupSearchResults: found.rows.map((g) => ({ GroupId: g.id, GroupUri: groupUrl(g), Name: g.name, Description: g.description, Members: g.members, PublicEntryAllowed: !g.approval, Thumbnail: { Final: true, Url: emblem(g), RetryUrl: null } })),
      };
    },
    ofProfile: (userId) => ({ Groups: groups.of(userId).map((g) => ({ Id: g.id, Name: g.name, Description: g.description, Members: g.members, Rank: g.role, GroupUrl: groupUrl(g), Emblem: { Final: true, Url: emblem(g), RetryUrl: null } })) }),
  };
}
