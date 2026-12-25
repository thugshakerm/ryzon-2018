import fs from 'node:fs';
import path from 'node:path';
import { placeInfo } from './gameservices.js';

const ONLINE_MS = 2 * 60 * 1000;
const STUDIO_MS = 3 * 60 * 1000;
const JUST_MS = 15 * 1000;
const STUDIO = 'Ryzon Studio';
const PAGE_LIMIT = 100;

export function slug(name) {
  return String(name).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unnamed';
}

export function createGames({ groups = () => null, db, now, dir, hidden = () => false, connected = () => false, onPresence = () => {} }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS place_stats (
      place_id INTEGER PRIMARY KEY,
      visits   INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS place_votes (
      place_id INTEGER NOT NULL,
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      up       INTEGER NOT NULL,
      PRIMARY KEY (place_id, user_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS place_favorites (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      place_id   INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, place_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS place_favorites_place ON place_favorites (place_id);
    CREATE TABLE IF NOT EXISTS place_visits (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      place_id   INTEGER NOT NULL,
      visited_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, place_id)
    ) WITHOUT ROWID;
  `);
  const q = {
    visits: db.prepare('SELECT visits FROM place_stats WHERE place_id = ?'),
    addVisit: db.prepare('INSERT INTO place_stats (place_id, visits) VALUES (?, 1) ON CONFLICT (place_id) DO UPDATE SET visits = visits + 1'),
    visited: db.prepare('INSERT INTO place_visits (user_id, place_id, visited_at) VALUES (?, ?, ?) ON CONFLICT (user_id, place_id) DO UPDATE SET visited_at = excluded.visited_at'),
    hasVisited: db.prepare('SELECT 1 FROM place_visits WHERE user_id = ? AND place_id = ?'),
    recent: db.prepare('SELECT place_id AS id FROM place_visits WHERE user_id = ? ORDER BY visited_at DESC LIMIT ?'),
    votes: db.prepare('SELECT COALESCE(SUM(up), 0) AS up, COUNT(*) - COALESCE(SUM(up), 0) AS down FROM place_votes WHERE place_id = ?'),
    vote: db.prepare('SELECT up FROM place_votes WHERE place_id = ? AND user_id = ?'),
    setVote: db.prepare('INSERT INTO place_votes (place_id, user_id, up) VALUES (?, ?, ?) ON CONFLICT (place_id, user_id) DO UPDATE SET up = excluded.up'),
    dropVote: db.prepare('DELETE FROM place_votes WHERE place_id = ? AND user_id = ?'),
    favorites: db.prepare('SELECT COUNT(*) AS n FROM place_favorites WHERE place_id = ?'),
    favorite: db.prepare('SELECT 1 FROM place_favorites WHERE user_id = ? AND place_id = ?'),
    addFavorite: db.prepare('INSERT OR IGNORE INTO place_favorites (user_id, place_id, created_at) VALUES (?, ?, ?)'),
    dropFavorite: db.prepare('DELETE FROM place_favorites WHERE user_id = ? AND place_id = ?'),
    favoritesOf: db.prepare('SELECT place_id AS id FROM place_favorites WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'),
    userExists: db.prepare('SELECT 1 FROM users WHERE id = ?'),
  };
  const playing = new Map();
  const seen = new Map();

  const mayManage = (g, userId) => (g.groupId ? Boolean(groups()?.can(g.groupId, userId, 'CanManageGroupGames')) : g.creatorId === userId);

  function placeFile(id) {
    for (const ext of ['rbxlx', 'rbxl']) {
      const file = path.join(dir, `${id}.${ext}`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  function game(id) {
    const info = placeInfo(dir, id);
    if (!info) return null;
    const stat = fs.statSync(placeFile(id));
    const votes = q.votes.get(id);
    let players = 0;
    for (const p of playing.values()) if (p.placeId === id) players++;
    return {
      ...info,
      slug: slug(info.name),
      creatorPath: info.groupId ? `groups/${info.groupId}/${slug(info.creatorName)}` : `users/${info.creatorId}/profile`,
      created: stat.birthtimeMs || stat.mtimeMs,
      updated: stat.mtimeMs,
      visits: q.visits.get(id)?.visits ?? 0,
      up: votes.up,
      down: votes.down,
      favorites: q.favorites.get(id).n,
      players,
    };
  }

  function all() {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {}
    const ids = new Set(names.map((n) => /^(\d+)\.rbxlx?$/.exec(n)?.[1]).filter(Boolean).map(Number));
    return [...ids].map(game).filter(Boolean);
  }

  const listed = (g) => Boolean(g) && !hidden(g.id);
  const rating = (g) => (g.up + g.down === 0 ? 0 : (g.up + 1) / (g.up + g.down + 2));
  const SORTS = {
    1: (a, b) => b.players - a.players || b.visits - a.visits || a.id - b.id,
    3: (a, b) => b.updated - a.updated || a.id - b.id,
    8: (a, b) => b.visits - a.visits || a.id - b.id,
    11: (a, b) => rating(b) - rating(a) || b.up - a.up || a.id - b.id,
    16: (a, b) => b.favorites - a.favorites || b.visits - a.visits || a.id - b.id,
  };

  const shown = new Map();
  const left = new Set();
  const building = new Map();
  const changed = new Map();

  function presence(userId) {
    const p = playing.get(userId);
    const none = { placeId: null, jobId: null, name: '' };
    if (p) {
      const name = placeInfo(dir, p.placeId)?.name ?? '';
      return { online: true, type: 2, location: name, placeId: p.placeId, jobId: p.jobId, name };
    }
    if (now() - (building.get(userId) ?? -Infinity) < STUDIO_MS) return { online: true, type: 3, location: STUDIO, ...none };
    const online = !left.has(userId) && (connected(userId) || now() - (seen.get(userId) ?? -Infinity) < ONLINE_MS);
    return { online, type: online ? 1 : 0, location: online ? 'Website' : 'Offline', ...none };
  }

  function check(userId) {
    const p = presence(userId);
    const state = p.jobId ?? ['offline', 'online', 'game', 'studio'][p.type];
    if (state === (shown.get(userId) ?? 'offline')) return;
    if (state === 'offline') shown.delete(userId);
    else shown.set(userId, state);
    changed.set(userId, now());
    onPresence(userId, p.online);
  }

  return {
    game,
    all,
    list({ sort = 1, keyword = '', start = 0, count = 40, userId = 0 }) {
      const size = Math.min(Math.max(count, 1), PAGE_LIMIT);
      let games;
      if (sort === 5) games = q.favoritesOf.all(userId, 1000).map((r) => game(r.id)).filter(listed);
      else if (sort === 6) games = q.recent.all(userId, 1000).map((r) => game(r.id)).filter(listed);
      else games = all().filter(listed).sort(SORTS[sort] ?? SORTS[1]);
      const word = keyword.trim().toLowerCase();
      if (word) games = games.filter((g) => g.name.toLowerCase().includes(word));
      return { games: games.slice(start, start + size), next: start + size, total: games.length };
    },
    recent: (userId, limit = 6) => q.recent.all(userId, limit * 2).map((r) => game(r.id)).filter(listed).slice(0, limit),
    favoritesOf: (userId, limit = 6) => q.favoritesOf.all(userId, limit * 2).map((r) => game(r.id)).filter(listed).slice(0, limit),
    createdBy: (userId) => all().filter((g) => !g.groupId && g.creatorId === userId),
    ofGroup: (groupId) => all().filter((g) => g.groupId === groupId).filter(listed),
    mayManage,
    isFavorite: (userId, id) => Boolean(q.favorite.get(userId, id)),
    toggleFavorite(userId, id) {
      if (q.dropFavorite.run(userId, id).changes === 0) q.addFavorite.run(userId, id, now());
    },
    userVote(userId, id) {
      const row = q.vote.get(id, userId);
      return row ? Boolean(row.up) : null;
    },
    hasPlayed: (userId, id) => Boolean(q.hasVisited.get(userId, id)),
    vote(userId, id, value) {
      if (value === null) q.dropVote.run(id, userId);
      else q.setVote.run(id, userId, value ? 1 : 0);
    },
    touch(userId) {
      left.delete(userId);
      seen.set(userId, now());
      check(userId);
    },
    disconnected(userId) {
      if (!left.has(userId)) seen.set(userId, now());
      check(userId);
    },
    signedOut(userId) {
      left.add(userId);
      seen.delete(userId);
      check(userId);
    },
    studio(userId, open) {
      if (open) building.set(userId, now());
      else building.delete(userId);
      check(userId);
    },
    justChanged: (userId) => now() - (changed.get(userId) ?? -Infinity) < JUST_MS,
    sweep() {
      for (const [userId, at] of changed) if (now() - at >= JUST_MS) changed.delete(userId);
      for (const userId of [...shown.keys()]) check(userId);
    },
    enter(userId, placeId, jobId) {
      if (!q.userExists.get(userId) || !placeInfo(dir, placeId)) return false;
      const before = playing.get(userId);
      playing.set(userId, { placeId, jobId, since: now() });
      if (before?.jobId !== jobId || before?.placeId !== placeId) {
        q.addVisit.run(placeId);
        q.visited.run(userId, placeId, now());
      }
      check(userId);
      return true;
    },
    leave(userId, placeId = null) {
      if (placeId === null || playing.get(userId)?.placeId === placeId) playing.delete(userId);
      check(userId);
    },
    closeJob(jobId) {
      for (const [userId, p] of [...playing]) {
        if (p.jobId !== jobId) continue;
        playing.delete(userId);
        check(userId);
      }
    },
    playersIn: (jobId) => [...playing].filter(([, p]) => p.jobId === jobId).map(([userId]) => userId),
    presence,
  };
}
