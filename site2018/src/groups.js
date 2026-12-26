import fs from 'node:fs';
import path from 'node:path';
import { cleaned } from './text.js';

export const PERMISSIONS = [
  ['Posts', [['CanViewWall', 'View group wall'], ['CanViewStatus', 'View group status'], ['CanPostToWall', 'Post on group wall'], ['CanPostToStatus', 'Post group status'], ['CanDeletePosts', 'Delete group wall posts']]],
  ['Members', [['CanInviteMembers', 'Accept join requests'], ['CanRemoveMembers', 'Kick lower-ranked members'], ['CanChangeRank', 'Manage lower-ranked member ranks'], ['CanManageRelationships', 'Manage allies and enemies']]],
  ['Assets', [['CanCreateItems', 'Create group items'], ['CanManageItems', 'Configure group items'], ['CanSpendGroupFunds', 'Spend group funds'], ['CanManageGroupGames', 'Create and edit group games']]],
];
const NAMES = PERMISSIONS.flatMap(([, list]) => list.map(([name]) => name));
const ALL = 2 ** NAMES.length - 1;
const VISITOR = bits(['CanViewWall', 'CanViewStatus']);
const MEMBER = VISITOR | bits(['CanPostToWall']);
const ADMIN = ALL & ~bits(['CanSpendGroupFunds']);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OWNER = 255;
const MAX_ROLES = 40;
const MAX_RELATIONS = 100;
export const GROUP_LIMITS = [5, 10, 20, 100];
const OWNED_LIMITS = [0, 10, 20, 100];
export const EMBLEM_MAX = 4 * 1024 * 1024;

export function bits(names) {
  return names.reduce((n, name) => n | (1 << NAMES.indexOf(name)), 0);
}

const line = (text, max) => cleaned(String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' '), max);
const block = (text, max) => cleaned(String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ''), max);
const like = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

export function createGroups({ membershipOf = () => 3, db, now, dir }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL DEFAULT '', owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      approval INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '', status_by INTEGER, status_at INTEGER, emblem INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS group_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rank INTEGER NOT NULL, permissions INTEGER NOT NULL, UNIQUE (group_id, rank)
    );
    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role_id INTEGER NOT NULL REFERENCES group_roles(id), joined_at INTEGER NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (group_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS group_members_user ON group_members (user_id);
    CREATE INDEX IF NOT EXISTS group_members_role ON group_members (role_id);
    CREATE TABLE IF NOT EXISTS group_requests (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY (group_id, user_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS group_wall (
      id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS group_wall_group ON group_wall (group_id, id);
    CREATE TABLE IF NOT EXISTS group_relations (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, other_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, kind TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (group_id, other_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS group_relations_other ON group_relations (other_id, kind);
  `);
  if (!db.prepare('PRAGMA table_info(groups)').all().some((c) => c.name === 'enemies')) db.exec('ALTER TABLE groups ADD COLUMN enemies INTEGER NOT NULL DEFAULT 0');
  const had = new Set(db.prepare('PRAGMA table_info(groups)').all().map((c) => c.name));
  for (const [column, value] of [['funds', 0], ['funds_public', 0], ['games_public', 1]]) if (!had.has(column)) db.exec(`ALTER TABLE groups ADD COLUMN ${column} INTEGER NOT NULL DEFAULT ${value}`);
  db.prepare('UPDATE group_roles SET permissions = ? WHERE rank = ?').run(ALL, OWNER);
  fs.mkdirSync(dir, { recursive: true });
  const cache = new Map();
  const sql = (text) => cache.get(text) ?? cache.set(text, db.prepare(text)).get(text);
  const one = (text, ...args) => sql(text).get(...args);
  const all = (text, ...args) => sql(text).all(...args);
  const run = (text, ...args) => sql(text).run(...args);
  const n = (text, ...args) => one(text, ...args).n;

  function atomic(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const get = (id) => (Number.isSafeInteger(id) ? one('SELECT * FROM groups WHERE id = ?', id) : undefined);
  const roles = (id) => all('SELECT r.*, (SELECT COUNT(*) FROM group_members m WHERE m.role_id = r.id) AS members FROM group_roles r WHERE r.group_id = ? ORDER BY r.rank', id);
  const roleOf = (id, userId) => one('SELECT r.* FROM group_members m JOIN group_roles r ON r.id = m.role_id WHERE m.group_id = ? AND m.user_id = ?', id, userId) ?? null;
  const can = (id, userId, name) => Boolean(((roleOf(id, userId)?.permissions ?? VISITOR) >> NAMES.indexOf(name)) & 1);
  const memberCount = (id) => n('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', id);
  const outranks = (id, actor, target) => (roleOf(id, actor)?.rank ?? 0) > (roleOf(id, target)?.rank ?? OWNER);
  const mayClear = (id, actor, target) => Boolean(roleOf(id, actor)) && can(id, actor, 'CanDeletePosts') && (!roleOf(id, target) || outranks(id, actor, target));
  const lowest = (id) => one('SELECT * FROM group_roles WHERE group_id = ? ORDER BY rank LIMIT 1', id);
  const emblemFile = (id) => path.join(dir, `${id}.png`);

  function add(id, userId, role = lowest(id)) {
    run('INSERT OR IGNORE INTO group_members (group_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)', id, userId, role.id, now());
    run('DELETE FROM group_requests WHERE group_id = ? AND user_id = ?', id, userId);
  }

  function saveEmblem(id, data) {
    const file = emblemFile(id);
    fs.writeFileSync(`${file}.tmp`, data);
    fs.renameSync(`${file}.tmp`, file);
    run('UPDATE groups SET emblem = emblem + 1 WHERE id = ?', id);
  }

  const emblemError = (data) => (data?.length > PNG.length && data.length <= EMBLEM_MAX && data.subarray(0, PNG.length).equals(PNG) ? null : 'The emblem must be a PNG picture of up to 4 MB.');
  const limitOf = (userId) => GROUP_LIMITS[membershipOf(userId)] ?? GROUP_LIMITS[0];
  const ownLimit = (userId) => OWNED_LIMITS[membershipOf(userId)] ?? 0;
  const mayOwn = (userId) => n('SELECT COUNT(*) AS n FROM groups WHERE owner_id = ?', userId) < ownLimit(userId);
  const full = (userId) => n('SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?', userId) >= limitOf(userId);

  return {
    limitOf,
    full,
    get, roles, roleOf, can, memberCount, emblemFile, outranks,
    of: (userId) => all('SELECT g.*, r.name AS role, r.rank AS rank, m.is_primary AS isPrimary, (SELECT COUNT(*) FROM group_members c WHERE c.group_id = g.id) AS members FROM group_members m JOIN groups g ON g.id = m.group_id JOIN group_roles r ON r.id = m.role_id WHERE m.user_id = ? ORDER BY m.is_primary DESC, m.joined_at, g.id', userId),
    members: (id, { roleId = 0, keyword = '', start = 0, count = 12 } = {}) => {
      const where = 'FROM group_members m JOIN users u ON u.id = m.user_id JOIN group_roles r ON r.id = m.role_id WHERE m.group_id = ? AND (? = 0 OR m.role_id = ?) AND u.username LIKE ? ESCAPE \'\\\'';
      const args = [id, roleId, roleId, like(keyword)];
      return { total: n(`SELECT COUNT(*) AS n ${where}`, ...args), rows: all(`SELECT u.id, u.username, r.id AS roleId, r.rank ${where} ORDER BY m.joined_at DESC, u.id LIMIT ? OFFSET ?`, ...args, count, start) };
    },
    requests: (id, keyword = '') => all("SELECT u.id, u.username FROM group_requests q JOIN users u ON u.id = q.user_id WHERE q.group_id = ? AND u.username LIKE ? ESCAPE '\\' ORDER BY q.created_at LIMIT 100", id, like(keyword)),
    requested: (id, userId) => Boolean(one('SELECT 1 FROM group_requests WHERE group_id = ? AND user_id = ?', id, userId)),
    wall: (id, start, count) => ({ total: n('SELECT COUNT(*) AS n FROM group_wall WHERE group_id = ?', id), rows: all('SELECT w.id, w.body, w.created_at AS at, u.id AS userId, u.username FROM group_wall w JOIN users u ON u.id = w.user_id WHERE w.group_id = ? ORDER BY w.id DESC LIMIT ? OFFSET ?', id, count, start) }),
    wallPost: (id) => one('SELECT w.id, w.group_id AS groupId, w.body, w.created_at AS at, u.id AS userId, u.username FROM group_wall w JOIN users u ON u.id = w.user_id WHERE w.id = ?', id),
    groupOfRole: (id) => one('SELECT group_id AS id FROM group_roles WHERE id = ?', id)?.id ?? 0,
    wallBefore: (id, before, count) => all('SELECT w.id, w.body, w.created_at AS at, u.id AS userId, u.username FROM group_wall w JOIN users u ON u.id = w.user_id WHERE w.group_id = ? AND (? = 0 OR w.id < ?) ORDER BY w.id DESC LIMIT ?', id, before, before, count),
    pending: (userId) => all('SELECT g.* FROM group_requests q JOIN groups g ON g.id = q.group_id WHERE q.user_id = ? ORDER BY q.created_at', userId),
    search: (keyword, start, count) => ({
      total: n("SELECT COUNT(*) AS n FROM groups WHERE name LIKE ? ESCAPE '\\'", like(keyword)),
      rows: all("SELECT g.*, (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members FROM groups g WHERE name LIKE ? ESCAPE '\\' ORDER BY name = ? COLLATE NOCASE DESC, members DESC, id LIMIT ? OFFSET ?", like(keyword), keyword, count, start),
    }),
    create(userId, { name, description, approval }, emblem) {
      const title = line(name, 50);
      if (title.length < 3) return { error: 'Your group needs a name of at least 3 characters.' };
      if (one('SELECT 1 FROM groups WHERE name = ?', title)) return { error: 'That group name is already taken.' };
      const own = ownLimit(userId);
      if (!own) return { error: 'You must be a Builders Club member to create a group.' };
      if (!mayOwn(userId)) return { error: `You may only own a maximum of ${own} groups at one time.` };
      if (full(userId)) return { error: `You may only be in a maximum of ${limitOf(userId)} groups at one time.` };
      const problem = emblemError(emblem);
      if (problem) return { error: problem };
      return atomic(() => {
        const id = Number(run('INSERT INTO groups (name, description, owner_id, approval, created_at) VALUES (?, ?, ?, ?, ?)', title, block(description, 1000), userId, approval ? 1 : 0, now()).lastInsertRowid);
        const role = (label, about, rank, permissions) => Number(run('INSERT INTO group_roles (group_id, name, description, rank, permissions) VALUES (?, ?, ?, ?, ?)', id, label, about, rank, permissions).lastInsertRowid);
        role('Member', 'A regular group member.', 1, MEMBER);
        role('Admin', 'A group administrator.', 254, ADMIN);
        add(id, userId, { id: role('Owner', "The group's owner.", OWNER, ALL) });
        saveEmblem(id, emblem);
        return { id };
      });
    },
    join(id, userId) {
      const group = get(id);
      if (!group || roleOf(id, userId)) return false;
      if (full(userId)) return false;
      if (group.approval) run('INSERT OR IGNORE INTO group_requests (group_id, user_id, created_at) VALUES (?, ?, ?)', id, userId, now());
      else add(id, userId);
      return true;
    },
    leave(id, userId) {
      run('DELETE FROM group_requests WHERE group_id = ? AND user_id = ?', id, userId);
      if (!run('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', id, userId).changes) return false;
      run('UPDATE groups SET owner_id = NULL WHERE id = ? AND owner_id = ?', id, userId);
      return true;
    },
    claim(id, userId) {
      if (get(id)?.owner_id !== null || !roleOf(id, userId) || !mayOwn(userId)) return false;
      return atomic(() => {
        run('UPDATE group_members SET role_id = (SELECT id FROM group_roles WHERE group_id = ? AND rank = 255) WHERE group_id = ? AND user_id = ?', id, id, userId);
        return Boolean(run('UPDATE groups SET owner_id = ? WHERE id = ?', userId, id).changes);
      });
    },
    setPrimary(id, userId, on) {
      if (!roleOf(id, userId)) return false;
      return atomic(() => {
        run('UPDATE group_members SET is_primary = 0 WHERE user_id = ?', userId);
        if (on) run('UPDATE group_members SET is_primary = 1 WHERE group_id = ? AND user_id = ?', id, userId);
        return true;
      });
    },
    shout(id, userId, text) {
      if (!roleOf(id, userId) || !can(id, userId, 'CanPostToStatus')) return false;
      run('UPDATE groups SET status = ?, status_by = ?, status_at = ? WHERE id = ?', line(text, 255), userId, now(), id);
      return true;
    },
    post(id, userId, text) {
      const body = block(text, 500);
      if (!body || !roleOf(id, userId) || !can(id, userId, 'CanPostToWall')) return false;
      run('INSERT INTO group_wall (group_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', id, userId, body, now());
      return true;
    },
    removePost(id, userId, postId) {
      const post = one('SELECT user_id AS author FROM group_wall WHERE id = ? AND group_id = ?', postId, id);
      if (!post || (post.author !== userId && !mayClear(id, userId, post.author))) return false;
      return Boolean(run('DELETE FROM group_wall WHERE id = ? AND group_id = ?', postId, id).changes);
    },
    removePostsBy(id, actor, target) {
      if (!mayClear(id, actor, target)) return false;
      run('DELETE FROM group_wall WHERE group_id = ? AND user_id = ?', id, target);
      return true;
    },
    exile(id, actor, target, wipe) {
      if (actor === target || !can(id, actor, 'CanRemoveMembers') || !outranks(id, actor, target)) return false;
      run('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', id, target);
      if (wipe && can(id, actor, 'CanDeletePosts')) run('DELETE FROM group_wall WHERE group_id = ? AND user_id = ?', id, target);
      return true;
    },
    changeRole(id, actor, target, roleId) {
      const role = one('SELECT * FROM group_roles WHERE id = ? AND group_id = ?', roleId, id);
      if (!role || !can(id, actor, 'CanChangeRank') || !outranks(id, actor, target) || role.rank >= roleOf(id, actor).rank) return false;
      return Boolean(run('UPDATE group_members SET role_id = ? WHERE group_id = ? AND user_id = ?', roleId, id, target).changes);
    },
    answer(id, actor, target, accept) {
      if (!can(id, actor, 'CanInviteMembers') || !one('SELECT 1 FROM group_requests WHERE group_id = ? AND user_id = ?', id, target)) return false;
      if (accept && full(target)) return false;
      if (accept) add(id, target);
      else run('DELETE FROM group_requests WHERE group_id = ? AND user_id = ?', id, target);
      return true;
    },
    related: (id, kind) => (kind === 'ask'
      ? all("SELECT g.* FROM group_relations r JOIN groups g ON g.id = r.group_id WHERE r.other_id = ? AND r.kind = 'ask' ORDER BY r.created_at, g.id", id)
      : all('SELECT g.* FROM group_relations r JOIN groups g ON g.id = r.other_id WHERE r.group_id = ? AND r.kind = ? ORDER BY r.created_at, g.id', id, kind)),
    relate(id, actor, name, kind) {
      if (!roleOf(id, actor) || !can(id, actor, 'CanManageRelationships')) return 'You do not have permission to manage this group\'s relationships.';
      const other = one('SELECT * FROM groups WHERE name = ?', String(name ?? '').trim());
      if (!other) return 'There is no group with this name.';
      if (other.id === id) return 'You cannot do that with your own group.';
      if (kind === 'enemy' && !(get(id).enemies && other.enemies)) return 'Both groups must allow enemy declarations.';
      const before = one('SELECT kind FROM group_relations WHERE group_id = ? AND other_id = ?', id, other.id)?.kind;
      if (before === kind || (before === 'ask' && kind === 'ally')) return before === 'ask' ? 'You have already asked this group.' : `This group is already your ${kind}.`;
      if (n('SELECT COUNT(*) AS n FROM group_relations WHERE group_id = ?', id) >= MAX_RELATIONS) return `A group can have up to ${MAX_RELATIONS} allies and enemies.`;
      const put = (a, b, what) => run('INSERT INTO group_relations (group_id, other_id, kind, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (group_id, other_id) DO UPDATE SET kind = excluded.kind, created_at = excluded.created_at', a, b, what, now());
      atomic(() => {
        if (kind === 'enemy' || one("SELECT 1 FROM group_relations WHERE group_id = ? AND other_id = ? AND kind = 'ask'", other.id, id)) {
          put(id, other.id, kind);
          put(other.id, id, kind);
        } else {
          run('DELETE FROM group_relations WHERE group_id = ? AND other_id = ?', other.id, id);
          put(id, other.id, 'ask');
        }
      });
      return null;
    },
    unrelate(id, actor, otherId) {
      if (!roleOf(id, actor) || !can(id, actor, 'CanManageRelationships')) return 'You do not have permission to manage this group\'s relationships.';
      return run('DELETE FROM group_relations WHERE (group_id = ? AND other_id = ?) OR (group_id = ? AND other_id = ?)', id, otherId, otherId, id).changes ? null : 'These groups are not related anymore.';
    },
    configure(id, actor, { description, approval, enemies, showFunds, showGames }) {
      if (get(id)?.owner_id !== actor) return false;
      if (description !== undefined) run('UPDATE groups SET description = ? WHERE id = ?', block(description, 1000), id);
      if (approval !== undefined) run('UPDATE groups SET approval = ? WHERE id = ?', approval ? 1 : 0, id);
      if (approval !== undefined && !approval) {
        for (const asked of all('SELECT user_id AS id FROM group_requests WHERE group_id = ? ORDER BY created_at', id)) if (!full(asked.id)) add(id, asked.id);
        run('DELETE FROM group_requests WHERE group_id = ?', id);
      }
      if (showGames !== undefined) run('UPDATE groups SET games_public = ? WHERE id = ?', showGames ? 1 : 0, id);
      if (showFunds !== undefined) run('UPDATE groups SET funds_public = ? WHERE id = ?', showFunds ? 1 : 0, id);
      if (enemies !== undefined) run('UPDATE groups SET enemies = ? WHERE id = ?', enemies ? 1 : 0, id);
      return true;
    },
    emblem(id, actor, data) {
      if (get(id)?.owner_id !== actor) return 'You do not own this group.';
      const problem = emblemError(data);
      if (!problem) saveEmblem(id, data);
      return problem;
    },
    transfer(id, actor, username) {
      const target = one('SELECT u.id FROM users u JOIN group_members m ON m.user_id = u.id AND m.group_id = ? WHERE u.username = ?', id, String(username ?? '').trim());
      if (get(id)?.owner_id !== actor || !target || target.id === actor || !mayOwn(target.id)) return false;
      return atomic(() => {
        const owner = roleOf(id, actor);
        run('UPDATE group_members SET role_id = ? WHERE group_id = ? AND user_id = ?', roles(id).at(-2).id, id, actor);
        run('UPDATE group_members SET role_id = ? WHERE group_id = ? AND user_id = ?', owner.id, id, target.id);
        run('UPDATE groups SET owner_id = ? WHERE id = ?', target.id, id);
        return true;
      });
    },
    saveRoles(id, actor, changes) {
      if (get(id)?.owner_id !== actor) return 'You do not own this group.';
      const current = new Map(roles(id).map((r) => [r.id, r]));
      const next = new Map([...current].map(([k, r]) => [k, { ...r }]));
      for (const c of Array.isArray(changes) ? changes : []) {
        const role = next.get(Number(c?.id));
        if (!role) return 'That role no longer exists.';
        role.name = line(c.name, 100);
        role.description = line(c.description, 999);
        if (role.rank !== OWNER) {
          role.rank = Number(c.rank);
          role.permissions = bits(NAMES.filter((name) => Array.isArray(c.permissions) && c.permissions.includes(name)));
        }
        if (!role.name) return 'Every role needs a name.';
        if (role.rank !== OWNER && !(Number.isInteger(role.rank) && role.rank > 0 && role.rank < OWNER)) return 'Ranks must be whole numbers from 1 to 254.';
      }
      if (new Set([...next.values()].map((r) => r.rank)).size !== next.size) return 'Each role needs its own rank.';
      atomic(() => {
        for (const r of next.values()) run('UPDATE group_roles SET rank = ? WHERE id = ?', -r.id, r.id);
        for (const r of next.values()) run('UPDATE group_roles SET name = ?, description = ?, rank = ?, permissions = ? WHERE id = ?', r.name, r.description, r.rank, r.permissions, r.id);
      });
      return null;
    },
    addRole(id, actor, { name, description, rank }) {
      if (get(id)?.owner_id !== actor) return 'You do not own this group.';
      const value = Number(rank);
      const title = line(name, 100);
      if (!title) return 'Every role needs a name.';
      if (!Number.isInteger(value) || value < 1 || value >= OWNER) return 'Ranks must be whole numbers from 1 to 254.';
      if (roles(id).some((r) => r.rank === value)) return 'Each role needs its own rank.';
      if (roles(id).length >= MAX_ROLES) return `A group can have up to ${MAX_ROLES} roles.`;
      run('INSERT INTO group_roles (group_id, name, description, rank, permissions) VALUES (?, ?, ?, ?, ?)', id, title, line(description, 999), value, MEMBER);
      return null;
    },
    removeRole(id, actor, roleId) {
      const role = roles(id).find((r) => r.id === roleId);
      if (get(id)?.owner_id !== actor || !role || role.rank === OWNER) return 'That role cannot be removed.';
      if (role.members) return 'Move the members of this role to another one first.';
      if (roles(id).length <= 2) return 'A group needs at least two roles.';
      run('DELETE FROM group_roles WHERE id = ?', roleId);
      return null;
    },
    permissionNames: (role) => NAMES.filter((_, i) => (role.permissions >> i) & 1),
  };
}
