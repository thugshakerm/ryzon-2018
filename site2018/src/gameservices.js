import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createProductServices } from './productservices.js';

const MAX_VALUE = 260000;
const MAX_FORM = MAX_VALUE * 6 + 4096;
const MAX_KEYS = 256;
const MAX_BLOB = 1024 * 1024;
const FRIEND_LIMIT = 200;
const BLOCK_LIMIT = 100;

export function placeInfo(dir, id) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const file = path.join(dir, `${id}.rbxlx`);
  if (!fs.existsSync(file) && !fs.existsSync(path.join(dir, `${id}.rbxl`))) return null;
  let meta = {};
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
  } catch {}
  return {
    id,
    name: String(meta.name ?? `Place ${id}`),
    description: String(meta.description ?? ''),
    creatorId: Number(meta.creatorId ?? 1),
    groupId: Number(meta.groupId) || null,
    creatorName: String((meta.groupId ? meta.groupName : meta.creatorName) ?? 'RYZON'),
    avatarType: ['MorphToR6', 'MorphToR15'].includes(meta.avatarType) ? meta.avatarType : 'PlayerChoice',
  };
}

export function createChatFilter(file) {
  let stamp = null;
  let pattern = null;
  return (text) => {
    let mtime = 0;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {}
    if (mtime !== stamp) {
      stamp = mtime;
      const words = mtime ? fs.readFileSync(file, 'utf8').split('\n').map((w) => w.trim()).filter(Boolean) : [];
      pattern = words.length
        ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
        : null;
    }
    return pattern ? text.replace(pattern, (m) => '#'.repeat(m.length)) : text;
  };
}

export function createDataStores(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS data_stores (
      place_id INTEGER NOT NULL,
      type     TEXT    NOT NULL,
      scope    TEXT    NOT NULL,
      store    TEXT    NOT NULL,
      target   TEXT    NOT NULL,
      value    TEXT    NOT NULL,
      number   INTEGER,
      PRIMARY KEY (place_id, type, scope, store, target)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS data_stores_sorted ON data_stores (place_id, scope, store, number) WHERE type = 'sorted';
    CREATE TABLE IF NOT EXISTS player_blobs (
      place_id INTEGER NOT NULL,
      user_id  INTEGER NOT NULL,
      data     BLOB    NOT NULL,
      PRIMARY KEY (place_id, user_id)
    ) WITHOUT ROWID;
  `);
  const where = 'place_id = ? AND type = ? AND scope = ? AND store = ? AND target = ?';
  const read = db.prepare(`SELECT value FROM data_stores WHERE ${where}`);
  const write = db.prepare('INSERT OR REPLACE INTO data_stores (place_id, type, scope, store, target, value, number) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const drop = db.prepare(`DELETE FROM data_stores WHERE ${where}`);
  const sorted = (order) =>
    db.prepare(
      `SELECT target, value FROM data_stores
       WHERE place_id = ? AND type = 'sorted' AND scope = ? AND store = ? AND number >= ? AND number <= ?
       ORDER BY number ${order}, target ${order} LIMIT ? OFFSET ?`,
    );
  const ascending = sorted('ASC');
  const descending = sorted('DESC');
  const args = (k) => [k.placeId, k.type, k.scope, k.store, k.target];
  const get = (k) => read.get(...args(k))?.value ?? null;

  function set(k, value) {
    let number = null;
    if (k.type === 'sorted') {
      number = Number(value);
      if (!Number.isSafeInteger(number)) return false;
    }
    if (Buffer.byteLength(value) > MAX_VALUE) return false;
    write.run(...args(k), value, number);
    return true;
  }

  return {
    get,
    set,
    remove(k) {
      const old = get(k);
      drop.run(...args(k));
      return old;
    },
    increment(k, delta) {
      const old = get(k);
      const current = old === null ? 0 : Number(old);
      if (!Number.isSafeInteger(current) || !Number.isSafeInteger(current + delta)) return null;
      return set(k, String(current + delta)) ? current + delta : null;
    },
    page({ placeId, scope, store, asc, size, offset, min, max }) {
      const rows = (asc ? ascending : descending).all(placeId, scope, store, min, max, size + 1, offset);
      return { rows: rows.slice(0, size), more: rows.length > size };
    },
    blob: (placeId, userId) => db.prepare('SELECT data FROM player_blobs WHERE place_id = ? AND user_id = ?').get(placeId, userId)?.data ?? null,
    setBlob: (placeId, userId, data) => db.prepare('INSERT OR REPLACE INTO player_blobs (place_id, user_id, data) VALUES (?, ?, ?)').run(placeId, userId, data),
  };
}

export function createSocial(db, now, changed = () => {}, closed = () => false) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS friend_links (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      other_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT    NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, other_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS friend_links_other ON friend_links (other_id, kind);
  `);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_blocks'").get()) {
    db.exec(`
      BEGIN;
      INSERT OR IGNORE INTO friend_links (user_id, kind, other_id, created_at) SELECT user_id, 'block', blocked_id, ${Number(now())} FROM user_blocks;
      DELETE FROM friend_links WHERE kind <> 'block' AND EXISTS (SELECT 1 FROM user_blocks b WHERE (b.user_id = friend_links.user_id AND b.blocked_id = friend_links.other_id) OR (b.user_id = friend_links.other_id AND b.blocked_id = friend_links.user_id));
      DROP TABLE user_blocks;
      COMMIT;
    `);
  }
  const has = db.prepare('SELECT 1 FROM friend_links WHERE user_id = ? AND kind = ? AND other_id = ?');
  const add = db.prepare('INSERT OR IGNORE INTO friend_links (user_id, kind, other_id, created_at) VALUES (?, ?, ?, ?)');
  const drop = db.prepare('DELETE FROM friend_links WHERE user_id = ? AND kind = ? AND other_id = ?');
  const outgoing = db.prepare(
    'SELECT u.id, u.username FROM friend_links l JOIN users u ON u.id = l.other_id WHERE l.user_id = ? AND l.kind = ? ORDER BY l.created_at DESC, u.id DESC',
  );
  const incoming = db.prepare(
    'SELECT u.id, u.username FROM friend_links l JOIN users u ON u.id = l.user_id WHERE l.other_id = ? AND l.kind = ? ORDER BY l.created_at DESC, u.id DESC',
  );
  const exists = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const linked = (a, kind, b) => Boolean(has.get(a, kind, b));
  const known = (a, b) => a !== b && Boolean(exists.get(b));

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const social = {
    friends: (id) => outgoing.all(id, 'friend'),
    requests: (id) => incoming.all(id, 'request'),
    sent: (id) => outgoing.all(id, 'request'),
    following: (id) => outgoing.all(id, 'follow'),
    followers: (id) => incoming.all(id, 'follow'),
    blocked: (id) => outgoing.all(id, 'block'),
    isFriend: (a, b) => linked(a, 'friend', b),
    isBlocked: (a, b) => linked(a, 'block', b),
    isFollowing: (a, b) => linked(a, 'follow', b),
    accept(a, b) {
      if (!linked(b, 'request', a)) return false;
      if (social.friends(a).length >= FRIEND_LIMIT || social.friends(b).length >= FRIEND_LIMIT) return false;
      transaction(() => {
        drop.run(b, 'request', a);
        drop.run(a, 'request', b);
        add.run(a, 'friend', b, now());
        add.run(b, 'friend', a, now());
      });
      changed('FriendshipCreated', a, b);
      return true;
    },
    request(a, b) {
      if (!known(a, b) || closed(b) || linked(a, 'friend', b) || linked(b, 'block', a) || linked(a, 'block', b)) return false;
      if (linked(b, 'request', a)) return social.accept(a, b);
      if (add.run(a, 'request', b, now()).changes) changed('FriendshipRequested', a, b);
      return true;
    },
    decline(a, b) {
      const declined = drop.run(b, 'request', a).changes > 0;
      if (declined) changed('FriendshipDeclined', a, b);
      return declined;
    },
    unfriend(a, b) {
      const [friends, asked] = transaction(() => [drop.run(a, 'friend', b).changes + drop.run(b, 'friend', a).changes, drop.run(a, 'request', b).changes]);
      if (friends) changed('FriendshipDestroyed', a, b);
      else if (asked) changed('FriendshipDeclined', a, b);
      return friends + asked > 0;
    },
    follow(a, b) {
      if (!known(a, b) || linked(b, 'block', a)) return false;
      add.run(a, 'follow', b, now());
      return true;
    },
    unfollow: (a, b) => drop.run(a, 'follow', b).changes > 0,
    block(a, b) {
      if (!known(a, b)) return false;
      if (linked(a, 'block', b)) return true;
      if (social.blocked(a).length >= BLOCK_LIMIT) return false;
      const friends = linked(a, 'friend', b);
      const asked = linked(a, 'request', b) ? [b, a] : linked(b, 'request', a) ? [a, b] : null;
      transaction(() => {
        for (const kind of ['friend', 'request', 'follow']) {
          drop.run(a, kind, b);
          drop.run(b, kind, a);
        }
        add.run(a, 'block', b, now());
      });
      if (friends) changed('FriendshipDestroyed', a, b);
      else if (asked) changed('FriendshipDeclined', ...asked);
      return true;
    },
    unblock: (a, b) => drop.run(a, 'block', b).changes > 0,
  };
  return social;
}

function param(url, name) {
  const lower = name.toLowerCase();
  for (const [k, v] of url.searchParams) if (k.toLowerCase() === lower) return v;
  return null;
}

const integer = (value, fallback) => {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : fallback;
};

export function createGameServices({ mayManage = (place, userId) => place.creatorId === userId, products, shop, db, site, config, now, readBody, json, session, csrfOk, onFriendship, closed }) {
  const stores = createDataStores(db);
  const social = createSocial(db, now, onFriendship, closed);
  const filter = createChatFilter(path.join(config.gameDir, 'chatfilter.txt'));
  const userById = db.prepare('SELECT id, username FROM users WHERE id = ?');
  const userByName = db.prepare('SELECT id, username FROM users WHERE username = ?');
  const robux = db.prepare('SELECT robux FROM users WHERE id = ?');
  const accessKey = config.rccAccessKey ? Buffer.from(config.rccAccessKey) : null;
  const places = path.join(config.gameDir, 'places');

  function fromServer(req) {
    const given = Buffer.from(String(req.headers.accesskey ?? ''));
    return Boolean(accessKey) && given.length === accessKey.length && timingSafeEqual(given, accessKey);
  }

  const text = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const denied = (res) => json(res, 403, { errors: [{ code: 0, message: 'Forbidden' }] });

  async function persistence(req, res, url, method) {
    if (!fromServer(req)) return denied(res);
    const key = {
      placeId: integer(param(url, 'placeId'), 0),
      type: param(url, 'type') === 'sorted' ? 'sorted' : 'standard',
      scope: param(url, 'scope') ?? 'global',
      store: param(url, 'key') ?? '',
      target: param(url, 'target') ?? '',
    };
    if (!placeInfo(places, key.placeId)) return json(res, 400, { error: 'Invalid place' });
    if (method === 'getsortedvalues') {
      const size = Math.min(100, Math.max(1, integer(param(url, 'pageSize'), 50)));
      const offset = Math.max(0, integer(param(url, 'exclusiveStartKey'), 0));
      const { rows, more } = stores.page({
        ...key,
        asc: String(param(url, 'ascending')).toLowerCase() === 'true',
        size,
        offset,
        min: integer(param(url, 'inclusiveMinValue'), Number.MIN_SAFE_INTEGER),
        max: integer(param(url, 'inclusiveMaxValue'), Number.MAX_SAFE_INTEGER),
      });
      return json(res, 200, {
        data: { Entries: rows.map((r) => ({ Target: r.target, Value: r.value })), ExclusiveStartKey: more ? String(offset + size) : null },
      });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
    const body = await readBody(req, MAX_FORM);
    if (method === 'getv2') {
      const data = [];
      for (let i = 0; i < MAX_KEYS && body[`qkeys[${i}].key`] !== undefined; i++) {
        const k = { ...key, scope: body[`qkeys[${i}].scope`] ?? '', store: body[`qkeys[${i}].key`], target: body[`qkeys[${i}].target`] ?? '' };
        const value = stores.get(k);
        if (value !== null) data.push({ Value: value, Scope: k.scope, Key: k.store, Target: k.target });
      }
      return json(res, 200, { data });
    }
    if (method === 'set') {
      if (typeof body.value !== 'string') return json(res, 400, { error: 'Missing value' });
      if (param(url, 'expectedValueLength') !== null) {
        const current = stores.get(key);
        if ((current ?? '') !== (body.expectedValue ?? '')) return json(res, 200, { data: current });
      }
      if (!stores.set(key, body.value)) return json(res, 400, { error: 'Invalid value' });
      return json(res, 200, { data: body.value });
    }
    if (method === 'increment') {
      const value = stores.increment(key, integer(param(url, 'value'), 1));
      return value === null ? json(res, 200, { error: 'Existing value is not an integer' }) : json(res, 200, { data: value });
    }
    if (method === 'remove') return json(res, 200, { data: stores.remove(key) });
    return json(res, 404, { error: 'Unknown method' });
  }

  async function blob(req, res, url, lp) {
    if (!fromServer(req)) return denied(res);
    const placeId = integer(param(url, 'placeid'), 0);
    const userId = integer(param(url, 'userid'), 0);
    if (!placeInfo(places, placeId) || !userById.get(userId)) return text(res, 404, '');
    if (lp === '/persistence/getbloburl.ashx') return text(res, 200, `http://data.${site.domain}/Persistence/GetBlob.ashx?placeid=${placeId}&userid=${userId}`);
    if (lp === '/persistence/getblob.ashx') {
      const data = stores.blob(placeId, userId) ?? Buffer.from('<Table></Table>');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      return res.end(data);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BLOB) return text(res, 413, '');
      chunks.push(chunk);
    }
    stores.setBlob(placeId, userId, Buffer.concat(chunks));
    return text(res, 200, '');
  }

  const services = createProductServices({
    products, shop, places, json, text, denied, param, integer, session, csrfOk, fromServer, readBody, userById,
  });

  const actions = {
    '/user/request-friendship': ['recipientUserId', social.request],
    '/user/accept-friend-request': ['requesterUserId', social.accept],
    '/user/decline-friend-request': ['requesterUserId', social.decline],
    '/user/unfriend': ['friendUserId', social.unfriend],
    '/user/follow': ['followedUserId', social.follow],
    '/user/unfollow': ['followedUserId', social.unfollow],
    '/userblock/block': ['userId', social.block],
    '/userblock/unblock': ['userId', social.unblock],
  };

  async function api(req, res, url, lp) {
    const post = req.method === 'POST';
    if (post && lp === '/users/filter-friends') {
      if (!fromServer(req)) return denied(res);
      const form = new URLSearchParams(await readBody(req, 64 * 1024, true));
      const userId = integer(form.get('userId'), 0);
      return json(res, 200, form.getAll('otherUserIds').map(Number).filter((id) => social.isFriend(userId, id)).map((id) => ({ Id: id })));
    }
    if (post && lp === '/user/multi-following-exists') {
      const body = await readBody(req);
      const userId = Number(body.userId);
      const others = (Array.isArray(body.otherUserIds) ? body.otherUserIds : []).slice(0, 200).map(Number).filter(Number.isSafeInteger);
      if (!Number.isSafeInteger(userId)) return json(res, 400, { success: false });
      return json(res, 200, {
        success: true,
        followings: others.map((id) => ({ UserId1: userId, UserId2: id, User1FollowsUser2: social.isFollowing(userId, id), User2FollowsUser1: social.isFollowing(id, userId) })),
      });
    }
    if (post && actions[lp]) {
      const user = session(req).user;
      if (!user) return json(res, 401, { success: false, message: 'Unauthorized' });
      if (req.headers.origin && !csrfOk(req, res)) return undefined;
      const [name, act] = actions[lp];
      const body = await readBody(req);
      const other = integer(param(url, name) ?? param(url, 'userId') ?? body[name] ?? body.userId ?? null, 0);
      const done = act(user.id, other);
      return json(res, 200, { success: done, message: done ? 'Success' : 'Failed' });
    }
    if (post) return false;
    if (lp === '/universes/validate-place-join') return text(res, 200, placeInfo(places, integer(param(url, 'destinationPlaceId'), 0)) ? 'true' : 'false');
    if (lp === '/gametransactions/getpendingtransactions') return json(res, 200, []);
    if (lp === '/user/following-exists') return json(res, 200, { success: true, isFollowing: social.isFollowing(integer(param(url, 'followerUserId'), 0), integer(param(url, 'userId'), 0)) });
    if (lp === '/user/get-friendship-count') {
      const id = integer(param(url, 'userId'), session(req).user?.id ?? 0);
      return json(res, 200, { success: true, message: 'Success', count: social.friends(id).length });
    }
    if (lp === '/userblock/getblockedusers') {
      const user = session(req).user;
      if (!user) return json(res, 401, { success: false });
      const list = social.blocked(user.id).map((u) => u.id);
      return json(res, 200, { success: true, userList: list, total: list.length });
    }
    if (lp === '/currency/balance') {
      const user = session(req).user;
      return user ? json(res, 200, { robux: robux.get(user.id)?.robux ?? 0, tickets: 0 }) : json(res, 401, { errors: [{ code: 0, message: 'Unauthorized' }] });
    }
    if (lp === '/users/get-by-username') {
      const user = userByName.get(String(param(url, 'username') ?? ''));
      return json(res, 200, user ? userModel(user) : { success: false, errorMessage: 'User not found' });
    }
    const manage = /^\/users\/(\d+)\/canmanage\/(\d+)$/.exec(lp);
    if (manage) {
      const place = placeInfo(places, Number(manage[2]));
      return json(res, 200, { Success: true, CanManage: Boolean(place) && mayManage(place, Number(manage[1])) });
    }
    const friends = /^\/users\/(\d+)\/friends$/.exec(lp);
    if (friends) {
      const start = (Math.max(1, integer(param(url, 'page'), 1)) - 1) * 50;
      return json(res, 200, social.friends(Number(friends[1])).slice(start, start + 50).map((u) => ({ Id: u.id, Username: u.username, AvatarUri: null, AvatarFinal: false, IsOnline: false })));
    }
    const user = /^\/users\/(\d+)$/.exec(lp);
    if (user) {
      const found = userById.get(Number(user[1]));
      return found ? json(res, 200, userModel(found)) : json(res, 404, { errors: [{ code: 404, message: 'NotFound' }] });
    }
    return false;
  }

  const userModel = (u) => ({ Id: u.id, Username: u.username, AvatarUri: null, AvatarFinal: false, IsOnline: false });

  async function handle(req, res, url, sub) {
    const lp = url.pathname.toLowerCase().replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
    const service = sub.replace(new RegExp(`(?:\\.api)?(?:\\.${site.domain.replaceAll('.', '\\.')})?$`), '');
    if (service === 'gamepersistence') {
      const method = /^\/(?:persistence\/)?([a-z0-9]+)$/.exec(lp);
      return method ? persistence(req, res, url, method[1]) : false;
    }
    if (service === 'badges') return services.badges(req, res, lp);
    if (service === 'inventory' && lp.includes('/items/')) return services.inventory(req, res, lp);
    if (lp.startsWith('/game/badge/') || lp.startsWith('/game/gamepass/')) return services.legacy(req, res, url, lp);
    if (service === 'data' && /^\/persistence\/(getbloburl|getblob|setblob)\.ashx$/.test(lp)) return blob(req, res, url, lp);
    if (service === 'textfilter' && req.method === 'POST' && lp === '/moderation/v2/filtertext') {
      if (!fromServer(req)) return denied(res);
      const body = await readBody(req);
      const filtered = filter(String(body.text ?? ''));
      return json(res, 200, { success: true, data: { AgeUnder13: filtered, Age13OrOver: filtered } });
    }
    if (sub !== 'api') return false;
    const answered = await services.api(req, res, url, lp);
    return answered === false ? api(req, res, url, lp) : answered;
  }

  return { handle, social, stores, fromServer, filter };
}
