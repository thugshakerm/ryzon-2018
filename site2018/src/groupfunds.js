export const MAX_PAYEES = 20;
export const PAYOUT = 'grouppayout';
const DAY = 24 * 60 * 60 * 1000;
const PERIODS = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };
const SPEND = 'CanSpendGroupFunds';
const DENIED = 'You do not have permission to spend this group\'s funds.';
const INVALID = 'Invalid input.';

export function createGroupFunds({ db, now, groups, economy, pendingMinutes = 3 }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_ledger (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      amount INTEGER NOT NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      by_id INTEGER,
      item_kind TEXT,
      item_id INTEGER,
      item_name TEXT,
      created_at INTEGER NOT NULL,
      release_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS group_ledger_group ON group_ledger (group_id, kind, id);
    CREATE INDEX IF NOT EXISTS group_ledger_pending ON group_ledger (release_at) WHERE release_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS group_payouts (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      percentage INTEGER NOT NULL,
      PRIMARY KEY (group_id, user_id)
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS group_payouts_left AFTER DELETE ON group_members BEGIN
      DELETE FROM group_payouts WHERE group_id = OLD.group_id AND user_id = OLD.user_id;
    END;
  `);
  const q = {
    funds: db.prepare('SELECT funds FROM groups WHERE id = ?'),
    earn: db.prepare('UPDATE groups SET funds = funds + ? WHERE id = ?'),
    spend: db.prepare('UPDATE groups SET funds = funds - ? WHERE id = ? AND funds >= ?'),
    log: db.prepare('INSERT INTO group_ledger (group_id, kind, amount, user_id, by_id, item_kind, item_id, item_name, created_at, release_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    due: db.prepare('SELECT id, group_id AS groupId, amount FROM group_ledger WHERE release_at <= ? ORDER BY id'),
    released: db.prepare('UPDATE group_ledger SET release_at = NULL WHERE id = ? AND release_at IS NOT NULL'),
    payees: db.prepare('SELECT p.user_id AS id, u.username, p.percentage FROM group_payouts p JOIN users u ON u.id = p.user_id JOIN group_members m ON m.group_id = p.group_id AND m.user_id = p.user_id WHERE p.group_id = ? ORDER BY p.percentage DESC, u.username'),
    clear: db.prepare('DELETE FROM group_payouts WHERE group_id = ?'),
    share: db.prepare('INSERT INTO group_payouts (group_id, user_id, percentage) VALUES (?, ?, ?)'),
    total: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM group_ledger WHERE group_id = ? AND kind = ? AND created_at > ? AND release_at IS NULL'),
    pending: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM group_ledger WHERE group_id = ? AND release_at IS NOT NULL'),
    sales: db.prepare("SELECT l.id, l.amount, l.user_id AS userId, u.username, l.item_kind AS itemKind, l.item_id AS itemId, l.item_name AS itemName, l.created_at AS at, l.release_at AS pending FROM group_ledger l LEFT JOIN users u ON u.id = l.user_id WHERE l.group_id = ? AND l.kind = 'sale' ORDER BY l.id DESC LIMIT ? OFFSET ?"),
  };
  const balance = (id) => q.funds.get(id)?.funds ?? 0;
  const log = (id, kind, amount, { userId = null, byId = null, item = null, release = null } = {}) => q.log.run(id, kind, amount, userId, byId, item?.kind ?? null, item?.id ?? null, item?.name ?? null, now(), release);

  function hand(id, userId, amount, byId) {
    economy.pay(userId, PAYOUT, amount, { groupId: id });
    log(id, 'payout', -amount, { userId, byId });
  }

  function read(entries) {
    let given;
    try {
      given = Object.entries(JSON.parse(String(entries ?? '')) ?? {});
    } catch {
      return null;
    }
    const list = given.map(([user, value]) => [Number(user), String(value).trim() === '' ? 0 : Number(value)]);
    if (new Set(list.map(([user]) => user)).size !== list.length) return null;
    return list.every(([user, value]) => Number.isSafeInteger(user) && user > 0 && Number.isSafeInteger(value) && value >= 0) ? list : null;
  }

  function check(id, actor, entries) {
    if (!groups.can(id, actor, SPEND)) return { error: DENIED };
    const list = read(entries);
    if (!list) return { error: INVALID };
    if (list.length > MAX_PAYEES) return { error: 'You have reached the maximum members for a payout.' };
    if (list.some(([user]) => !groups.roleOf(id, user))) return { error: 'Payouts can only go to members of this group.' };
    return { list };
  }

  return {
    balance,
    payees: (id) => q.payees.all(id),
    sales: (id, start, count) => q.sales.all(id, count, start),
    due: () => q.due.all(now()).length > 0,
    sale(id, buyerId, item, amount) {
      log(id, 'sale', amount, { userId: buyerId, item, release: now() + pendingMinutes * 60000 });
    },
    release() {
      for (const sale of q.due.all(now())) {
        if (!q.released.run(sale.id).changes) continue;
        let left = sale.amount;
        for (const payee of q.payees.all(sale.groupId)) {
          const share = Math.min(left, Math.floor((sale.amount * payee.percentage) / 100));
          if (share < 1) continue;
          left -= share;
          hand(sale.groupId, payee.id, share, null);
        }
        if (left) q.earn.run(left, sale.groupId);
      }
    },
    summary(id, period) {
      if (!Object.hasOwn(PERIODS, period)) return null;
      const since = now() - PERIODS[period];
      return { itemSaleRobux: q.total.get(id, 'sale', since).n, pendingRobux: q.pending.get(id).n, groupPayoutRobux: q.total.get(id, 'payout', since).n };
    },
    payOnce(id, actor, entries, byPercentage) {
      const { error, list } = check(id, actor, entries);
      if (error) return error;
      if (!list.length) return 'Please provide at least one member for a payout.';
      if (list.some(([, value]) => value < 1)) return 'You must enter a positive amount before paying out.';
      if (byPercentage && list.reduce((n, [, value]) => n + value, 0) > 100) return 'Total percentage cannot be over 100.';
      return economy.atomic(() => {
        const funds = balance(id);
        const amounts = list.map(([user, value]) => [user, byPercentage ? Math.floor((funds * value) / 100) : value]);
        if (amounts.some(([, amount]) => amount < 1)) economy.refuse('You must enter a positive amount before paying out.');
        const total = amounts.reduce((n, [, amount]) => n + amount, 0);
        if (!Number.isSafeInteger(total) || !q.spend.run(total, id, total).changes) economy.refuse('You do not have that much in your group fund.');
        for (const [user, amount] of amounts) hand(id, user, amount, actor);
        return {};
      }).error ?? null;
    },
    setRecurring(id, actor, entries) {
      const { error, list } = check(id, actor, entries);
      if (error) return error;
      const shares = list.filter(([, value]) => value > 0);
      if (shares.reduce((n, [, value]) => n + value, 0) > 100) return 'Total percentage cannot be over 100.';
      economy.atomic(() => {
        q.clear.run(id);
        for (const [user, value] of shares) q.share.run(id, user, value);
        return {};
      });
      return null;
    },
  };
}
