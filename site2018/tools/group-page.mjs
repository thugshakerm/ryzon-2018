import { elementEnd, replaceOnce } from './html.mjs';

function region(s, opening) {
  const at = s.indexOf(opening);
  if (at < 0) throw new Error(`pattern not found: ${opening}`);
  return [at, elementEnd(s, at)];
}

function swap(s, opening, text) {
  const [from, to] = region(s, opening);
  return s.slice(0, from) + text + s.slice(to);
}

function inner(s, opening, text) {
  const [from, to] = region(s, opening);
  return s.slice(0, s.indexOf('>', from) + 1) + text + s.slice(to - '</div>'.length);
}

const take = (s, opening) => s.slice(...region(s, opening));

const AVATAR = /href="https:\/\/www\.roblox\.com\/users\/\d+\/profile"/g;

function person(s, name) {
  return s.replace(AVATAR, 'href="@@profileUrl@@"').replaceAll(name, '@@username@@').replace(/<img src="https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}"/, '<img src="@@picture@@"').replace(/_ctrl0/g, '_ctrl@@index@@');
}

export function groupContent(content, slots) {
  let s = content;
  for (let at = s.search(/<div id="[^"]*" class="ReportAbuse">/); at >= 0; at = s.search(/<div id="[^"]*" class="ReportAbuse">/)) s = s.slice(0, at) + s.slice(elementEnd(s, at));
  for (const gone of ['<div id="ClanInvitationData"', '<div id="ad"', '<div class="AdvertiseGroup"', '<div id="ctl00_cphRoblox_rbxGroupFundsPane_GroupFunds"', '<div id="GetBC"', '<div id="GroupsPeople_Items"', '<div id="GroupsPeoplePane_Items"']) s = swap(s, gone, '');
  s = replaceOnce(s, /<input name="__RequestVerificationToken"[^>]*>/, '', 'request token');
  s = s.replace(/<script[^>]*>(?:(?!<\/script>)[\s\S])*Sys\.WebForms(?:(?!<\/script>)[\s\S])*<\/script>/g, '');
  s = replaceOnce(s, /Roblox\.ExileModal\.InitializeGlobalVars\(\d+, \d+\);/, '$(function () { Roblox.ExileModal.InitializeGlobalVars(@@myRoleId@@, @@groupId@@); });', 'exile values');

  s = swap(s, '<div id="ctl00_cphRoblox_CreateNewGroup"', '<div id="CreateGroupBtn" class="btn-large btn-primary" onclick="location.href=\'/my/creategroup.aspx\'"> Create </div>');
  const list = '<div id="ctl00_cphRoblox_MyGroupsPane_SmallThumbsPanel"';
  const entry = take(s, '<div class="GroupListItemContainer');
  const name = /<div class="GroupListName notranslate">([^<]*)</.exec(entry)[1];
  slots.groupEntry = entry.replaceAll(name, '@@groupName@@').replace(/GroupListItemContainer[^"]*/, 'GroupListItemContainer @@selected@@').replace(/href="[^"]*"/, 'href="@@groupUrl@@"').replace(/<img src="[^"]*"/, '<img src="@@emblem@@"');
  s = inner(s, list, '@@raw:groupEntries@@');
  slots.leftColumn = take(s, '<div id="left-column"');
  s = swap(s, '<div id="left-column"', '@@raw:leftColumn@@');
  s = replaceOnce(s, /<div id="mid-column"/, '<div id="mid-column" class="@@columnClass@@"', 'middle column');

  s = inner(s, '<div class="GroupThumbnail"', '<img src="@@emblem@@" height="150" width="150" border="0" alt="@@groupName@@" />');
  s = inner(s, '<div id="ctl00_cphRoblox_OwnershipPanel"', ' Owned By: @@raw:owner@@ ');
  s = replaceOnce(s, /(<div id="MemberCount">Members: )\d+/, '$1@@memberCount@@', 'member count');
  if (s.includes('<div id="ClanMemberCount"')) s = swap(s, '<div id="ClanMemberCount"', '');
  slots.myRank = take(s, '<div class="MyRank"').replace(/(class="notranslate">)[^<]*/, '$1@@rankName@@');
  s = swap(s, '<div class="MyRank"', '@@raw:myRank@@');
  s = replaceOnce(s, /(<div class="right-col">\s*<h2 class="notranslate"[^>]*>)[^<]*/, '$1@@groupName@@', 'group heading');
  s = replaceOnce(s, /(<div id="GroupDescP" class="linkify">\s*<pre class="notranslate">)[\s\S]*?(<\/pre>)/, '$1@@groupDescription@@$2', 'group description');
  s = replaceOnce(s, /(<input type="hidden" id="GroupDesc_Full"[^>]*? value=")[^"]*/, '$1@@groupDescription@@', 'full description');

  const status = '<div id="ctl00_cphRoblox_GroupStatusPane_StatusView"';
  slots.statusView = take(s, status).replace(/(class="StatusTextField linkify">)[^<]*/, '$1@@statusText@@').replace(/(StatusPoster" )href="[^"]*"([^>]*>)[^<]*/, '$1href="@@profileUrl@@"$2@@username@@').replace(/(StatusDate">)[^<]*/, '$1@@statusDate@@');
  s = swap(s, status, '@@raw:statusView@@');
  const shout = '<div id="ctl00_cphRoblox_GroupStatusPane_StatusPostControls"';
  slots.statusControls = take(s, shout);
  s = swap(s, shout, '@@raw:statusControls@@');

  s = replaceOnce(s, /(class="MembersDropDownList"[^>]*>)[\s\S]*?(<\/select>)/, '$1@@raw:roleOptions@@$2', 'role list');
  s = replaceOnce(s, /(RolesetCountHidden" type="text" value=")\d+/, '$1@@roleCount@@', 'role count');
  s = replaceOnce(s, /(currentRoleSetID" value=")\d+/, '$1@@roleId@@', 'current role');
  const member = take(s, '<div class="GroupMember"');
  slots.member = person(member, /class="NameText notranslate"[^>]*>([^<]*)/.exec(member)[1]).replace(/<img id="[^"]*iOnlineStatus"[^>]*>/, '<img src="https://static.rbxcdn.com/images/@@presence@@.png" alt="@@presenceText@@" style="border-width:0px;" />');
  const first = s.indexOf('<div class="GroupMember"');
  s = `${s.slice(0, first)}@@raw:members@@${s.slice(s.indexOf('<div style="clear:both;"></div>', s.lastIndexOf('<div class="GroupMember"')))}`;
  s = inner(s, '<div id="GroupsPeoplePane_Allies"', '');
  s = inner(s, '<div id="GroupsPeoplePane_Enemies"', '');

  slots.wallBox = take(s, '<div id="WallPostBox"');
  s = swap(s, '<div id="WallPostBox"', '@@raw:wallBox@@');
  s = swap(s, '<div id="ExileModal"', '');
  const post = take(s, '<div class="AlternatingItemTemplateOdd"');
  const author = /hlAvatar" class=" notranslate" title="([^"]*)/.exec(post)[1];
  slots.wallPost = person(post, author).replace(/<img src="\/images\/icons\/overlay[^>]*>/, '').replace('AlternatingItemTemplateOdd', 'AlternatingItemTemplate@@parity@@')
    .replace(/(GroupWall_PostContainer notranslate linkify">)[\s\S]*?(<\/div>)/, '$1@@postText@@$2').replace(/(<span style="color: Gray;">)[^<]*/, '$1@@postDate@@').replace(/(<div class="GroupWall_PostBtns"[^>]*>)\s*/, '$1@@raw:postButtons@@');
  const pager = '<div id="ctl00_cphRoblox_GroupWallPane_dlUsers_Footer_div"';
  const wall = s.indexOf('<div class="AlternatingItemTemplateOdd"');
  const [pagerAt, pagerEnd] = region(s, pager);
  s = `${s.slice(0, wall)}@@raw:wallPosts@@<div style="clear:both;"></div>@@raw:wallPager@@${s.slice(pagerEnd)}`;
  if (pagerAt < wall) throw new Error('wall pager before the wall');

  const [controls, controlsEnd] = region(s, '<div class="GroupControlsBox"');
  const box = s.slice(controls, controlsEnd);
  slots.adminControl = take(box, '<div id="AdminOptions"').replace(/https:\/\/www\.roblox\.com\/my\/groupadmin\.aspx\?gid=\d+/, '/my/groupadmin.aspx?gid=@@groupId@@');
  slots.primaryControl = take(box, '<div id="ctl00_cphRoblox_ManagePrimaryGroup"');
  slots.leaveControl = take(box, '<div id="LeaveGroup"');
  slots.controls = '<div class="GroupControlsBox"><span class="InsideBoxHeader">Controls</span>@@raw:controlItems@@</div>';
  return `<div id="Body" class="body-width">${s.slice(0, controls)}@@raw:controls@@${s.slice(controlsEnd)}</div>`;
}
