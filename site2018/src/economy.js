import { numbered } from './db.js';

export const MEMBERSHIPS = [
  { name: 'None', label: '', stipend: 0 },
  { name: 'BuildersClub', label: 'Builders Club', stipend: 15 },
  { name: 'TurboBuildersClub', label: 'Turbo Builders Club', stipend: 35 },
  { name: 'OutrageousBuildersClub', label: 'Outrageous Builders Club', stipend: 60 },
];
export const FEE = 0.3;
export const MAX_ITEMS = 4;
export const MAX_PRICE = 999999999;
const JOIN_BONUS = 100;
export const MEMBER_BONUS = 0.1;
const DAY = 24 * 60 * 60 * 1000;
const MAX_ROBUX = 1e12;
const TRADE_LIFE = 4 * DAY;
const MAX_OPEN = 100;
const QUALITY = [0, 0.5, 0.75, 0.95];
const PERIODS = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };

export const saleFee = (price) => Math.max(1, Math.round(price * FEE));
export const fee = (robux) => (robux > 0 ? Math.ceil(robux * FEE) : 0);
export const nextAverage = (average, price) => (average === null ? price : Math.max(1, average + Math.trunc((price - average) / 10)));

export function createEconomy({ db, now, limiteds = [], membership = 1, startingRobux = 0, pendingMinutes = 3, stockScale = 0.01, trading = {} }) {
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!columns.has('membership')) db.exec('ALTER TABLE users ADD COLUMN membership INTEGER');
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS users_robux_cap AFTER UPDATE OF robux ON users WHEN NEW.robux > ${MAX_ROBUX} BEGIN
      UPDATE users SET robux = ${MAX_ROBUX} WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS users_robux_start AFTER INSERT ON users WHEN NEW.robux > ${MAX_ROBUX} BEGIN
      UPDATE users SET robux = ${MAX_ROBUX} WHERE id = NEW.id;
    END;
    UPDATE users SET robux = ${MAX_ROBUX} WHERE robux > ${MAX_ROBUX};
  `);
  if (!columns.has('stipend_day')) db.exec('ALTER TABLE users ADD COLUMN stipend_day INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS limiteds (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      type INTEGER NOT NULL,
      is_unique INTEGER NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL,
      original INTEGER,
      stock INTEGER NOT NULL,
      sold INTEGER NOT NULL DEFAULT 0,
      average INTEGER,
      on_sale INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS user_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES limiteds(id),
      serial INTEGER,
      created_at INTEGER NOT NULL,
      price INTEGER,
      listed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS user_assets_owner ON user_assets (user_id, item_id);
    CREATE INDEX IF NOT EXISTS user_assets_sale ON user_assets (item_id, price) WHERE price IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS user_assets_serial ON user_assets (item_id, serial) WHERE serial IS NOT NULL;
    CREATE TABLE IF NOT EXISTS resales (
      id INTEGER PRIMARY KEY,
      item_id INTEGER NOT NULL,
      asset_id INTEGER NOT NULL,
      seller_id INTEGER NOT NULL,
      buyer_id INTEGER NOT NULL,
      price INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS resales_item ON resales (item_id, created_at);
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      amount INTEGER NOT NULL,
      other_id INTEGER,
      item_kind TEXT,
      item_id INTEGER,
      item_name TEXT,
      created_at INTEGER NOT NULL,
      release_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS ledger_user ON ledger (user_id, kind, id);
    CREATE INDEX IF NOT EXISTS ledger_pending ON ledger (release_at) WHERE release_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_robux INTEGER NOT NULL DEFAULT 0,
      recipient_robux INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Open',
      parent_id INTEGER,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      closed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS trades_sender ON trades (sender_id, status, id);
    CREATE INDEX IF NOT EXISTS trades_recipient ON trades (recipient_id, status, id);
    CREATE TABLE IF NOT EXISTS trade_items (
      trade_id INTEGER NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      asset_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      serial INTEGER,
      average INTEGER,
      PRIMARY KEY (trade_id, asset_id)
    ) WITHOUT ROWID;
  `);
  if (!db.prepare('PRAGMA table_info(ledger)').all().some((c) => c.name === 'group_id')) db.exec('ALTER TABLE ledger ADD COLUMN group_id INTEGER');
  const ASSET = 'SELECT a.id, a.user_id AS userId, a.item_id AS itemId, a.serial, a.price, a.created_at AS created, u.username AS owner FROM user_assets a JOIN users u ON u.id = a.user_id';
  const TRADE = 'SELECT t.id, t.sender_id AS senderId, t.recipient_id AS recipientId, t.sender_robux AS senderRobux, t.recipient_robux AS recipientRobux, t.status, t.created_at AS created, t.expires_at AS expires, s.username AS sender, r.username AS recipient FROM trades t JOIN users s ON s.id = t.sender_id JOIN users r ON r.id = t.recipient_id';
  const q = {
    seed: db.prepare('INSERT OR IGNORE INTO limiteds (id, name, type, is_unique, description, price, original, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    limiteds: db.prepare('SELECT id, name, type, is_unique AS "unique", description, price, original, stock, sold, average, on_sale AS onSale, (SELECT MIN(price) FROM user_assets WHERE item_id = limiteds.id AND price IS NOT NULL) AS best FROM limiteds ORDER BY id DESC'),
    limited: db.prepare('SELECT id, name, type, is_unique AS "unique", description, price, original, stock, sold, average, on_sale AS onSale, (SELECT MIN(price) FROM user_assets WHERE item_id = limiteds.id AND price IS NOT NULL) AS best FROM limiteds WHERE id = ?'),
    soldOne: db.prepare('UPDATE limiteds SET sold = sold + 1 WHERE id = ? AND sold < stock AND on_sale = 1'),
    describe: db.prepare('UPDATE limiteds SET name = ?, description = ? WHERE id = ?'),
    copies: db.prepare('SELECT 1 FROM user_assets WHERE item_id = ? LIMIT 1'),
    withdraw: db.prepare('DELETE FROM limiteds WHERE id = ?'),
    awardOne: db.prepare('UPDATE limiteds SET sold = sold + 1 WHERE id = ? AND sold < stock'),
    average: db.prepare('UPDATE limiteds SET average = ? WHERE id = ?'),
    saveLimited: db.prepare('UPDATE limiteds SET price = ?, stock = ?, on_sale = ? WHERE id = ?'),
    robux: db.prepare('SELECT robux FROM users WHERE id = ?'),
    user: db.prepare('SELECT id, username, robux, membership, stipend_day AS stipendDay FROM users WHERE id = ?'),
    take: db.prepare('UPDATE users SET robux = robux - ? WHERE id = ? AND robux >= ?'),
    give: db.prepare('UPDATE users SET robux = robux + ? WHERE id = ?'),
    bonus: db.prepare("SELECT 1 FROM ledger WHERE user_id = ? AND kind = 'bonus' LIMIT 1"),
    member: db.prepare('UPDATE users SET membership = ? WHERE id = ?'),
    stipend: db.prepare('UPDATE users SET stipend_day = ? WHERE id = ? AND stipend_day < ?'),
    log: db.prepare('INSERT INTO ledger (user_id, kind, amount, other_id, item_kind, item_id, item_name, created_at, release_at, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    passSales: db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE item_kind = 'pass' AND item_id = ? AND kind = 'purchase'"),
    due: db.prepare('SELECT id, user_id AS userId, amount FROM ledger WHERE release_at <= ?'),
    released: db.prepare('UPDATE ledger SET release_at = NULL WHERE id = ? AND release_at IS NOT NULL'),
    history: db.prepare('SELECT l.id, l.kind, l.amount, l.other_id AS otherId, u.username AS other, l.item_kind AS itemKind, l.item_id AS itemId, l.item_name AS itemName, l.created_at AS at, l.release_at AS pending, l.group_id AS groupId FROM ledger l LEFT JOIN users u ON u.id = l.other_id WHERE l.user_id = ? AND l.kind = ? ORDER BY l.id DESC LIMIT ? OFFSET ?'),
    historyCount: db.prepare('SELECT COUNT(*) AS n FROM ledger WHERE user_id = ? AND kind = ?'),
    totals: db.prepare('SELECT kind, SUM(MAX(amount, 0)) AS total FROM ledger WHERE user_id = ? AND created_at > ? AND release_at IS NULL GROUP BY kind'),
    pending: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM ledger WHERE user_id = ? AND release_at IS NOT NULL'),
    mint: db.prepare('INSERT INTO user_assets (user_id, item_id, serial, created_at) VALUES (?, ?, ?, ?)'),
    asset: db.prepare(`${ASSET} WHERE a.id = ?`),
    owned: db.prepare(`${ASSET} WHERE a.user_id = ? AND a.item_id = ? ORDER BY a.serial, a.id`),
    ownedAll: db.prepare(`${ASSET} WHERE a.user_id = ? ORDER BY a.created_at DESC, a.id DESC`),
    resellers: db.prepare(`${ASSET} WHERE a.item_id = ? AND a.price IS NOT NULL ORDER BY a.price, a.listed_at, a.id LIMIT ? OFFSET ?`),
    list: db.prepare('UPDATE user_assets SET price = ?, listed_at = ? WHERE id = ? AND user_id = ?'),
    move: db.prepare('UPDATE user_assets SET user_id = ?, price = NULL, listed_at = NULL, created_at = ? WHERE id = ? AND user_id = ?'),
    drop: db.prepare('DELETE FROM user_assets WHERE id = ? AND user_id = ?'),
    resale: db.prepare('INSERT INTO resales (item_id, asset_id, seller_id, buyer_id, price, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    chart: db.prepare('SELECT created_at / 86400000 AS day, ROUND(AVG(price)) AS price, COUNT(*) AS volume FROM resales WHERE item_id = ? AND created_at > ? GROUP BY day ORDER BY day'),
    addTrade: db.prepare('INSERT INTO trades (sender_id, recipient_id, sender_robux, recipient_robux, parent_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    addItem: db.prepare('INSERT INTO trade_items (trade_id, user_id, asset_id, item_id, serial, average) VALUES (?, ?, ?, ?, ?, ?)'),
    trade: db.prepare(`${TRADE} WHERE t.id = ? AND (t.sender_id = ? OR t.recipient_id = ?)`),
    tradeItems: db.prepare('SELECT user_id AS userId, asset_id AS assetId, item_id AS itemId, serial, average FROM trade_items WHERE trade_id = ? ORDER BY asset_id'),
    close: db.prepare("UPDATE trades SET status = ?, closed_at = ? WHERE id = ? AND status = 'Open'"),
    expire: db.prepare("UPDATE trades SET status = 'Expired', closed_at = expires_at WHERE status = 'Open' AND expires_at <= ?"),
    inboundCount: db.prepare("SELECT COUNT(*) AS n FROM trades WHERE recipient_id = ? AND status = 'Open'"),
    openTo: db.prepare("SELECT COUNT(*) AS n FROM trades WHERE sender_id = ? AND status = 'Open'"),
  };
  const boxes = {
    inbound: ["t.recipient_id = ?1 AND t.status = 'Open'"],
    outbound: ["t.sender_id = ?1 AND t.status = 'Open'"],
    completed: ["(t.sender_id = ?1 OR t.recipient_id = ?1) AND t.status = 'Finished'"],
    inactive: ["(t.sender_id = ?1 OR t.recipient_id = ?1) AND t.status NOT IN ('Open', 'Finished')"],
  };
  for (const box of Object.values(boxes)) {
    const [where] = box;
    box.list = numbered(db, `${TRADE} WHERE ${where} ORDER BY COALESCE(t.closed_at, t.created_at) DESC, t.id DESC LIMIT ?2 OFFSET ?3`);
    box.count = numbered(db, `SELECT COUNT(*) AS n FROM trades t WHERE ${where}`);
  }

  function atomic(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const answer = work();
      db.exec('COMMIT');
      return answer;
    } catch (e) {
      db.exec('ROLLBACK');
      if (e.refusal) return { error: e.refusal, ...e.details };
      throw e;
    }
  }
  const refuse = (refusal, details = {}) => {
    throw Object.assign(new Error(refusal), { refusal, details });
  };
  const log = (userId, kind, amount, { otherId = null, item = null, release = null, groupId = null } = {}) => q.log.run(userId, kind, amount, otherId, item?.kind ?? null, item?.id ?? null, item?.name ?? null, now(), release, groupId);
  let funds = null;
  const credit = (userId, kind, amount, details) => (q.give.run(amount, userId), log(userId, kind, amount, details));
  const shape = (row) => (row ? { ...row, kind: 'asset', limited: true, unique: Boolean(row.unique), onSale: Boolean(row.onSale) && row.sold < row.stock, remaining: Math.max(0, row.stock - row.sold) } : null);

  if (limiteds.length) {
    atomic(() => {
      for (const i of limiteds) {
        const stock = Math.max(3, Math.min(100000, Math.round((i.stock || 0) * stockScale)));
        q.seed.run(i.id, i.name, i.type, i.unique ? 1 : 0, i.description ?? '', i.price ?? i.average ?? 0, i.price ?? null, stock);
      }
      return {};
    });
  }

  const item = (id) => (Number.isSafeInteger(id) ? shape(q.limited.get(id)) : null);
  const membershipOf = (userId) => MEMBERSHIPS[q.user.get(userId)?.membership ?? membership] ? q.user.get(userId)?.membership ?? membership : 0;

  function settle() {
    const due = q.due.all(now());
    if (due.length || funds?.due()) {
      atomic(() => {
        for (const d of due) if (q.released.run(d.id).changes) q.give.run(d.amount, d.userId);
        funds?.release();
        return {};
      });
    }
    q.expire.run(now());
  }

  function visit(userId) {
    const user = q.user.get(userId);
    const level = MEMBERSHIPS[user?.membership ?? membership];
    const today = Math.floor(now() / DAY);
    if (!user || user.stipendDay >= today || (!level.stipend && !(startingRobux && !user.stipendDay))) return;
    atomic(() => {
      if (!q.stipend.run(today, userId, today).changes) return;
      const pay = (kind, amount) => amount > 0 && (q.give.run(amount, userId), log(userId, kind, amount, { otherId: null }));
      if (!user.stipendDay) {
        pay('currency', startingRobux);
        if (level.stipend && !q.bonus.get(userId)) pay('bonus', JOIN_BONUS);
      }
      pay('stipend', level.stipend);
    });
  }

  function charge(userId, amount) {
    if (amount > 0 && !q.take.run(amount, userId, amount).changes) refuse('Insufficient Funds', { shortfall: amount - q.robux.get(userId).robux });
  }

  function buyNew(userId, limited, expected) {
    return atomic(() => {
      const current = item(limited.id);
      if (!current?.onSale) refuse('This item is no longer for sale.');
      if (expected !== current.price) refuse('Price changed', { price: current.price });
      if (q.owned.all(userId, current.id).length) refuse('You already own this item.');
      charge(userId, current.price);
      q.soldOne.run(current.id);
      const asset = Number(q.mint.run(userId, current.id, current.unique ? current.sold + 1 : null, now()).lastInsertRowid);
      log(userId, 'purchase', -current.price, { item: current });
      return { asset, price: current.price };
    });
  }

  function buyCopy(userId, assetId, expected, sellerId, itemId = null) {
    return atomic(() => {
      const asset = q.asset.get(assetId);
      if (!asset || asset.price === null || (sellerId && asset.userId !== sellerId) || (itemId && asset.itemId !== itemId)) refuse('This item is no longer for sale.');
      if (asset.userId === userId) refuse('You cannot buy your own item.');
      if (expected !== asset.price) refuse('Price changed', { price: asset.price });
      const limited = item(asset.itemId);
      charge(userId, asset.price);
      if (!q.move.run(userId, now(), asset.id, asset.userId).changes) refuse('This item is no longer for sale.');
      log(userId, 'purchase', -asset.price, { otherId: asset.userId, item: limited });
      log(asset.userId, 'sale', asset.price - saleFee(asset.price), { otherId: userId, item: limited, release: now() + pendingMinutes * 60000 });
      q.resale.run(limited.id, asset.id, asset.userId, userId, asset.price, now());
      q.average.run(nextAverage(limited.average, asset.price), limited.id);
      return { asset: asset.id, price: asset.price, seller: asset.owner, sellerId: asset.userId };
    });
  }

  function buyPlain(userId, plain, expected, give, sellerId = null) {
    return atomic(() => {
      const price = plain.price ?? 0;
      if (expected !== price) refuse('Price changed', { price });
      const groupId = plain.groupId ?? null;
      if (!groupId && sellerId === userId) {
        give();
        return { price: 0 };
      }
      charge(userId, price);
      give();
      const creator = groupId ? null : sellerId;
      log(userId, 'purchase', -price, { otherId: creator, item: plain, groupId });
      if (groupId) funds.sale(groupId, userId, plain, price ? price - saleFee(price) : 0);
      if (creator) log(creator, 'sale', price ? price - saleFee(price) : 0, { otherId: userId, item: plain, release: now() + pendingMinutes * 60000 });
      return { price };
    });
  }

  function toggleSale(userId, { assetId, itemId, sell, price }) {
    const asset = Number.isSafeInteger(assetId) ? q.asset.get(assetId) : null;
    if (!asset || asset.userId !== userId || asset.itemId !== itemId) return false;
    if (!sell) return q.list.run(null, null, asset.id, userId).changes > 0;
    const limited = item(itemId);
    if (!membershipOf(userId) || limited.onSale || !Number.isSafeInteger(price) || price < 1 || price > MAX_PRICE) return false;
    return q.list.run(price, now(), asset.id, userId).changes > 0;
  }

  function mayTrade(from, to) {
    if (from === to) return 'You cannot trade with yourself.';
    if (!q.user.get(to)) return 'The user could not be found.';
    if (!membershipOf(from)) return 'You must be a Builders Club member to trade.';
    if (!membershipOf(to)) return 'This user cannot trade.';
    if (trading.allowed && !trading.allowed(from, to)) return "This user's privacy settings prevent you from trading with them.";
    return null;
  }

  const side = (userId, offer) => {
    const list = Array.isArray(offer?.OfferList) ? offer.OfferList.map((o) => Number(o?.UserAssetID)) : [];
    const robux = Number(offer?.OfferRobux ?? 0) || 0;
    if (!list.length) refuse('Both sides of the trade must include at least one item.');
    if (list.length > MAX_ITEMS || new Set(list).size !== list.length) refuse(`A trade can include up to ${MAX_ITEMS} items on each side.`);
    if (!Number.isSafeInteger(robux) || robux < 0 || robux > MAX_PRICE) refuse('The Robux amount is not valid.');
    const assets = list.map((id) => (Number.isSafeInteger(id) ? q.asset.get(id) : null));
    if (assets.some((a) => a?.userId !== userId || item(a.itemId).onSale)) refuse('One or more of the items in this trade are no longer available.');
    const rows = assets.map((a) => ({ ...a, average: item(a.itemId).average }));
    const value = rows.reduce((n, a) => n + (a.average ?? item(a.itemId).price), 0);
    if (robux - fee(robux) > value * 0.5) refuse('Robux added to a trade cannot be more than 50% of the value of the items in the offer.');
    return { rows, robux, value: value + robux - fee(robux) };
  };

  function sendTrade(userId, partnerId, offers, parentId = null) {
    return atomic(() => {
      const problem = mayTrade(userId, partnerId);
      if (problem) refuse(problem);
      const of = (id) => (Array.isArray(offers) ? offers.find((o) => Number(o?.AgentID) === id) : null);
      const mine = side(userId, of(userId));
      const theirs = side(partnerId, of(partnerId));
      if (mine.robux > q.robux.get(userId).robux) refuse('You do not have enough Robux to make this trade.');
      const level = QUALITY[Number(trading.quality?.(partnerId) ?? 0)] ?? 0;
      if (theirs.value > 0 && mine.value < theirs.value * level) refuse("This trade does not meet the user's Trade Quality setting.");
      if (q.openTo.get(userId).n >= MAX_OPEN) refuse('You have too many open trades.');
      if (parentId !== null) {
        const parent = q.trade.get(parentId, userId, userId);
        if (!parent || parent.recipientId !== userId || parent.senderId !== partnerId || !q.close.run('Countered', now(), parentId).changes) refuse('This trade is no longer open.');
      }
      const id = Number(q.addTrade.run(userId, partnerId, mine.robux, theirs.robux, parentId, now(), now() + TRADE_LIFE).lastInsertRowid);
      for (const a of [...mine.rows, ...theirs.rows]) q.addItem.run(id, a.userId, a.id, a.itemId, a.serial, a.average);
      return { id, countered: parentId };
    });
  }

  function acceptTrade(userId, id) {
    q.expire.run(now());
    const trade = q.trade.get(id, userId, userId);
    if (!trade || trade.status !== 'Open' || trade.recipientId !== userId) return { error: 'This trade is no longer open.' };
    const items = q.tradeItems.all(id);
    const answer = atomic(() => {
      if (!membershipOf(trade.senderId) || !membershipOf(trade.recipientId)) refuse('Both players must be Builders Club members to trade.', { reject: true });
      if (items.some((i) => q.asset.get(i.assetId)?.userId !== i.userId)) refuse('One or more of the items in this trade are no longer available.', { reject: true });
      if (items.some((i) => item(i.itemId).onSale)) refuse('One or more of the items in this trade are no longer available.');
      if (q.robux.get(trade.senderId).robux < trade.senderRobux) refuse('One of the players does not have enough Robux to complete this trade.', { reject: true });
      if (q.robux.get(trade.recipientId).robux < trade.recipientRobux) refuse('You do not have enough Robux to complete this trade.');
      if (!q.close.run('Finished', now(), id).changes) refuse('This trade is no longer open.');
      const pay = (from, to, robux) => {
        if (!robux) return;
        charge(from, robux);
        q.give.run(robux - fee(robux), to);
        log(from, 'trade', -robux, { otherId: to });
        log(to, 'trade', robux - fee(robux), { otherId: from });
      };
      pay(trade.senderId, trade.recipientId, trade.senderRobux);
      pay(trade.recipientId, trade.senderId, trade.recipientRobux);
      for (const i of items) if (!q.move.run(i.userId === trade.senderId ? trade.recipientId : trade.senderId, now(), i.assetId, i.userId).changes) refuse('One or more of the items in this trade are no longer available.', { reject: true });
      return { trade };
    });
    if (answer.reject) q.close.run('Rejected', now(), id);
    return answer;
  }

  function declineTrade(userId, id) {
    q.expire.run(now());
    const trade = q.trade.get(id, userId, userId);
    if (!trade || !q.close.run('Declined', now(), id).changes) return { error: 'This trade is no longer open.' };
    return { trade };
  }

  function getTrade(userId, id) {
    q.expire.run(now());
    const trade = Number.isSafeInteger(id) ? q.trade.get(id, userId, userId) : null;
    if (!trade) return null;
    const open = trade.status === 'Open';
    return {
      ...trade,
      items: q.tradeItems.all(id).map((i) => {
        const asset = q.asset.get(i.assetId);
        return { ...i, item: item(i.itemId), average: open ? item(i.itemId)?.average ?? null : i.average, missing: !asset || (open && asset.userId !== i.userId) };
      }),
    };
  }

  return {
    atomic, refuse, settle, visit, item, membershipOf, buyNew, buyCopy, buyPlain, toggleSale, mayTrade, sendTrade, acceptTrade, declineTrade, getTrade,
    limiteds: () => q.limiteds.all().map(shape),
    owned: (userId, itemId) => q.owned.all(userId, itemId),
    ownedAll: (userId) => q.ownedAll.all(userId).map((a) => ({ ...a, item: item(a.itemId) })).filter((a) => a.item),
    asset: (id) => q.asset.get(id) ?? null,
    resellers: (itemId, start, rows) => q.resellers.all(itemId, rows, start),
    discard: (userId, itemId) => {
      const copies = q.owned.all(userId, itemId);
      const asset = copies.findLast((a) => a.price === null) ?? copies.at(-1);
      return Boolean(asset && q.drop.run(asset.id, userId).changes);
    },
    chart: (itemId) => q.chart.all(itemId, now() - 180 * DAY),
    history: (userId, kind, limit, offset) => ({ rows: q.history.all(userId, kind, limit, offset), total: q.historyCount.get(userId, kind).n }),
    summary(userId, period) {
      if (!Object.hasOwn(PERIODS, period)) return null;
      return { ...Object.fromEntries(q.totals.all(userId, now() - PERIODS[period]).map((r) => [r.kind, r.total])), pending: q.pending.get(userId).n };
    },
    trades(userId, box, limit, offset) {
      q.expire.run(now());
      const b = Object.hasOwn(boxes, box) ? boxes[box] : null;
      return b ? { rows: b.list.all(userId, limit, offset), total: b.count.get(userId).n } : null;
    },
    inbound: (userId) => q.inboundCount.get(userId).n,
    pay: credit,
    passSales: (id) => q.passSales.get(id).n,
    buyPass(userId, pass, expected, give) {
      const { id, name, price, groupId } = pass;
      return buyPlain(userId, { kind: 'pass', id, name, price, groupId }, expected, () => {
        if (!give()) refuse('You already own this item.', { owned: true });
      }, pass.creatorId);
    },
    attach(groupFunds) {
      funds = groupFunds;
    },
    balance: (userId) => q.robux.get(userId)?.robux ?? 0,
    grant(userId, amount) {
      return atomic(() => {
        if (amount < 0) charge(userId, -amount);
        else q.give.run(amount, userId);
        log(userId, 'currency', amount, { item: { kind: 'staff', name: 'Changed by staff' } });
        return { balance: q.robux.get(userId).robux };
      });
    },
    award(userId, itemId) {
      return atomic(() => {
        const current = item(itemId);
        if (!current) refuse('There is no such limited.');
        if (!q.awardOne.run(itemId).changes) refuse('Every copy has been sold. Raise the stock first.');
        return { asset: Number(q.mint.run(userId, itemId, current.unique ? current.sold + 1 : null, now()).lastInsertRowid) };
      });
    },
    upgrade(userId, { robux = 0, level = null }) {
      return atomic(() => {
        if (level !== null) {
          q.member.run(level, userId);
          if (MEMBERSHIPS[level].stipend && !q.bonus.get(userId)) credit(userId, 'bonus', JOIN_BONUS);
        }
        const extra = membershipOf(userId) ? Math.floor(robux * MEMBER_BONUS) : 0;
        if (robux) credit(userId, 'currency', robux + extra, { item: { kind: 'robux', name: 'Buy Robux' } });
        return { robux: robux + extra };
      });
    },
    setMembership: (userId, level) => q.member.run(level, userId).changes > 0,
    configure: (id, { price, stock, onSale }) => {
      const i = item(id);
      if (!i) return false;
      return q.saveLimited.run(price ?? i.price, Math.max(stock ?? i.stock, i.sold), onSale ?? i.onSale ? 1 : 0, id).changes > 0;
    },
    describe: (id, { name, description }) => q.describe.run(name, description, id).changes > 0,
    withdraw: (id) => !q.copies.get(id) && q.withdraw.run(id).changes > 0,
    convert(i, { unique, price, stock }, owners, clear) {
      return atomic(() => {
        if (!q.seed.run(i.id, i.name, i.type, unique ? 1 : 0, i.description ?? '', price, price, stock + owners.length).changes) refuse('This item is already limited.');
        owners.forEach((userId, n) => {
          q.awardOne.run(i.id);
          q.mint.run(userId, i.id, unique ? n + 1 : null, now());
        });
        clear();
        return { owners: owners.length };
      });
    },
    add: (i) => q.seed.run(i.id, i.name, i.type, i.unique ? 1 : 0, i.description ?? '', i.price, i.price, i.stock).changes > 0,
  };
}
