import { readRaw } from './creator.js';
import { slug } from './games.js';
import { createGroupApi } from './groupapi.js';
import { EMBLEM_MAX, PERMISSIONS } from './groups.js';
import { escapeHtml } from './templates.js';

const ADMIN_MEMBERS = 10;
const RESULTS = 10;
const POPULAR = 20;

const whole = (value) => Math.max(1, Math.floor(Number(value)) || 1);

export function createGroupPages({ onShout = () => {}, membershipOf, setting, readBody, review, groups, templates, page, json, html, sendFile, redirect, csrfOk, form, version, www, image, profileUrl, user: findUser }) {
  const details = templates.pages.groupdetails;
  const emblem = (g) => `${www}/group-thumbnail/image?groupId=${g.id}&v=${g.emblem}-${review.state('group', g.id)}`;
  const address = (g) => `/groups/${g.id}/${slug(g.name)}`;
  const groupUrl = (g) => `${www}${address(g)}`;
  const script = `<script src=/pages/groups.js?v=${version}></script>`;

  function show(req, res, user, g) {
    const about = `${g.name} is a group on Ryzon with ${groups.memberCount(g.id)} members. ${g.description}`.slice(0, 300);
    html(res, 200, page(req, user, { ...details, title: g.name, description: about, path: `/groups/${g.id}/${slug(g.name)}` }, details.content));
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

  function memberRows(g, user, params) {
    const current = whole(params.get('page'));
    const list = groups.members(g.id, { roleId: Number(params.get('roleset')) || 0, keyword: String(params.get('keyword') ?? '').trim().slice(0, 20), start: (current - 1) * ADMIN_MEMBERS, count: ADMIN_MEMBERS });
    const pages = Math.max(1, Math.ceil(list.total / ADMIN_MEMBERS));
    const mine = groups.roleOf(g.id, user.id);
    const below = groups.roles(g.id).filter((r) => r.rank < mine.rank);
    const rows = list.rows.map((m) => {
      const lower = m.rank < mine.rank;
      const role = lower && groups.can(g.id, user.id, 'CanChangeRank')
        ? pick(`data-change-role="${m.id}" aria-label="Role"`, below.map((r) => [r.id, r.name]), m.roleId)
        : `<span class=text-label>${escapeHtml(groups.roles(g.id).find((r) => r.id === m.roleId).name)}</span>`;
      const exile = lower && groups.can(g.id, user.id, 'CanRemoveMembers') ? `<button type=button class="btn-control-sm" data-kick-user="${m.id}">Exile</button>` : '';
      return memberRow(m, `${role}${exile}`);
    }).join('');
    const step = (to, side, on) => `<li class="pager-${side}${on ? '' : ' disabled'}"><a${on ? ` data-member-page="${to}"` : ''}><span class=icon-${side === 'prev' ? 'left' : 'right'}></span></a></li>`;
    return `${rows ? `<ul class=group-people>${rows}</ul>` : '<div class=section-content-off>No results...</div>'}${pages > 1 ? `<div class=group-card-pager><ul class=pager>${step(current - 1, 'prev', current > 1)}<li class=pager-cur><span>${current}</span></li><li class=pager-total><span>of</span> <span>${pages}</span></li>${step(current + 1, 'next', current < pages)}</ul></div>` : ''}`;
  }

  const pick = (attributes, options, chosen) => `<div class=rbx-select-group><select class="input-field rbx-select" ${attributes}>${options.map(([v, label]) => `<option value="${v}"${v === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></div>`;
  const memberRow = (m, controls) => `<li><a class="avatar avatar-headshot-sm" href="${escapeHtml(profileUrl(m.id))}"><img class=avatar-card-image src="${escapeHtml(image('headshot', m.id, 48))}" alt=""></a><a class="text-name text-overflow" href="${escapeHtml(profileUrl(m.id))}">${escapeHtml(m.username)}</a>${controls}</li>`;

  function requestRows(g, params) {
    const list = groups.requests(g.id, String(params.get('keyword') ?? '').trim().slice(0, 20));
    const answer = (m, accept, label, style) => `<button type=button class=${style} data-answer-request="${m.id}" data-accept=${accept}>${label}</button>`;
    return list.length ? `<ul class=group-people>${list.map((m) => memberRow(m, `${answer(m, true, 'Accept', 'btn-secondary-sm')}${answer(m, false, 'Decline', 'btn-control-sm')}`)).join('')}</ul>` : '<div class=section-content-off>No results...</div>';
  }

  function admin(req, res, user, g) {
    const owns = g.owner_id === user.id;
    const owner = g.owner_id === null ? null : findUser(g.owner_id);
    const tab = ([id, label], n) => `<li class="menu-option verticaltab${n ? '' : ' active'}" id="${id}Tab"><a class=rbx-tab-heading href="#nav-${id}"><span class=text-lead>${label}</span></a></li>`;
    const pane = ([id, , content], n) => `<div id="${id}" class=GroupAdminContent${n ? ' style="display:none"' : ''}>${content}</div>`;
    const part = (title, content, id = '') => `<div class=section${id && ` id=${id}`}><div class=container-header><h3>${title}</h3></div>${content}</div>`;
    const search = (id, all, extra = '') => `<div class=group-tools><input type=text class="form-control input-field" id=${id}Text placeholder="Username">${extra}<button type=button class="btn-secondary-md" id=${id}Button>Search</button><button type=button class="btn-control-md" id=${id}Reset>${all}</button></div>`;
    const members = part('Members', `<div class=section-content>${search('MemberSearch', 'Show All Members', pick('id=RoleSetSearchId aria-label="Filter By Rank"', [['', 'Filter By Rank'], ...groups.roles(g.id).map((r) => [r.id, r.name])], ''))}<div class="ChangeRoleSetSuccess text-secondary" style="display:none">RoleSet successfully changed.</div><div class="ChangeRoleSetFailure text-error" style="display:none">RoleSet change failed.</div><div id=MembersList>${memberRows(g, user, new Map())}</div></div>`, 'MembersContainer');
    const requests = groups.can(g.id, user.id, 'CanInviteMembers') ? part('Join Requests', `<div class=section-content>${search('JoinRequestSearch', 'Show All Join Requests')}<div id=JoinRequestsList>${requestRows(g, new Map())}</div></div>`, 'JoinRequests') : '';
    const info = part('Group Information', `<div class="section-content group-info-edit"><div><img src="${escapeHtml(emblem(g))}" alt="${escapeHtml(g.name)}"><input type=file id=UpdateEmblem accept="image/png" aria-label="Emblem"></div><div class=form-group><label class=text-label for=GroupDescription>Description</label><textarea class="form-control input-field" id=GroupDescription rows=9 maxlength=1000>${escapeHtml(g.description)}</textarea><button type=button class="btn-secondary-md" id=SaveGroupInfo>Save</button></div></div>`);
    const approval = (value, id, label) => `<div class=radio><input type=radio name=ApprovalRequired value=${value} id=${id}${Boolean(g.approval) === value ? ' checked' : ''}><label for=${id}>${label}</label></div>`;
    const settings = part('Require Approval', `<div class=section-content>${approval(false, 'SettingsAllowJoin', 'Anyone can join')}${approval(true, 'SettingsManualApproval', 'Manual approval')}<button type=button class="btn-secondary-md" id=GroupSettingsUpdateButton>Save</button></div>`, 'SettingsContainer')
      + part('Change Group Owner', '<div class=section-content><div class=group-tools><input type=text class="form-control input-field" id=ChangeOwnerTextBox placeholder="Username"><button type=button class="btn-control-md" id=ChangeOwnerButton>Make Owner</button></div><div id=ChangeOwnerErrorText style="display:none" class=text-error>Invalid user. The user must be a member of your group.</div></div>', 'GiveOwnership');
    const role = (r) => {
      const fixed = r.rank === 255;
      const has = new Set(groups.permissionNames(r));
      const input = (field, label, max, value, off = '') => `<label class="role-${field}"><span class=text-label>${label}</span><input type=text class="form-control input-field" maxlength=${max} data-field=${field} value="${escapeHtml(value)}"${off}></label>`;
      return `<div class="section-content group-role" data-role="${r.id}"><div class=role-fields>${input('name', 'Name', 100, r.name)}${input('description', 'Description', 999, r.description)}${input('rank', 'Rank (0-255)', 3, String(r.rank), fixed ? ' disabled' : '')}</div><details><summary class=text-link>Permissions</summary><div class=role-permissions>${PERMISSIONS.map(([label, list]) => `<div><span class=text-label>${label}</span>${list.map(([name, title]) => `<div class=checkbox><input type=checkbox id=p-${r.id}-${name} data-permission=${name}${fixed ? ' disabled' : ''}${has.has(name) ? ' checked' : ''}><label for=p-${r.id}-${name}>${title}</label></div>`).join('')}</div>`).join('')}</div></details>${fixed || r.members ? '' : `<button type=button class="btn-control-sm" data-remove-role="${r.id}">Delete</button>`}</div>`;
    };
    const rolesTab = part('Roles', `<p class=text-secondary>Use RoleSets to grant status and administrative permissions to valued group members.</p>${groups.roles(g.id).reverse().map(role).join('')}<div class=group-tools><button type=button class="btn-secondary-md" id=SaveRoles>Save</button><button type=button class="btn-control-md" id=CreateNewRolesetButton>Create New</button></div>`);
    const tabs = [['members', 'Members', members + requests], ...(owns ? [['groupInfo', 'Group Info', info], ['settings', 'Settings', settings], ['roles', 'Roles', rolesTab]] : [])];
    const by = owner ? `<a class=text-name href="${escapeHtml(profileUrl(owner.id))}">${escapeHtml(owner.username)}</a>` : 'No One!';
    const body = `<div class="page-content group-admin" id=group-admin data-group-id="${g.id}"><div class=group-admin-head><div><h1>${escapeHtml(g.name)}</h1><div class=text-label>Owned By: ${by}</div></div><a class="btn-control-md" href="/my/groups.aspx?gid=${g.id}">Back To My Groups</a></div><div class="text-error" id=AdminError style="display:none"></div><div class=group-admin-body><ul class=menu-vertical role=tablist>${tabs.map(tab).join('')}</ul><div>${tabs.map(pane).join('')}</div></div></div>${script}`;
    html(res, 200, page(req, user, { pageCss: templates.pages.groupsearch.pageCss, languageScript: templates.pages.groupdetails.languageScript, pageScripts: templates.pages.groupsearch.pageScripts, title: g.name, path: `/my/groupadmin.aspx?gid=${g.id}` }, body));
  }

  function managed(user, id) {
    const g = groups.get(id);
    const role = g && groups.roleOf(g.id, user.id);
    return role && (g.owner_id === user.id || ['CanInviteMembers', 'CanRemoveMembers', 'CanChangeRank'].some((name) => groups.can(g.id, user.id, name))) ? g : null;
  }

  function sendEmblem(req, res, id) {
    const g = groups.get(id);
    if (!g) return false;
    if (review.held(req, res, 'group', g.id)) return true;
    sendFile(res, groups.emblemFile(g.id), { type: 'image/png', maxAge: 86400 });
    return true;
  }

  async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/groups.aspx') {
        const mine = groups.of(user.id);
        const g = groups.get(Number(params.get('gid'))) ?? mine.find((m) => m.isPrimary) ?? mine[0];
        if (g) redirect(res, address(g));
        else noGroups(req, res, user);
        return true;
      }
      if (lower === '/my/creategroup.aspx' || lower === '/groups/create') return createPage(req, res, user), true;
      if (lower === '/groups/search.aspx' || lower === '/groups') return redirect(res, `/search/groups?keyword=${encodeURIComponent(params.get('val') ?? params.get('keyword') ?? '')}`), true;
      if (lower === '/my/groupadmin.aspx') {
        const g = managed(user, Number(params.get('gid')));
        if (g) admin(req, res, user, g);
        else redirect(res, '/my/groups.aspx');
        return true;
      }
      const list = /^\/groups\/(\d+)\/(groupmembers|joinrequests)-html$/.exec(lower);
      if (list) {
        const g = managed(user, Number(list[1]));
        if (!g || (list[2] === 'joinrequests' && !groups.can(g.id, user.id, 'CanInviteMembers'))) return false;
        html(res, 200, list[2] === 'groupmembers' ? memberRows(g, user, params) : requestRows(g, params));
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
    const action = /^\/groups\/(\d+)\/(change-role|answer-request|configure|emblem|owner|roles|add-role|remove-role)$/.exec(lower);
    if (!action) return false;
    if (!csrfOk(req, res)) return true;
    const id = Number(action[1]);
    if (action[2] === 'emblem') {
      const problem = groups.emblem(id, user.id, await readRaw(req, EMBLEM_MAX));
      if (!problem) review.submit('group', id, user.id);
      return done(!problem, problem);
    }
    const body = await form(req);
    if (action[2] === 'change-role') return done(groups.changeRole(id, user.id, Number(body.get('userid')), Number(body.get('roleid'))));
    if (action[2] === 'answer-request') return done(groups.answer(id, user.id, Number(body.get('userid')), body.get('accept') === 'true'));
    if (action[2] === 'configure') return done(groups.configure(id, user.id, { description: body.has('description') ? body.get('description') : undefined, approval: body.has('approval') ? body.get('approval') === 'true' : undefined }));
    if (action[2] === 'owner') return done(groups.transfer(id, user.id, body.get('username')));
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
    api: createGroupApi({ groups, membershipOf, setting, onShout, findUser, json, csrfOk, readBody, image, emblem, www }),
    emblem,
    handle,
    sendEmblem,
    search(params) {
      const keyword = String(params.get('keyword') ?? '').trim().slice(0, 50);
      const rows = Math.min(50, whole(params.get('maxrows') ?? RESULTS));
      const start = Math.max(0, Math.floor(Number(params.get('startindex')) || 0));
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
