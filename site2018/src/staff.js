export const ROLES = ['', 'Moderator', 'Administrator', 'Owner'];
export const ACTIONS = {
  remind: { label: 'Remind', heading: 'Reminder', days: 0 },
  warn: { label: 'Warn', heading: 'Warning', days: 0 },
  day1: { label: 'Ban 1 Day', heading: 'Banned for 1 Day', days: 1 },
  day3: { label: 'Ban 3 Days', heading: 'Banned for 3 Days', days: 3 },
  day7: { label: 'Ban 7 Days', heading: 'Banned for 7 Days', days: 7 },
  day14: { label: 'Ban 14 Days', heading: 'Banned for 14 Days', days: 14 },
  delete: { label: 'Delete', heading: 'Account Deleted', days: null },
};
export const actionOf = (kind) => ACTIONS[kind] ?? { label: String(kind), heading: String(kind), days: null };
const DAY = 24 * 60 * 60 * 1000;

export function createStaff({ db, now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff (
      user_id  INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      rank     INTEGER NOT NULL,
      added_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS moderations (
      id         INTEGER PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT    NOT NULL,
      reason     TEXT    NOT NULL,
      note       TEXT    NOT NULL,
      message    TEXT    NOT NULL,
      by_id      INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      until      INTEGER,
      closed_at  INTEGER
    );
    CREATE INDEX IF NOT EXISTS moderations_open ON moderations (user_id) WHERE closed_at IS NULL;
    CREATE TABLE IF NOT EXISTS staff_log (
      id         INTEGER PRIMARY KEY,
      staff_id   INTEGER NOT NULL,
      action     TEXT    NOT NULL,
      target     TEXT    NOT NULL,
      detail     TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS place_takedowns (
      place_id   INTEGER PRIMARY KEY,
      reason     TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  if (!db.prepare('PRAGMA table_info(moderations)').all().some((c) => c.name === 'item')) db.exec("ALTER TABLE moderations ADD COLUMN item TEXT NOT NULL DEFAULT ''");
  const q = {
    rank: db.prepare('SELECT rank FROM staff WHERE user_id = ?'),
    setRank: db.prepare('INSERT INTO staff (user_id, rank, added_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET rank = excluded.rank'),
    dropRank: db.prepare('DELETE FROM staff WHERE user_id = ?'),
    owners: db.prepare('SELECT COUNT(*) AS n FROM staff WHERE rank = 3'),
    staff: db.prepare('SELECT s.user_id AS id, s.rank, s.added_at AS addedAt, u.username FROM staff s JOIN users u ON u.id = s.user_id ORDER BY s.rank DESC, u.username'),
    active: db.prepare("SELECT * FROM moderations WHERE user_id = ? AND closed_at IS NULL ORDER BY until IS NULL AND kind = 'delete' DESC, until DESC, id DESC LIMIT 1"),
    terminated: db.prepare("SELECT DISTINCT user_id AS id FROM moderations WHERE closed_at IS NULL AND kind = 'delete'"),
    history: db.prepare('SELECT m.*, u.username AS moderator FROM moderations m LEFT JOIN users u ON u.id = m.by_id WHERE m.user_id = ? ORDER BY m.id DESC LIMIT 50'),
    open: db.prepare('INSERT INTO moderations (user_id, kind, reason, note, message, by_id, created_at, until, item) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    close: db.prepare('UPDATE moderations SET closed_at = ? WHERE user_id = ? AND closed_at IS NULL'),
    log: db.prepare('INSERT INTO staff_log (staff_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)'),
    entries: db.prepare('SELECT l.*, u.username FROM staff_log l LEFT JOIN users u ON u.id = l.staff_id ORDER BY l.id DESC LIMIT ? OFFSET ?'),
    down: db.prepare('SELECT reason FROM place_takedowns WHERE place_id = ?'),
    takeDown: db.prepare('INSERT OR REPLACE INTO place_takedowns (place_id, reason, created_at) VALUES (?, ?, ?)'),
    restore: db.prepare('DELETE FROM place_takedowns WHERE place_id = ?'),
  };
  const rank = (userId) => q.rank.get(userId)?.rank ?? 0;

  return {
    rank,
    list: () => q.staff.all(),
    setRank(userId, level) {
      if (rank(userId) === 3 && level !== 3 && q.owners.get().n < 2) return 'The site needs at least one owner.';
      if (level) q.setRank.run(userId, level, now());
      else q.dropRank.run(userId);
      return null;
    },
    moderation: (userId) => q.active.get(userId) ?? null,
    terminated: (userId) => q.active.get(userId)?.kind === 'delete',
    terminatedIds: () => q.terminated.all().map((r) => r.id),
    history: (userId) => q.history.all(userId),
    moderate(userId, kind, { reason, note = '', message = '', item = '' }, byId) {
      const { days } = ACTIONS[kind];
      q.close.run(now(), userId);
      q.open.run(userId, kind, reason, note, message, byId, now(), days === null ? null : now() + days * DAY, item);
    },
    lift: (userId) => q.close.run(now(), userId).changes > 0,
    reactivate(userId) {
      const m = q.active.get(userId);
      if (!m || m.until === null || m.until > now()) return false;
      return q.close.run(now(), userId).changes > 0;
    },
    log: (byId, action, target, detail = '') => q.log.run(byId, action, String(target), String(detail), now()),
    entries: (limit = 50, offset = 0) => q.entries.all(limit, offset),
    takedown: (placeId) => q.down.get(placeId) ?? null,
    takeDown: (placeId, reason) => q.takeDown.run(placeId, reason, now()),
    restore: (placeId) => q.restore.run(placeId).changes > 0,
  };
}
