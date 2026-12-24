import { readRaw } from './creator.js';
import { slug } from './games.js';
import { EMBLEM_MAX, PERMISSIONS } from './groups.js';
import { escapeHtml, render } from './templates.js';

const MEMBERS = 12;
const ADMIN_MEMBERS = 10;
const POSTS = 10;
const RESULTS = 10;
const WALL = 'ctl00$cphRoblox$GroupWallPane$GroupWallPager';
const ROLES = 'ctl00$cphRoblox$rbxGroupRoleSetMembersPane';

const stamp = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'UTC' }).replace(/\u202f/g, ' ');
const whole = (value) => Math.max(1, Math.floor(Number(value)) || 1);

export function createGroupPages({ onShout = () => {}, review, groups, templates, page, json, html, sendFile, redirect, csrfOk, form, version, www, image, profileUrl, games, user: findUser, count }) {
  const t = templates.pages.groups;
  const emblem = (g) => `${www}/group-thumbnail/image?groupId=${g.id}&v=${g.emblem}-${review.state('group', g.id)}`;
  const groupUrl = (g) => `${www}/groups/${g.id}/${slug(g.name)}`;
  const person = (u, size) => ({ username: u.username, profileUrl: profileUrl(u.id), picture: image('headshot', u.id, size) });
  const script = `<script src=/pages/groups.js?v=${version}></script>`;

  function pager(name, panel, current, pages) {
    if (pages < 2) return '';
    const move = (to, side) => `<a class="pagerbtns ${side}" href="javascript:__doPostBack('${name}$${side}','${to}')"> </a>`;
    return `<div class="FooterPager" onclick="handlePagerClick(event, '${panel}');"><span>${current > 1 ? move(current - 1, 'previous') : '<span class="pagerbtns previous"> </span>'}&nbsp;<div class="paging_wrapper"> Page <input name="${name}$PageTextBox" type="text" value="${current}" data-pages="${pages}" class="paging_input" /> of <div class="paging_pagenums_container">${count(pages)}</div></div>${current < pages ? move(current + 1, 'next') : '<span class="pagerbtns next"> </span>'}&nbsp;</span></div>`;
  }

  function controls(g, user, role, mine) {
    if (!role) {
      if (groups.requested(g.id, user.id)) return '<div class="JoinGroupDiv"><span class="btn-disabled-neutral btn-medium">Join Pending</span></div>';
      return `<div class="JoinGroupDiv"><a id="ctl00_cphRoblox_JoinGroupWithCaptcha" class="btn-neutral btn-medium" style="cursor:pointer" data-group-id="${g.id}" data-join-endpoint="/group/join" data-redirect-endpoint="/my/groups.aspx?gid=${g.id}">Join Group</a></div>`;
    }
    const primary = mine.find((m) => m.id === g.id)?.isPrimary;
    const manager = role.rank === 255 || ['CanInviteMembers', 'CanRemoveMembers', 'CanChangeRank'].some((name) => groups.can(g.id, user.id, name));
    return [
      manager ? render(t.adminControl, { groupId: g.id }) : '',
      g.owner_id === null ? '<div><input type="submit" name="ctl00$cphRoblox$ClaimButton" value="Claim Ownership" class="btn-control btn-control-medium translate" /></div>' : '',
      primary ? '<div id="ctl00_cphRoblox_ManagePrimaryGroup"><input type="submit" name="ctl00$cphRoblox$RemovePrimaryGroupButton" value="Remove Primary" id="ctl00_cphRoblox_RemovePrimaryGroupButton" class="btn-control btn-control-medium translate" /></div>' : t.primaryControl,
      t.leaveControl,
    ].join('');
  }

  function show(req, res, user, g, params, own) {
    const role = groups.roleOf(g.id, user.id);
    const mine = groups.of(user.id);
    const allows = (name) => groups.can(g.id, user.id, name);
    const roles = groups.roles(g.id);
    const chosen = roles.find((r) => r.id === Number(params.get('roleset'))) ?? roles.find((r) => r.members) ?? roles[0];
    const memberPages = Math.max(1, Math.ceil(chosen.members / MEMBERS));
    const memberPage = Math.min(memberPages, whole(params.get('members')));
    const listed = groups.members(g.id, { roleId: chosen.id, start: (memberPage - 1) * MEMBERS, count: MEMBERS });
    const members = listed.rows.map((m, index) => {
      const online = Boolean(games.presence(m.id).online);
      return render(t.member, { ...person(m, 100), index, presence: online ? 'online' : 'offline', presenceText: `${m.username} is ${online ? 'online' : 'offline'}.` });
    }).join('');
    const wallTotal = allows('CanViewWall') ? groups.wall(g.id, 0, 0).total : 0;
    const wallPages = Math.max(1, Math.ceil(wallTotal / POSTS));
    const wallPage = Math.min(wallPages, whole(params.get('wall')));
    const posts = wallTotal ? groups.wall(g.id, (wallPage - 1) * POSTS, POSTS).rows : [];
    const button = (label, attributes) => `<a class="btn-control btn-control-small" style="cursor:pointer" ${attributes}>${label}</a> `;
    const wallPosts = posts.map((w, index) => render(t.wallPost, {
      ...person({ id: w.userId, username: w.username }, 100), index, parity: index % 2 ? 'Even' : 'Odd', postText: w.body, postDate: stamp(w.at),
      postButtons: `${role && allows('CanDeletePosts') ? button('Delete', `data-delete-post="${w.id}"`) : ''}${role && w.userId !== user.id && allows('CanRemoveMembers') && groups.outranks(g.id, user.id, w.userId) ? button('Exile', `data-exile-user="${w.userId}"`) : ''}`,
    })).join('');
    const owner = g.owner_id === null ? null : findUser(g.owner_id);
    const poster = g.status_by && findUser(g.status_by);
    const content = render(t.content, {
      groupId: g.id, myRoleId: role?.id ?? 0, groupName: g.name, groupDescription: g.description, emblem: emblem(g), memberCount: groups.memberCount(g.id),
      columnClass: own ? '' : 'GroupsPage',
      leftColumn: own ? render(t.leftColumn, { groupEntries: mine.map((m) => render(t.groupEntry, { groupName: m.name, groupUrl: `/my/groups.aspx?gid=${m.id}`, emblem: emblem(m), selected: m.id === g.id ? 'selected' : '' })).join('') }) : '',
      owner: owner ? `<a style="font-style: italic;" href="${escapeHtml(profileUrl(owner.id))}">${escapeHtml(owner.username)}</a>` : 'No One!',
      myRank: role ? render(t.myRank, { rankName: role.name }) : '',
      statusView: g.status && poster && allows('CanViewStatus') ? render(t.statusView, { statusText: g.status, statusDate: stamp(g.status_at), username: poster.username, profileUrl: profileUrl(poster.id) }) : '',
      statusControls: role && allows('CanPostToStatus') ? t.statusControls : '',
      roleOptions: roles.map((r) => `<option value="${r.id}"${r.id === chosen.id ? ' selected="selected"' : ''}>${escapeHtml(r.name)}</option>`).join(''),
      roleCount: chosen.members, roleId: chosen.id,
      members: members ? `${members}${pager(ROLES, 'members', memberPage, memberPages)}` : '<div class="NoResults">No results found.</div>',
      wallBox: role && allows('CanPostToWall') ? t.wallBox : '',
      wallPosts: wallPosts || (allows('CanViewWall') ? 'Nobody has said anything yet...' : 'You do not have permission to view this wall.'),
      wallPager: pager(WALL, 'wall', wallPage, wallPages),
      controls: render(t.controls, { controlItems: controls(g, user, role, mine) }),
    });
    html(res, 200, page(req, user, { ...t, title: g.name, path: `/groups/${g.id}/${slug(g.name)}` }, `<form id=aspnetForm class=groups-form data-group-id=${g.id}>${content}</form>${script}`));
  }

  const frame = (heading, body) => `<style>#Body{padding:10px;width:970px;}</style><div id="Body" class="body-width">${heading}${body}</div>${script}`;

  function createPage(req, res, user) {
    const field = (label, control) => `<div style="margin-bottom:15px"><div class="form-label">${label}</div>${control}</div>`;
    const body = `<div class="StandardBox"><form id="create-group">${field('Name:', '<input type="text" name="name" maxlength="50" required style="width:300px">')}${field('Description:', '<textarea name="description" rows="6" maxlength="1000" class="GroupDescriptionEdit" style="float:none"></textarea>')}${field('Emblem (PNG):', '<input type="file" name="emblem" accept="image/png" required>')}${field('Require Approval', '<label><input type="radio" name="approval" value="false" checked> Anyone can join</label><br><label><input type="radio" name="approval" value="true"> Manual approval</label>')}<div class="status-error" style="display:none"></div><button type="submit" class="btn-medium btn-primary">Create Group</button></form></div>`;
    html(res, 200, page(req, user, { ...t, title: 'Create a Group', path: '/my/creategroup.aspx' }, frame('<h1>Create a Group</h1>', body)));
  }

  function noGroups(req, res, user) {
    const body = `<div class="StandardBox"><p>You are not in any groups yet.</p><p><a class="btn-medium btn-primary" href="/my/creategroup.aspx">Create</a> <a class="btn-medium btn-neutral" href="/search/groups">Find Groups</a></p></div>`;
    html(res, 200, page(req, user, { ...t, title: 'Groups', path: '/my/groups.aspx' }, frame('<h1>My Groups</h1>', body)));
  }

  function memberRows(g, user, params) {
    const current = whole(params.get('page'));
    const list = groups.members(g.id, { roleId: Number(params.get('roleset')) || 0, keyword: String(params.get('keyword') ?? '').trim().slice(0, 20), start: (current - 1) * ADMIN_MEMBERS, count: ADMIN_MEMBERS });
    const pages = Math.max(1, Math.ceil(list.total / ADMIN_MEMBERS));
    const mine = groups.roleOf(g.id, user.id);
    const below = groups.roles(g.id).filter((r) => r.rank < mine.rank);
    const rows = list.rows.map((m) => {
      const lower = m.rank < mine.rank;
      const gear = lower && groups.can(g.id, user.id, 'CanRemoveMembers') ? `<div class="dropdown"><div class="button gear init"></div><ul class="dropdown-list" style="min-width: 40px; display: none;"><li><span class="exile-user" data-kick-user="${m.id}">Kick User</span></li></ul></div>` : '';
      const select = lower && groups.can(g.id, user.id, 'CanChangeRank')
        ? `<select style="width:100px" data-change-role="${m.id}">${below.map((r) => `<option value="${r.id}"${r.id === m.roleId ? ' selected' : ''}>${escapeHtml(r.name)}</option>`).join('')}</select>`
        : `<span>${escapeHtml(groups.roles(g.id).find((r) => r.id === m.roleId).name)}</span>`;
      return `<div class="GroupMember">${gear}<div class="MemberThumbnail"><span class="avatar avatar-headshot-sm card-plain"><img src="${escapeHtml(image('headshot', m.id, 48))}" class="avatar-card-image" alt=""></span></div><div class="RepeaterText"><div class="member-name-container"><a class="notranslate" href="${escapeHtml(profileUrl(m.id))}" title="${escapeHtml(m.username)}">${escapeHtml(m.username)}</a></div></div>${select}</div>`;
    }).join('<div class="item-separator"></div>');
    const step = (to, side, on) => `<li class="pager-${side}${on ? '' : ' disabled'}">${on ? `<a class="pager ${side === 'prev' ? 'previous' : 'next'}" data-member-page="${to}"></a>` : `<span class="pager ${side === 'prev' ? 'previous' : 'next'} disabled"></span>`}</li>`;
    return `<div class="GroupAdmin">${rows || 'No results...'}</div><div class="item-separator"></div>${pages > 1 ? `<div id="GroupMembersAdminFooter"><div class="AdminFooterPager"><ul class="pager">${step(current - 1, 'prev', current > 1)}<li class="pager-cur"><span class="item">${current}</span></li><li class="pager-total"><span class="item">of</span> <span class="item">${pages}</span></li>${step(current + 1, 'next', current < pages)}</ul></div></div>` : ''}`;
  }

  function requestRows(g, params) {
    const list = groups.requests(g.id, String(params.get('keyword') ?? '').trim().slice(0, 20));
    return list.map((m) => `<div class="GroupMember"><div class="MemberThumbnail"><span class="avatar avatar-headshot-sm card-plain"><img src="${escapeHtml(image('headshot', m.id, 48))}" class="avatar-card-image" alt=""></span></div><div class="RepeaterText"><div class="member-name-container"><a class="notranslate" href="${escapeHtml(profileUrl(m.id))}">${escapeHtml(m.username)}</a></div></div><a class="btn-control btn-control-small" style="cursor:pointer" data-answer-request="${m.id}" data-accept="true">Accept</a> <a class="btn-control btn-control-small" style="cursor:pointer" data-answer-request="${m.id}" data-accept="false">Decline</a></div>`).join('<div class="item-separator"></div>') || '<div style="clear:both"> No results... </div>';
  }

  function admin(req, res, user, g) {
    const owns = g.owner_id === user.id;
    const owner = g.owner_id === null ? null : findUser(g.owner_id);
    const tab = (id, label, first) => `<div class="verticaltab${first ? ' selected' : ''}" id="${id}Tab"><a href="#nav-${id}">${label}</a></div>`;
    const pane = (id, content, first) => `<div id="${id}" class="GroupAdminContent"${first ? '' : ' style="display: none;"'}>${content}</div>`;
    const search = (id, text, all) => `<div style="margin-bottom:20px"><input type="text" id="${id}Text"> ${id === 'MemberSearch' ? `<select id="RoleSetSearchId"><option value="">Filter By Rank</option>${groups.roles(g.id).map((r) => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join('')}</select> ` : ''}<span class="btn-control btn-control-medium" id="${id}Button">${text}</span> <span class="btn-control btn-control-medium" id="${id}Reset">${all}</span></div>`;
    const members = `<div id="MembersContainer" class="GroupAdminSubsection"><h2>Members</h2><br>${search('MemberSearch', 'Search', 'Show All Members')}<div style="clear:both"><div class="ChangeRoleSetSuccess status-confirm" style="display:none;">RoleSet successfully changed.</div><div class="ChangeRoleSetFailure status-error" style="display:none;">RoleSet change failed.</div><div id="MembersList">${memberRows(g, user, new Map())}</div></div></div>`;
    const requests = groups.can(g.id, user.id, 'CanInviteMembers') ? `<div style="clear: both"></div><div id="JoinRequests" class="GroupAdminSubsection"><h2>Join Requests</h2>${search('JoinRequestSearch', 'Search', 'Show All Join Requests')}<div style="clear: both"></div><div id="JoinRequestsList">${requestRows(g, new Map())}</div></div>` : '';
    const info = `<div class="GroupAdminSubsection" style="display: inline-block"><h2>Group Information</h2><br><div style="margin: 10px; width: 100%"><img src="${escapeHtml(emblem(g))}" height="250" width="250" alt="${escapeHtml(g.name)}" class="EmblemAdminImage"><textarea id="GroupDescription" rows="2" cols="20" maxlength="1000" class="GroupDescriptionEdit">${escapeHtml(g.description)}</textarea></div><div style="text-align: left; margin-top: 20px;"><input type="file" id="UpdateEmblem" accept="image/png"></div><div style="clear: both; text-align: center"><a id="SaveGroupInfo" class="AdminFooterPager btn-small btn-primary" style="cursor:pointer">Save</a></div><br></div>`;
    const approval = (value, id, label) => `<tr><td><input type="radio" name="ApprovalRequired" value="${value}" id="${id}"${Boolean(g.approval) === value ? ' checked' : ''}><label for="${id}">${label}</label></td></tr>`;
    const settings = `<div class="GroupAdminSubsection" id="SettingsContainer"><h2>Settings</h2><br><div class="form-label">Require Approval</div><table class="settings-subsection"><tbody>${approval(false, 'SettingsAllowJoin', 'Anyone can join')}${approval(true, 'SettingsManualApproval', 'Manual approval')}</tbody></table><div><a class="btn-small btn-primary" id="GroupSettingsUpdateButton" style="cursor:pointer">Save</a></div></div><div class="GroupAdminSubsection" id="GiveOwnership"><h2>Change Group Owner</h2><div style="clear: both"></div><div class="form-label">Username:</div><input type="text" id="ChangeOwnerTextBox"> <input type="button" id="ChangeOwnerButton" value="Make Owner" class="btn-control btn-control-medium translate"><div id="ChangeOwnerErrorText" style="display:none;" class="status-error">Invalid user. The user must be a member of your group.</div></div>`;
    const hidden = 'style="text-align: center; display: none;"';
    const row = (r) => {
      const fixed = r.rank === 255;
      const has = new Set(groups.permissionNames(r));
      return `<tr data-role="${r.id}"><td><input type="text" maxlength="100" size="10" data-field="name" value="${escapeHtml(r.name)}">&nbsp;</td><td class="RolesDescriptions" style="text-align:center"><input type="text" maxlength="999" data-field="description" value="${escapeHtml(r.description)}" style="min-width:396px">&nbsp;</td><td class="RolesDescriptions" style="text-align:center"><input type="text" maxlength="3" style="width: 40px;" data-field="rank" value="${r.rank}"${fixed ? ' disabled' : ''}>&nbsp;</td>${PERMISSIONS.map(([, list]) => `<td class="RolesAllPermissions" ${hidden}>${list.map(([name, title]) => `<input type="checkbox" data-permission="${name}" title="${title}"${fixed ? ' disabled' : ''}${has.has(name) ? ' checked' : ''}> `).join('')}</td>`).join('')}<td>${fixed || r.members ? '' : `<a style="cursor:pointer" data-remove-role="${r.id}">Delete</a>`}</td></tr>`;
    };
    const rolesTab = `<div class="GroupAdminSubsection"><h2>Roles</h2><div><table class="table" cellpadding="0" cellspacing="0" border="0" id="rolesetTable"><thead><tr class="table-header"><th class="first">Name</th><th class="RolesDescriptions">Description</th><th class="RolesDescriptions">Rank (0-255)</th>${PERMISSIONS.map(([label]) => `<th class="RolesAllPermissions" ${hidden}>${label}</th>`).join('')}<th><button type="button" id="ViewAllPerms" class="btn-control btn-control-medium translate RolesDescriptions">View All Permissions</button><button type="button" id="ViewDesc" class="btn-control btn-control-medium translate RolesAllPermissions" style="display: none;">View Descriptions</button></th></tr></thead><tbody>${groups.roles(g.id).reverse().map(row).join('')}</tbody></table><div style="text-align: center"><div id="CreateRoleSetButtonContainer"><a id="CreateNewRolesetButton" class="btn-small btn-primary translate" style="float:left;cursor:pointer">Create New</a></div><a id="SaveRoles" class="btn-small btn-primary translate" style="cursor:pointer">Save</a></div><div class="info">Use RoleSets to grant status and administrative permissions to valued group members.</div></div></div>`;
    const ownerTabs = owns ? [['groupInfo', 'Group Info', info], ['settings', 'Settings', settings], ['roles', 'Roles', rolesTab]] : [];
    const heading = `<div><h2>${escapeHtml(g.name)}</h2></div><div id="GroupTitle"><div>Owned By: ${owner ? `<a style="font-style: italic;" href="${escapeHtml(profileUrl(owner.id))}">${escapeHtml(owner.username)}</a>` : 'No One!'}</div></div><hr style="clear: both">`;
    const body = `<div id="group-admin" data-group-id="${g.id}"><div class="status-error" id="AdminError" style="display:none"></div><div class="divider-right menu-area GroupAdminMenu">${tab('members', 'Members', true)}${ownerTabs.map(([id, label]) => tab(id, label)).join('')}<div class="back-to-groups"><a class="btn-control btn-control-medium translate" href="/my/groups.aspx?gid=${g.id}">Back To My Groups</a></div></div><div id="content" class="content-area">${pane('members', members + requests, true)}${ownerTabs.map(([id, , content]) => pane(id, content)).join('')}</div></div>`;
    html(res, 200, page(req, user, { ...t, title: g.name, path: `/my/groupadmin.aspx?gid=${g.id}` }, frame(heading, body)));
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

  async function postback(id, user, body) {
    const target = body.get('target') ?? '';
    const value = body.get('argument') ?? '';
    const name = target.split('$').at(-1);
    const acts = {
      NewPostButton: () => groups.post(id, user.id, body.get('post')),
      StatusSubmitButton: () => {
        const done = groups.shout(id, user.id, body.get('shout'));
        if (done) onShout(user.id, groups.get(id));
        return done;
      },
      ctl00: () => groups.setPrimary(id, user.id, true),
      RemovePrimaryGroupButton: () => groups.setPrimary(id, user.id, false),
      ctl01: () => groups.leave(id, user.id),
      ClaimButton: () => groups.claim(id, user.id),
      DeletePost: () => groups.removePost(id, user.id, Number(value)),
    };
    return Object.hasOwn(acts, name) && Boolean(acts[name]());
  }

  async function handle(req, res, lower, user, params) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/groups.aspx') {
        const id = Number(params.get('gid')) || groups.of(user.id)[0]?.id;
        const g = id && groups.get(id);
        if (g) show(req, res, user, g, params, Boolean(groups.roleOf(g.id, user.id)));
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
      if (g) show(req, res, user, g, params, false);
      return Boolean(g);
    }
    const done = (ok, error = 'Sorry, an error occurred.') => (json(res, 200, { success: ok, message: ok ? '' : error }), true);
    if (lower === '/groups/create') {
      if (!csrfOk(req, res)) return true;
      const made = groups.create(user.id, { name: params.get('name'), description: params.get('description'), approval: params.get('approval') === 'true' }, await readRaw(req, EMBLEM_MAX));
      if (!made.error) review.submit('group', made.id, user.id);
      json(res, 200, made.error ? { success: false, message: made.error } : { success: true, url: `/my/groups.aspx?gid=${made.id}` });
      return true;
    }
    if (lower === '/group/join') {
      if (!csrfOk(req, res)) return true;
      const ok = groups.join(Number((await form(req)).get('id')), user.id);
      json(res, ok ? 200 : 400, { success: ok, message: ok ? '' : 'You cannot join this group.' });
      return true;
    }
    if (/^\/(?:my|groups(?:\/\d+)?)\/groups\.aspx\/exileuseranddeleteposts$/.test(lower) || lower === '/groups/exile') {
      if (!csrfOk(req, res)) return true;
      const body = await form(req);
      return done(groups.exile(Number(body.get('selectedgroupid')), user.id, Number(body.get('userid')), body.get('deleteallpostsoption') === 'true'));
    }
    const action = /^\/groups\/(\d+)\/(postback|change-role|answer-request|configure|emblem|owner|roles|add-role|remove-role)$/.exec(lower);
    if (!action) return false;
    if (!csrfOk(req, res)) return true;
    const id = Number(action[1]);
    if (action[2] === 'emblem') {
      const problem = groups.emblem(id, user.id, await readRaw(req, EMBLEM_MAX));
      if (!problem) review.submit('group', id, user.id);
      return done(!problem, problem);
    }
    const body = await form(req);
    if (action[2] === 'postback') return done(await postback(id, user, body));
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
