import { MAX_GROUPS } from './groups.js';

const POST_LIMIT = 500;
const SHOUT_LIMIT = 255;
const PAGE = 100;
const BC = { 0: 'None', 1: 'BC', 2: 'TBC', 3: 'OBC' };
const GUEST = { id: 0, name: 'Guest', rank: 0 };

export function createGroupApi({ groups, membershipOf, findUser, json, csrfOk, readBody, image, emblem, setting, onShout, www }) {
  const list = (res, data) => json(res, 200, { previousPageCursor: null, nextPageCursor: null, data });
  const fail = (res, status, code, message) => json(res, status, { errors: [{ code, message }] });
  const iso = (ms) => new Date(ms).toISOString();
  const person = (u) => ({ userId: u.id, username: u.username, buildersClubMembershipType: BC[membershipOf(u.id)] ?? 'None' });
  const roleView = (r) => ({ id: r.id, name: r.name, rank: r.rank });

  function shoutOf(g) {
    const poster = g.status_by && findUser(g.status_by);
    return g.status && poster ? { body: g.status, poster: person(poster), created: iso(g.status_at), updated: iso(g.status_at) } : null;
  }

  function groupView(g, viewer) {
    const owner = g.owner_id === null ? null : findUser(g.owner_id);
    return {
      id: g.id, name: g.name, description: g.description, owner: owner ? person(owner) : null, shout: groups.can(g.id, viewer, 'CanViewStatus') ? shoutOf(g) : null,
      memberCount: groups.memberCount(g.id), isBuildersClubOnly: false, publicEntryAllowed: !g.approval, isLocked: false,
    };
  }

  function permissions(id, role, userId) {
    const can = (name) => (role || name.startsWith('CanView')) && groups.can(id, userId, name);
    return {
      groupPostsPermissions: { viewWall: can('CanViewWall'), postToWall: Boolean(can('CanPostToWall')), deleteFromWall: Boolean(can('CanDeletePosts')), viewStatus: can('CanViewStatus'), postToStatus: Boolean(can('CanPostToStatus')) },
      groupMembershipPermissions: { changeRank: Boolean(can('CanChangeRank')), inviteMembers: Boolean(can('CanInviteMembers')), removeMembers: Boolean(can('CanRemoveMembers')) },
      groupManagementPermissions: { manageRelationships: Boolean(can('CanManageRelationships')), manageClan: false, viewAuditLogs: false },
      groupEconomyPermissions: { spendGroupFunds: false, advertiseGroup: false, createItems: false, manageItems: false, addGroupPlaces: false, manageGroupGames: false },
    };
  }

  function membership(g, user) {
    const role = groups.roleOf(g.id, user.id);
    return {
      groupId: g.id, isPrimary: Boolean(role && groups.of(user.id).find((m) => m.id === g.id)?.isPrimary), isPendingJoin: groups.requested(g.id, user.id),
      userRole: { user: person(user), role: role ? roleView(role) : GUEST }, permissions: permissions(g.id, role, user.id),
      areGroupGamesVisible: false, areGroupFundsVisible: false, areEnemiesAllowed: Boolean(g.enemies), canConfigure: g.owner_id === user.id, maxGroups: MAX_GROUPS,
    };
  }

  const postView = (id, w) => ({ id: w.id, poster: { user: person({ id: w.userId, username: w.username }), role: roleView(groups.roleOf(id, w.userId) ?? GUEST) }, body: w.body, created: iso(w.at), updated: iso(w.at) });

  function wall(res, g, user, params) {
    if (!groups.can(g.id, user.id, 'CanViewWall')) return fail(res, 403, 2, 'You do not have permission to access this group wall.');
    const limit = Math.min(PAGE, Math.max(1, Number(params.get('limit')) || 10));
    const rows = groups.wallBefore(g.id, Number(params.get('cursor')) || 0, limit + 1);
    const shown = rows.slice(0, limit);
    return json(res, 200, { previousPageCursor: null, nextPageCursor: rows.length > limit ? String(shown.at(-1).id) : null, data: shown.map((w) => postView(g.id, w)) });
  }

  function roleMembers(res, g, roleId, params) {
    if (!groups.roles(g.id).some((r) => r.id === roleId)) return fail(res, 403, 2, 'The roleset is invalid or does not exist.');
    const start = Math.max(0, Math.floor(Number(params.get('cursor')) || 0));
    const limit = Math.min(PAGE, Math.max(1, Number(params.get('limit')) || 10));
    const found = groups.members(g.id, { roleId, start, count: limit });
    return json(res, 200, { previousPageCursor: null, nextPageCursor: found.total > start + limit ? String(start + limit) : null, data: found.rows.map(person) });
  }

  function rolesOfUser(res, userId, primary) {
    const mine = groups.of(userId);
    const view = (m) => ({ group: groupView(groups.get(m.id), userId), role: roleView(groups.roleOf(m.id, userId)) });
    if (!primary) return json(res, 200, { data: mine.map(view) });
    const main = mine.find((m) => m.isPrimary);
    return json(res, 200, main ? view(main) : null);
  }

  const ALLOWED = 'You are not authorized to perform this action.';
  const change = (res, ok, body = {}) => (ok ? json(res, 200, typeof body === 'function' ? body() : body) : fail(res, 403, 4, ALLOWED));

  async function act(req, res, p, user) {
    const read = async () => (await readBody(req)) ?? {};
    if (p === '/v1/user/groups/primary') {
      if (req.method === 'POST') return change(res, groups.setPrimary(Number((await read()).groupId), user.id, true));
      const main = groups.of(user.id).find((m) => m.isPrimary);
      return req.method === 'DELETE' ? change(res, main && groups.setPrimary(main.id, user.id, false)) : fail(res, 404, 0, 'NotFound');
    }
    const at = /^\/v1\/groups\/(\d+)\/(.+)$/.exec(p);
    const g = at && groups.get(Number(at[1]));
    if (!g) return fail(res, 404, 1, 'The group is invalid or does not exist.');
    const action = `${req.method} ${at[2]}`;
    if (action === 'POST users') {
      if (groups.of(user.id).length >= MAX_GROUPS) return fail(res, 403, 6, 'You are already in the maximum number of groups.');
      return change(res, groups.join(g.id, user.id));
    }
    if (action === 'POST claim-ownership') return change(res, groups.claim(g.id, user.id));
    if (action === 'POST wall/posts') {
      const text = String((await read()).body ?? '');
      if (!text.trim()) return fail(res, 400, 5, 'Your post was empty, white space, or more than 500 characters.');
      return change(res, groups.post(g.id, user.id, text), () => postView(g.id, groups.wallBefore(g.id, 0, 1)[0]));
    }
    if (action === 'PATCH status') {
      const ok = groups.shout(g.id, user.id, (await read()).message);
      const next = ok && groups.get(g.id);
      if (next?.status) onShout(user.id, next);
      return change(res, ok, () => shoutOf(next) ?? { body: '', poster: person(user), created: iso(next.status_at), updated: iso(next.status_at) });
    }
    const target = /^DELETE (users|join-requests\/users|wall\/posts|wall\/users)\/(\d+)(\/posts)?$/.exec(action);
    const id = target && Number(target[2]);
    if (!target || Boolean(target[3]) !== (target[1] === 'wall/users')) return fail(res, 404, 0, 'NotFound');
    if (target[1] === 'users') return change(res, id === user.id ? groups.leave(g.id, id) : groups.exile(g.id, user.id, id, false));
    if (target[1] === 'join-requests/users') return change(res, id === user.id ? groups.requested(g.id, id) && (groups.leave(g.id, id), true) : groups.answer(g.id, user.id, id, false));
    if (target[1] === 'wall/posts') return change(res, groups.removePost(g.id, user.id, id));
    return change(res, groups.removePostsBy(g.id, user.id, id));
  }

  function groupsHost(req, res, p, params, user) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return csrfOk(req, res) ? act(req, res, p, user) : undefined;
    if (p === '/v1/groups/metadata') return json(res, 200, { groupLimit: MAX_GROUPS, currentGroupCount: groups.of(user.id).length, groupStatusMaxLength: SHOUT_LIMIT, groupPostMaxLength: POST_LIMIT, isFunCaptchaEnabled: false, isI18nEnabled: false });
    if (p === '/v1/user/groups/pending') return json(res, 200, { data: groups.pending(user.id).map((g) => groupView(g, user.id)) });
    const whose = /^\/v1\/users\/(\d+)\/groups\/(roles|primary\/role)$/.exec(p);
    if (whose) return findUser(Number(whose[1])) ? rolesOfUser(res, Number(whose[1]), whose[2] !== 'roles') : fail(res, 404, 3, 'The user is invalid or does not exist.');
    const at = /^\/(v[12])\/groups\/(\d+)(?:\/(.+))?$/.exec(p);
    const g = at && groups.get(Number(at[2]));
    if (!g) return fail(res, 404, 1, 'The group is invalid or does not exist.');
    const part = at[3] ?? '';
    if (part === '') return json(res, 200, groupView(g, user.id));
    if (part === 'membership') return json(res, 200, membership(g, user));
    if (part === 'roles') return json(res, 200, { groupId: g.id, roles: [{ ...GUEST, memberCount: 0 }, ...groups.roles(g.id).map((r) => ({ ...roleView(r), memberCount: r.members }))] });
    if (part === 'roles/guest/permissions') return json(res, 200, { groupId: g.id, role: GUEST, permissions: permissions(g.id, null, 0) });
    if (part === 'wall/posts') return wall(res, g, user, params);
    if (part === 'social-links' || part === 'payouts') return json(res, 200, { data: [] });
    if (/^relationships\/(allies|enemies)$/.test(part)) {
      const allies = part.endsWith('allies');
      const related = groups.related(g.id, allies ? 'ally' : 'enemy');
      const start = Math.max(0, Math.floor(Number(params.get('model.startrowindex') ?? params.get('startrowindex')) || 0));
      const rows = Math.min(PAGE, Math.max(1, Number(params.get('model.maxrows') ?? params.get('maxrows')) || 50));
      return json(res, 200, { groupId: g.id, relationshipType: allies ? 'Allies' : 'Enemies', totalGroupCount: related.length, relatedGroups: related.slice(start, start + rows).map((r) => groupView(r, user.id)), nextRowIndex: Math.min(related.length, start + rows) });
    }
    const members = /^roles\/(\d+)\/users$/.exec(part);
    if (members) return roleMembers(res, g, Number(members[1]), params);
    return fail(res, 404, 0, 'NotFound');
  }

  function thumbnailsHost(req, res, p, params) {
    const kind = req.method === 'GET' && /^\/v1\/(users\/avatar-headshot|games\/icons|groups\/icons)$/.exec(p)?.[1];
    if (!kind) return fail(res, 404, 0, 'NotFound');
    const size = Math.min(420, Math.max(30, parseInt(params.get('size'), 10) || 150));
    const ids = String(params.get('userids') ?? params.get('universeids') ?? params.get('groupids') ?? '').split(',').slice(0, PAGE).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
    const address = {
      'users/avatar-headshot': (id) => findUser(id) && image('headshot', id, size),
      'games/icons': (id) => `${www}/asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}&format=png`,
      'groups/icons': (id) => groups.get(id) && emblem(groups.get(id)),
    }[kind];
    return json(res, 200, { data: ids.map((id) => ({ targetId: id, state: address(id) ? 'Completed' : 'Error', imageUrl: address(id) || null })) });
  }

  return function handle(req, res, sub, url, user) {
    const p = url.pathname.toLowerCase().replace(/(.)\/$/, '$1');
    const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
    if (sub === 'groups') return groupsHost(req, res, p, params, user);
    if (sub === 'thumbnails') return thumbnailsHost(req, res, p, params);
    if (sub === 'captcha' && req.method === 'GET' && p === '/v1/captcha/metadata') return json(res, 200, { funCaptchaPublicKeys: [] });
    if (sub === 'accountsettings' && req.method === 'GET' && p === '/v1/app-chat-privacy') return json(res, 200, { appChatPrivacy: setting(user.id, 'app-chat-privacy') });
    if (sub === 'games' && req.method === 'GET' && /^\/v2\/groups\/\d+\/games$/.test(p)) return list(res, []);
    return fail(res, 404, 0, 'NotFound');
  };
}
