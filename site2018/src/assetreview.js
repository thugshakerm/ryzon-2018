import fs from 'node:fs';
import path from 'node:path';

export const STATES = { InReview: 'icon-in-review', Completed: '', Blocked: 'icon-blocked' };

export function createAssetReview({ db, now, vendorDir, placeholder }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      state TEXT NOT NULL DEFAULT 'InReview',
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      reviewed_by INTEGER,
      reviewed_at INTEGER,
      UNIQUE (kind, target_id)
    );
    CREATE INDEX IF NOT EXISTS asset_reviews_state ON asset_reviews (state, id);
  `);
  const ROW = 'SELECT r.*, u.username, m.username AS moderator FROM asset_reviews r JOIN users u ON u.id = r.user_id LEFT JOIN users m ON m.id = r.reviewed_by';
  const q = {
    drop: db.prepare('DELETE FROM asset_reviews WHERE kind = ? AND target_id = ?'),
    add: db.prepare('INSERT INTO asset_reviews (kind, target_id, user_id, created_at) VALUES (?, ?, ?, ?)'),
    of: db.prepare('SELECT * FROM asset_reviews WHERE kind = ? AND target_id = ?'),
    find: db.prepare(`${ROW} WHERE r.id = ?`),
    waiting: db.prepare(`${ROW} WHERE r.state = ? ORDER BY r.id LIMIT ? OFFSET ?`),
    done: db.prepare(`${ROW} WHERE r.state = ? ORDER BY r.reviewed_at DESC, r.id DESC LIMIT ? OFFSET ?`),
    byUser: db.prepare(`${ROW} WHERE r.user_id = ? ORDER BY r.id DESC LIMIT 50`),
    count: db.prepare('SELECT COUNT(*) AS n FROM asset_reviews WHERE state = ?'),
    decide: db.prepare('UPDATE asset_reviews SET state = ?, reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'),
  };
  const images = {};
  for (const [state, name] of Object.entries(STATES)) {
    if (!name) continue;
    try {
      images[state] = fs.readFileSync(path.join(vendorDir, 'cdn', 'static.rbxcdn.com', 'images', 'Thumbnails', `${name}.svg`), 'utf8');
    } catch {
      images[state] = null;
    }
  }

  const watchers = [];

  const review = {
    watch: (fn) => watchers.push(fn),
    of: (kind, id) => q.of.get(kind, id) ?? null,
    state: (kind, id) => q.of.get(kind, id)?.state ?? 'Completed',
    find: (id) => (Number.isSafeInteger(id) ? q.find.get(id) ?? null : null),
    submit(kind, id, userId) {
      q.drop.run(kind, id);
      q.add.run(kind, id, userId, now());
    },
    drop: (kind, id) => q.drop.run(kind, id),
    decide(id, state, byId, reason = '') {
      if (!Object.hasOwn(STATES, state) || state === 'InReview') return false;
      if (!q.decide.run(state, reason, byId, now(), id).changes) return false;
      const row = q.find.get(id);
      for (const fn of watchers) fn(row.kind, row.target_id);
      return true;
    },
    list: (state, limit, offset) => (state === 'InReview' ? q.waiting : q.done).all(state, limit, offset),
    byUser: (userId) => q.byUser.all(userId),
    count: (state) => q.count.get(state).n,
    held(req, res, kind, id, width = 150, height = width) {
      const state = review.state(kind, id);
      if (state === 'Completed') return false;
      const drawn = images[state] && !/roblox/i.test(req.headers['user-agent'] ?? '');
      const body = drawn ? Buffer.from(images[state].replace(/<svg([^>]*)>/, (tag, rest) => `<svg${rest.replace(/ (?:width|height|x|y)="[^"]*"/g, '')} width="${width}" height="${height}">`)) : placeholder;
      res.writeHead(200, { 'Content-Type': drawn ? 'image/svg+xml' : 'image/png', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      res.end(body);
      return true;
    },
    note(kind, id) {
      const row = review.of(kind, id);
      if (!row || row.state === 'Completed') return '';
      return row.state === 'InReview' ? 'This picture is in review. Other players will see it once it is approved.' : `This picture was not approved: ${row.reason}. Upload a different one to replace it.`;
    },
  };
  return review;
}
