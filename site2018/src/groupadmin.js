import { MAX_PAYEES } from './groupfunds.js';
import { PERMISSIONS } from './groups.js';
import { escapeHtml as e } from './templates.js';
import { wholeFrom } from './numbers.js';

const SIZE = 25;
const FIELD = 'ctl00_ctl00_cphRoblox_cphMyRobloxContent_';
const HIDDEN = ' style="display:none;"';
const RIGHTS = ['CanInviteMembers', 'CanRemoveMembers', 'CanChangeRank', 'CanManageRelationships', 'CanSpendGroupFunds'];
const COIN = '<span class="icon-robux-16x16"></span>';
const number = (value) => value.toLocaleString('en-US');

const whole = (value) => wholeFrom(value, 1);

export function createGroupAdmin({ funds, itemUrl, economyApi = '', groups, review, template, page, json, html, form, csrfOk, version, image, profileUrl, findUser, emblem, address }) {
  const button = (id, label, style = 'btn-control btn-control-medium') => `<span class="${style}" id="${id}">${label}</span>`;

  function managed(user, id) {
    const g = groups.get(id);
    return g && groups.roleOf(g.id, user.id) && (g.owner_id === user.id || RIGHTS.some((name) => groups.can(g.id, user.id, name))) ? g : null;
  }

  function footer(id, current, pages) {
    if (pages < 2) return '';
    const step = (to, side, on) => `<a class="pager ${side}"${on ? ` data-rbx-page="${to}"` : ' disabled="disabled"'} aria-label="${side === 'previous' ? 'Previous' : 'Next'} page"></a>`;
    return `<div class="AdminFooterPager" id="${id}"><div class="pager">${step(current - 1, 'previous', current > 1)}<span class="item">Page</span><input type="text" class="item" size="2" id="rbx-current-page" value="${current}" aria-label="Page"><span class="item">of ${pages}</span>${step(current + 1, 'next', current < pages)}</div></div>`;
  }

  const portrait = (m, tools = '', below = '') => `<div class="GroupMember">${tools}<div class="MemberThumbnail"><span class="avatar avatar-headshot-sm card-plain"><img src="${e(image('headshot', m.id, 48))}" class="avatar-card-image" alt=""></span></div><div class="RepeaterText"><div class="member-name-container"><a class="notranslate" href="${e(profileUrl(m.id))}" title="${e(m.username)}">${e(m.username)}</a></div></div>${below}</div><div class="item-separator"></div>`;

  function membersPanel(g, user, params) {
    const roles = groups.roles(g.id);
    const mine = groups.roleOf(g.id, user.id);
    const below = roles.filter((r) => r.rank < mine.rank);
    const word = String(params.get('username') ?? '').trim().slice(0, 20);
    const chosen = Number(params.get('rolesetidtosearch')) || 0;
    const wanted = whole(params.get('pagenum'));
    const read = (at) => groups.members(g.id, { roleId: chosen, keyword: word, start: (at - 1) * SIZE, count: SIZE });
    let list = read(wanted);
    const pages = Math.max(1, Math.ceil(list.total / SIZE));
    const current = Math.min(wanted, pages);
    if (current !== wanted) list = read(current);
    const people = list.rows.map((m) => {
      const lower = m.rank < mine.rank;
      const kick = lower && groups.can(g.id, user.id, 'CanRemoveMembers') ? `<div class="dropdown"><div class="button gear init"></div><ul class="dropdown-list" style="min-width: 40px; display: none;"><li><span class="exile-user" data-user-id="${m.id}">Kick User</span></li></ul></div>` : '';
      const rank = lower && groups.can(g.id, user.id, 'CanChangeRank') ? `<select style="width:100px" onchange="ChangeRoleSet(&quot;DropDown-${m.id}&quot;, &quot;${m.id}&quot;)" id="DropDown-${m.id}" aria-label="Rank of ${e(m.username)}">${below.map((r) => `<option value="${r.id}" title="${e(r.name)}"${r.id === m.roleId ? ' selected' : ''}>${e(r.name)}</option>`).join('')}</select>` : '';
      return portrait(m, kick, rank);
    }).join('');
    return `<h2>Members</h2><br><div id="searchbox" style="margin-bottom:20px"><input type="text" id="MemberSearchText" value="${e(word)}" aria-label="Username"> <select id="RoleSetSearchId" name="RoleSetSearchId" aria-label="Filter By Rank"><option value="">Filter By Rank</option>${roles.map((r) => `<option value="${r.id}"${r.id === chosen ? ' selected' : ''}>${e(r.name)}</option>`).join('')}</select> ${button('MemberSearchButton', 'Search')} ${button('MemberListReset', 'Show All Members')}</div><div style="clear:both"><div class="ChangeRoleSetSuccess status-confirm"${HIDDEN}>RoleSet successfully changed.</div><div class="ChangeRoleSetFailure status-error"${HIDDEN}>RoleSet change failed.</div><div class="GroupAdmin">${people || 'No results...'}</div><div style="clear:both"></div>${footer('GroupMembersAdminFooter', current, pages)}</div>`;
  }

  function requestsPanel(g, params) {
    const word = String(params.get('username') ?? '').trim().slice(0, 20);
    const all = groups.requests(g.id, word);
    const pages = Math.max(1, Math.ceil(all.length / SIZE));
    const current = Math.min(whole(params.get('pagenum')), pages);
    const list = all.slice((current - 1) * SIZE, current * SIZE);
    const answers = (m) => `<span class="btn-control btn-control-small accept-join-request" data-rbx-join-request="${m.id}">Accept</span> <span class="btn-control btn-control-small decline-join-request" data-rbx-join-request="${m.id}">Decline</span>`;
    const ids = list.map((m) => m.id).join(',');
    const every = (kind, label) => `<span class="btn-control btn-control-medium ${kind}-all-join-request" data-rbx-group-id="${g.id}" data-rbx-group-requests-id="[${ids}]">${label}</span>`;
    return `<h2>Join Requests</h2><div></div><div id="searchBoxJoinRequests" style="float: left; margin-bottom: 20px"><input type="text" id="JoinRequestSearchText" value="${e(word)}" aria-label="Username"> ${button('JoinRequestSearchButton', 'Search')} ${button('JoinRequestReset', 'Show All Join Requests')}</div><div style="clear: both"></div><div id="JoinRequestsList"><div class="GroupAdmin" style="clear:both">${list.length ? `${list.map((m) => portrait(m, '', answers(m))).join('')}<div style="clear:both">${every('accept', 'Accept All')} ${every('decline', 'Decline All')}</div>` : 'No results...'}</div>${footer('GroupJoinRequestsAdminFooter', current, pages)}</div>`;
  }

  function relations(g) {
    const row = (o, tools) => `<div style="position: relative;"><a title="${e(o.name)}" href="${e(address(o))}" style="display:inline-block;cursor:pointer;"><img src="${e(emblem(o))}" height="42" width="42" border="0" alt="${e(o.name)}"></a><a href="${e(address(o))}" style="position: absolute; top: 12px; margin-left: 10px;">${e(o.name)}</a><span style="position: absolute; top: 10px; right: 0">${tools}</span></div>`;
    const remove = (o, label = 'Remove') => `<a class="btn-negative btn-small" data-unrelate="${o.id}"><span>${label}</span></a>`;
    const list = (kind, title) => {
      const found = groups.related(g.id, kind);
      return found.length ? `<br><br><div class="form-label">${title}</div>${found.map((o) => row(o, kind === 'ask' ? `<a class="btn-primary btn-small" data-relate="ally" data-group-name="${e(o.name)}"><span>Accept</span></a> ${remove(o, 'Decline')}` : remove(o))).join('')}` : '';
    };
    const ask = (kind, id, label) => `<br><div><div class="form-label" style="display: inline">Group Name:</div> <input type="text" id="${FIELD}${id}TextBox" data-rbx-bound-btn="#${id}Button" aria-label="Group Name" maxlength="50"> <a id="${id}Button" class="btn-primary btn-small" data-relate="${kind}" data-name-from="#${FIELD}${id}TextBox"><span>${label}</span></a></div>`;
    return `<div class="AlliesAndEnemiesUpdatePanel"><div class="status-error" id="RelationshipError"${HIDDEN}></div><div class="status-confirm" id="RelationshipSent"${HIDDEN}>Ally request sent.</div><div id="Allies" class="GroupAdminSubsection"><h2>Allies</h2>${ask('ally', 'AllyName', 'Send Ally Request')}${list('ask', 'Ally Requests')}${list('ally', 'Allied Groups')}</div>${g.enemies ? `<div id="Enemies" class="GroupAdminSubsection"><h2>Enemies</h2>${ask('enemy', 'EnemyName', 'Declare Enemy')}${list('enemy', 'Enemy Groups')}</div>` : ''}</div>`;
  }

  function rolesPanel(g) {
    const center = 'style="text-align: center"';
    const row = (r) => {
      const fixed = r.rank === 255;
      const has = new Set(groups.permissionNames(r));
      const boxes = PERMISSIONS.map(([, list]) => `<td class="RolesAllPermissions" ${center}>${list.map(([name, title]) => `<input type="checkbox" name="${r.id}-Permission:${name}" class="tooltip-right" title="${title}" aria-label="${title}"${fixed ? ' disabled="disabled"' : ''}${has.has(name) ? ' checked="checked"' : ''}> `).join('')}</td>`).join('');
      const text = (name, max, value, more) => `<input type="text" maxlength="${max}" name="${r.id}-${name}" value="${e(value)}" aria-label="${name}" ${more}>&nbsp;`;
      const edit = fixed ? '' : `<button type="button" class="btn-control btn-control-medium translate RolesDescriptions" data-rbx-roleset-name="${e(r.name)}" data-rbx-roleset-id="${r.id}">Permissions</button>`;
      const drop = fixed ? '' : r.members ? '<span class="tooltip-left" title="There are some users in this RoleSet. You can\'t delete it."><div class="deleteRoleSetButtonDisabled"></div></span>' : `<div class="deleteRoleSetButton" onclick="DeleteRoleSetPanel.open('${r.id}')"></div>`;
      return `<tr data-role="${r.id}"><td>${text('Name', 100, r.name, 'size="10"')}</td><td class="RolesDescriptions" ${center}>${text('Description', 999, r.description, 'style="min-width:396px"')}</td><td class="RolesDescriptions" ${center}>${text('Rank', 3, r.rank, `style="width: 40px;"${fixed ? ' disabled' : ''}`)}</td>${boxes}<td class="RolesDescriptions" ${center}>${edit}</td><td class="RolesDescriptions" ${center}>${drop}</td>${fixed ? '<td class="RolesAllPermissions"></td>' : `<td class="RolesAllPermissions SelectHorizontal" ${center}><a>Toggle All</a></td>`}</tr>`;
    };
    const heads = PERMISSIONS.map(([label]) => `<th class="RolesAllPermissions" ${center}>${label}</th>`).join('');
    const sections = PERMISSIONS.map(([label, list]) => `<div class="accord-section"><div class="accord-header notranslate"><div class="accord-arrow">&#9654;</div>${label}</div><div class="accord-content notranslate">${list.map(([name, title]) => `<div><label><input type="checkbox" name="${name}">${title}</label></div>`).join('')}</div></div>`).join('');
    const field = (label, name, max) => `<tr style="text-align: center"><td class="form-label" align="right">${label}:</td><td class="right-text-box"><input type="text" name="${name}" maxlength="${max}" aria-label="${label}"></td></tr>`;
    return `<div class="GroupAdminSubsection"><h2>Roles</h2><div class="status-error" id="RolesError"${HIDDEN}></div><div><table class="table" cellpadding="0" cellspacing="0" border="0" id="rolesetTable"><thead><tr class="table-header"><th class="first">Name</th><th class="RolesDescriptions">Description</th><th class="RolesDescriptions">Rank (0-255)</th>${heads}<th colspan="2" class="RolesDescriptions"><button type="button" id="ViewAllPerms" class="btn-control btn-control-medium translate RolesDescriptions">View All Permissions</button></th><th class="RolesAllPermissions"><button type="button" id="ViewDesc" class="btn-control btn-control-medium translate RolesAllPermissions">View Descriptions</button></th></tr></thead><tbody>${groups.roles(g.id).reverse().map(row).join('')}</tbody></table><div style="text-align: center"><div id="CreateRoleSetButtonContainer"><a class="btn-small btn-primary translate" style="float:left">Create New</a></div><a id="${FIELD}grouprolesetmodifier_UpdateButton" class="btn-small btn-primary translate">Save</a></div><div class="info">Use RoleSets to grant status and administrative permissions to valued group members.</div></div><div id="rolesetPermissions"${HIDDEN}><div class="accordion" style="text-align:left">${sections}</div></div><div${HIDDEN}><div id="CreateRoleSetPanelBody"><table style="width: 100%"><tbody>${field('Name', 'newRoleSetNameTextBox', 100)}${field('Description', 'newRoleSetDescTextBox', 999)}${field('Rank (1-254)', 'newRoleSetRankTextBox', 3)}</tbody></table></div><button type="button" id="DeleteRolesetButton"></button><button type="button" id="UpdatePermissionsButton"></button><input type="hidden" id="RoleSetToDeleteId"></div></div>`;
  }

  const face = (id, name = '') => `<div class="roblox-avatar-image" data-user-id="${id}" data-image-size="tiny"${name ? ` title="${e(name)}"` : ''}></div>`;
  const entry = (payee, share) => `<div class="entry${payee ? '' : ' template'}"><div class="avatar-wrapper">${payee ? face(payee.id, payee.username) : ''}</div><div class="username">${payee ? e(payee.username) : ''}</div><div class="percentage">${share}</div>`;
  const editable = (payee) => `${entry(payee, `<input placeholder="0" aria-label="Share"${payee ? ` value="${payee.percentage}"` : ''}> <span class="percent-sign">%</span>`)}<div class="remove"><span class="btn-control btn-control-medium">Remove</span></div><div style="clear:both;"></div></div>`;

  function revenuePanel(g) {
    const line = (label, name) => `<tr><td class="categories">${label}</td><td class="credit ${name}"></td></tr>`;
    const periods = ['Day', 'Week', 'Month', 'Year'].map((p) => `<option value="${p.toLowerCase()}">${p}</option>`).join('');
    return `<ul class="nav nav-pills"><li class="active" data-content-class="summary"><a>Summary</a></li><li data-content-class="line-item"><a>Line Item</a></li></ul><div class="summary" data-economy-summary-url="${economyApi}/v1/groups/${g.id}/revenue/summary"><div class="timePeriod"><span class="label">Time Period: </span> <select aria-label="Time Period">${periods}</select></div><div class="summary-container"><div class="columns-container"><div class="column"><div class="status-error"${HIDDEN}>Sorry, an error occurred. Please try again.</div><div class="summary-table"><h2>Robux</h2><table class="table" cellpadding="0" cellspacing="0" border="0"><tbody><tr class="table-header"><th class="categories first">Categories</th><th class="credit">Amount</th></tr>${line('Sale of Goods', 'SaleOfGoods')}${line('Pending Sales', 'PendingSales')}${line('Group Revenue Payout', 'GroupPayouts')}</tbody></table><div class="total robux-total"><span>TOTAL</span> ${COIN}<span class="total-number"></span></div></div></div></div></div></div><div class="line-item" data-get-url="/currency/line-items/${g.id}"><h2>Sales</h2><table class="table" cellpadding="0" cellspacing="0" border="0"><thead><tr class="table-header"><th class="first date">Date</th><th class="avatar">Purchaser</th><th class="description">Description</th><th class="amount">Amount</th></tr></thead><tbody></tbody></table><div class="error"${HIDDEN}>Sorry, an error occurred. Please try again.</div></div>`;
  }

  function salesRows(id, start) {
    const list = funds.sales(id, start, SIZE + 1);
    const rows = list.slice(0, SIZE).map((s) => `<tr><td class="date">${new Date(s.at).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'numeric', day: 'numeric', year: '2-digit' })}</td><td class="avatar">${s.userId ? `<div class="roblox-avatar-image" data-user-id="${s.userId}" data-image-size="tiny" data-no-overlays="true"></div><span>${e(s.username)}</span>` : ''}</td><td class="description">Sold <a href="${e(itemUrl(s))}">${e(s.itemName)}</a>${s.pending ? ' (Pending)' : ''}</td><td class="amount">${COIN} ${number(s.amount)}</td></tr>`).join('');
    return rows + (list.length > SIZE ? '<tr class="more"><td colspan="4"><span class="btn-control btn-control-small">More</span></td></tr>' : '');
  }

  function payoutsPanel(g) {
    const payees = funds.payees(g.id);
    const kept = 100 - payees.reduce((n, p) => n + p.percentage, 0);
    const search = `<div class="group-search-members" data-url="/groups/${g.id}/search-members"><h3>Add Group Members:</h3><div class="search-container"><input aria-label="Username"> <span class="btn-control btn-control-medium search-btn">Search Members</span></div><div class="results"></div></div>`;
    const dialog = (id, title, body, action, address) => `<div id="${id}" class="PurchaseModal simplemodal-data"><div class="titleBar">${title}</div><div class="PurchaseModalBody"><div class="PurchaseModalMessage">${search}${body}<div class="error-message" style="display: none;"></div></div><div class="PurchaseModalButtonContainer"><span class="btn-medium btn-neutral" data-post-url="/groups/${g.id}/${address}">${action}</span><span class="btn-medium btn-negative">Cancel</span></div></div></div>`;
    const once = `<div class="filters">Distributing &nbsp;&nbsp;&nbsp; <span class="currency" value="1">Robux</span> &nbsp;&nbsp;&nbsp; by &nbsp;&nbsp;&nbsp; <select class="distribution-type" aria-label="Distribution"><option value="amount">Amount</option><option value="percentage">Percentage</option></select></div><div class="available-robux">Available ${COIN}<span>:&nbsp;</span> <span class="available-amount">${number(funds.balance(g.id))}</span></div><div class="entries"></div><div class="remainder">Total to be paid out: <span class="label"><span class="remainder-span">0</span> &nbsp;&nbsp;&nbsp; <span class="currency-type icon-robux-16x16">&nbsp;</span><span class="percent-sign" style="display:none;">%</span></span><span class="total-by-amount" style="display:none;">&nbsp;(<span class="robuxIcon" data-new-robux-icon-enabled="True"></span><span class="robuxAmount"></span>)</span></div>`;
    const repeated = `<div class="filters">Distributing &nbsp; ${COIN}</div><div class="entries">${payees.map(editable).join('')}</div><div class="remainder">Revenue going to group fund: <span class="label"><span class="remainder-span">${kept}</span>%</span></div>`;
    const texts = {
      search: { noResults: 'No results found.', error: 'Sorry, an error occurred.', duplicateMember: 'That user has already been added.' },
      payout: { error: 'Sorry, an error occurred.', invalidInput: 'Invalid input.', invalidPercentage: 'Total percentage cannot be over 100.', notAllAmountsPositive: 'You must enter a positive amount before paying out.', notEnoughInFund: 'You do not have that much in your group fund.', success: 'Success!', noUserProvided: 'Please provide at least one member for a payout.', tooManyUsers: 'You have reached the maximum members for a payout.' },
    };
    return `<div class="one-time"><h2>One-Time Payout</h2><div class="distribute-btn"><span class="btn-medium btn-neutral" id="distribute-btn">Distribute</span></div></div><div class="recurring"><h2>Recurring Payout</h2><br><h3>Distributing &nbsp; ${COIN}</h3><div class="recurring-payouts"><div class="entries">${payees.length ? payees.map((p) => `${entry(p, `${p.percentage}%`)}<div style="clear:both;"></div></div>`).join('') : '<span>Group revenue is not being distributed.</span>'}</div><div class="remainder">Revenue going to group fund: <span class="label">${kept}%</span></div><div class="update"><a class="btn-medium btn-neutral">Configure</a></div></div></div><div style="display:none;">${dialog('payout-form', 'One-Time Payout', once, 'Pay', 'one-time-payout')}${dialog('update-distribution-form', 'Recurring Distribution', repeated, 'Update', 'recurring-payout')}</div>${editable(null)}<script>$(function () { Roblox.require('Widgets.AvatarImage', function (item) { item.populate(); }); Roblox.Group.Search.Resources = ${JSON.stringify(texts.search)}; Roblox.Group.Payout.Resources = ${JSON.stringify(texts.payout)}; Roblox.Group.Payout.MaxPayoutMembers = ${MAX_PAYEES}; });</script>`;
  }

  function show(req, res, user, g) {
    const owns = g.owner_id === user.id;
    const spends = groups.can(g.id, user.id, 'CanSpendGroupFunds');
    const owner = g.owner_id === null ? null : findUser(g.owner_id);
    const approval = (value, id, label) => `<tr><td><input type="radio" name="ApprovalRequired" value="${value}" id="${id}"${Boolean(g.approval) === value ? ' checked=""' : ''}><label for="${id}">${label}</label></td></tr>`;
    const info = () => `<div class="GroupAdminSubsection" style="display: inline-block"><h2>Group Information</h2><br><div class="status-error" id="GroupInfoError"${HIDDEN}></div><div style="margin: 10px; width: 100%"><a class="EmblemAdminImage" title="${e(g.name)}" href="${e(address(g))}" style="display:inline-block;height:250px;width:250px;vertical-align:top;cursor:pointer;"><img src="${e(emblem(g))}" height="250" width="250" border="0" alt="${e(g.name)}" class="EmblemAdminImage"></a><textarea rows="2" cols="20" id="${FIELD}GroupDescription" class="GroupDescriptionEdit" maxlength="1000" aria-label="Description">${e(g.description)}</textarea></div><div style="text-align: left; margin-top: 20px;"><input type="file" id="${FIELD}UpdateEmblemFileUpload" accept="image/png" aria-label="Emblem"></div><div style="clear: both; text-align: center"><a id="${FIELD}UploadNewEmblemButton" class="AdminFooterPager btn-small btn-primary">Save</a></div><br></div>`;
    const settings = () => `<div class="GroupAdminSubsection" id="SettingsContainer"><h2>Settings</h2><br><div class="form-label">Require Approval</div><table class="settings-subsection"><tbody>${approval(false, 'SettingsAllowJoin', 'Anyone can join')}${approval(true, 'SettingsManualApproval', 'Manual approval')}</tbody></table><div class="form-label">Miscellaneous</div><div class="settings-subsection"><input type="checkbox" id="AllowEnemiesCheckBox"${g.enemies ? ' checked=""' : ''}><label for="AllowEnemiesCheckBox">Allow enemy declarations</label><br><input type="checkbox" id="AllowGroupFundsVisibleCheckBox"${g.funds_public ? ' checked=""' : ''}><label for="AllowGroupFundsVisibleCheckBox">Group funds are publicly visible</label><br><input type="checkbox" id="GroupGamesVisibleCheckBox"${g.games_public ? ' checked=""' : ''}><label for="GroupGamesVisibleCheckBox">Group games are visible on the group home page</label></div><div><a class="btn-small btn-primary" id="GroupSettingsUpdateButton">Save</a></div></div><div class="GroupAdminSubsection" id="GiveOwnership"><h2>Change Group Owner</h2><div style="clear: both"></div><div class="form-label">Username:</div> <input type="text" id="ChangeOwnerTextBox" aria-label="Username"> <input type="button" id="ChangeOwnerButton" value="Make Owner" class="btn-control btn-control-medium translate" onclick="ChangeOwnerPanel.open()"><div id="ChangeOwnerErrorText"${HIDDEN} class="status-error">Invalid user. The user must be a member of your group.</div></div>`;
    const requests = groups.can(g.id, user.id, 'CanInviteMembers') ? `<div style="clear: both"></div><div id="JoinRequests" class="GroupAdminSubsection">${requestsPanel(g, new Map())}</div>` : '';
    const tabs = [
      ['members', 'members', 'Members', `<div id="MembersContainer" class="GroupAdminSubsection">${membersPanel(g, user, new Map())}</div>${requests}`],
      owns && ['groupInfo', 'groupInfo', 'Group Info', info()],
      owns && ['settings', 'settings', 'Settings', settings()],
      groups.can(g.id, user.id, 'CanManageRelationships') && ['relationship', 'relationship', 'Relationships', relations(g)],
      owns && ['roles', 'roles', 'Roles', rolesPanel(g)],
      spends && ['revenue', 'revenue', 'Revenue', revenuePanel(g)],
      spends && ['payouts', 'payouts', 'Payouts', payoutsPanel(g)],
    ].filter(Boolean);
    const vars = JSON.stringify([g.id, `/groups/${g.id}/groupmembers-html`, `/groups/${g.id}/joinrequests-html`, '', false, address(g), groups.roles(g.id).at(-2).name]).replace(/</g, '\\u003c').slice(1, -1);
    const body = `<div id="Body" class="body-width group-admin-body" data-group-id="${g.id}"><div class="system-feedback"><div class="alert-system-feedback"><div class="alert alert-success"></div></div><div class="alert-system-feedback"><div class="alert alert-warning"></div></div></div><div><h2>${e(g.name)}</h2></div><div id="GroupTitle"><div>Owned By: ${owner ? `<a style="color: Purple; font-style: italic;" href="${e(profileUrl(owner.id))}">${e(owner.username)}</a>` : 'No One!'}</div>${spends ? `<div>Group Funds: ${COIN}<span>${number(funds.balance(g.id))}</span></div>` : ''}</div><hr style="clear: both"><div class="divider-right menu-area GroupAdminMenu">${tabs.map(([id, , label], i) => `<div class="verticaltab${i ? '' : ' selected'}" id="${id}Tab"><a href="#nav-${id}">${label}</a></div>`).join('')}<div class="back-to-groups"><a class="btn-control btn-control-medium translate" href="${e(address(g))}">Back To My Groups</a></div></div><div id="content" class="content-area">${tabs.map(([id, , , content], i) => `<div id="${id}" class="GroupAdminContent"${i ? HIDDEN : ''}>${content}</div>`).join('')}</div><div style="clear:both"></div></div><script>$(function () { Roblox.ExileModal.InitializeGlobalVars(${groups.roleOf(g.id, user.id).id}, ${g.id}); Roblox.GroupAdmin.InitializeGlobalVars(${vars}); });</script>`;
    html(res, 200, page(req, user, { ...template, pageScripts: `${template.pageScripts}<script src=/pages/groupadmin.js?v=${version}></script>`, title: g.name, path: `/my/groupadmin.aspx?gid=${g.id}` }, body));
  }

  async function handle(req, res, lower, user, params) {
    const spends = (id) => Boolean(managed(user, id)) && groups.can(id, user.id, 'CanSpendGroupFunds');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const lines = /^\/currency\/line-items\/(\d+)\/(\d{1,9})$/.exec(lower);
      if (lines) {
        if (!spends(Number(lines[1]))) return false;
        html(res, 200, salesRows(Number(lines[1]), Number(lines[2])));
        return true;
      }
      const search = /^\/groups\/(\d+)\/search-members\/([\w%]{1,60})$/.exec(lower);
      if (search) {
        if (!spends(Number(search[1]))) return false;
        json(res, 200, groups.members(Number(search[1]), { keyword: search[2].slice(0, 20), count: 10 }).rows.map((m) => ({ UserId: m.id, UserName: m.username })));
        return true;
      }
      const panel = /^\/groups\/(\d+)\/(groupmembers|joinrequests)-html$/.exec(lower);
      if (!panel) return false;
      const g = managed(user, Number(panel[1]));
      if (!g || (panel[2] === 'joinrequests' && !groups.can(g.id, user.id, 'CanInviteMembers'))) return false;
      html(res, 200, panel[2] === 'groupmembers' ? membersPanel(g, user, params) : requestsPanel(g, params));
      return true;
    }
    const payout = /^\/groups\/(\d+)\/(?:one-time-payout\/(true|false)|recurring-payout)$/.exec(lower);
    if (payout && req.method === 'POST') {
      if (!csrfOk(req, res)) return true;
      const id = Number(payout[1]);
      const entries = (await form(req)).get('percentages');
      const problem = payout[2] ? funds.payOnce(id, user.id, entries, payout[2] === 'true') : funds.setRecurring(id, user.id, entries);
      json(res, problem ? 400 : 200, { success: !problem, message: problem ?? '' });
      return true;
    }
    const known = /^\/(?:groups\/api\/change-member-rank|group\/(?:handle-join-request|handle-all-join-requests|update-group-settings|change-group-owner|relate|unrelate))$/;
    if (req.method !== 'POST' || !known.test(lower)) return false;
    if (!csrfOk(req, res)) return true;
    const body = await form(req);
    const id = Number(params.get('groupid') ?? body.get('groupid'));
    const done = (ok, message = 'Sorry, an error occurred.') => (json(res, 200, { success: Boolean(ok), message: ok ? '' : message }), true);
    if (lower === '/groups/api/change-member-rank') return done(groups.changeRole(id, user.id, Number(params.get('targetuserid')), Number(params.get('newrolesetid'))));
    if (lower === '/group/handle-join-request') return done(groups.answer(id, user.id, Number(body.get('groupjoinrequestid')), body.get('accept') !== 'false'));
    if (lower === '/group/handle-all-join-requests') {
      const ids = [...body].filter(([k]) => /^groupjoinrequestids(?:\[\])?$/.test(k)).flatMap(([, v]) => String(v).split(',')).map(Number).slice(0, SIZE);
      return done(ids.map((one) => groups.answer(id, user.id, one, body.get('accept') !== 'false')).some(Boolean));
    }
    if (lower === '/group/update-group-settings') return done(groups.configure(id, user.id, { approval: body.get('approvalrequired') === 'true', enemies: body.get('enemiesallowed') === 'true', showFunds: body.get('displaygroupfunds') === 'true', showGames: body.get('groupgamesvisible') === 'true' }));
    if (lower === '/group/change-group-owner') return done(groups.transfer(id, user.id, body.get('newownername')));
    const problem = lower === '/group/relate' ? groups.relate(id, user.id, body.get('name'), body.get('kind') === 'enemy' ? 'enemy' : 'ally') : groups.unrelate(id, user.id, Number(body.get('otherid')));
    return done(!problem, problem);
  }

  return { handle, managed, show };
}
