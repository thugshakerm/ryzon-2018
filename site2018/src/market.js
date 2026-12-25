import { ASSET_TYPES } from './avatar.js';
import { createEconomy } from './economy.js';

const DECAL = 13;

export const TYPE_NAMES = { 2: 'T-Shirt', 8: 'Hat', 11: 'Shirt', 12: 'Pants', 17: 'Head', 18: 'Face', 19: 'Gear', 41: 'Hair Accessory', 42: 'Face Accessory', 43: 'Neck Accessory', 44: 'Shoulder Accessory', 45: 'Front Accessory', 46: 'Back Accessory', 47: 'Waist Accessory' };
export const typeLabel = (item) => (item.type === 8 ? 'Accessory | Hat' : / Accessory$/.test(item.typeName ?? '') ? `Accessory | ${item.typeName.replace(' Accessory', '')}` : item.typeName);

export function createMarket({ db, now, wardrobe, prices = {}, economy = createEconomy({ db, now }) }) {
  const seeded = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'inventory'").get() && !db.prepare("SELECT 1 FROM ledger WHERE kind = 'purchase' LIMIT 1").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, item_id)
    ) WITHOUT ROWID;
  `);
  const q = {
    add: db.prepare('INSERT OR IGNORE INTO inventory (user_id, kind, item_id, created_at) VALUES (?, ?, ?, ?)'),
    drop: db.prepare('DELETE FROM inventory WHERE user_id = ? AND kind = ? AND item_id = ?'),
    owners: db.prepare('SELECT user_id AS id FROM inventory WHERE kind = ? AND item_id = ? ORDER BY created_at, user_id'),
    clear: db.prepare('DELETE FROM inventory WHERE kind = ? AND item_id = ?'),
    has: db.prepare('SELECT 1 FROM inventory WHERE user_id = ? AND kind = ? AND item_id = ?'),
    of: db.prepare('SELECT kind, item_id AS id, created_at AS at FROM inventory WHERE user_id = ? ORDER BY created_at DESC, item_id'),
    old: db.prepare('SELECT user_id AS userId, kind, item_id AS id, created_at AS at FROM inventory ORDER BY created_at'),
    log: db.prepare("INSERT INTO ledger (user_id, kind, amount, item_kind, item_id, item_name, created_at) VALUES (?, 'purchase', 0, ?, ?, ?, ?)"),
  };
  const items = new Map();
  const added = new Map();
  const nameOf = (kind, type) => (kind === 'bundle' ? (type === 'AvatarAnimations' ? 'Animation Package' : 'Bundle') : type === DECAL ? 'Decal' : TYPE_NAMES[type] ?? ASSET_TYPES[type] ?? 'Item');
  for (const a of wardrobe.assets) items.set(`asset:${a.id}`, { kind: 'asset', id: a.id, name: a.name, type: a.type, typeName: TYPE_NAMES[a.type] ?? 'Item', price: prices.assets?.[a.id] ?? 0 });
  for (const b of wardrobe.bundles) items.set(`bundle:${b.id}`, { kind: 'bundle', id: b.id, name: b.name, type: b.kind, typeName: b.kind === 'AvatarAnimations' ? 'Animation Package' : 'Bundle', items: b.items, price: prices.bundles?.[b.id] ?? 0 });
  const named = (i) => i && { ...i, typeName: nameOf('asset', i.type), added: added.get(i.id) ?? 0 };
  const find = (kind, id) => (kind === 'asset' ? named(economy.item(id)) : null) ?? items.get(`${kind}:${id}`) ?? null;
  if (seeded) for (const r of q.old.all()) if (items.has(`${r.kind}:${r.id}`)) q.log.run(r.userId, r.kind, r.id, items.get(`${r.kind}:${r.id}`).name, r.at);

  function inventory(userId) {
    const plain = q.of.all(userId).filter((r) => !(r.kind === 'asset' && economy.item(r.id))).map((r) => ({ at: r.at, item: items.get(`${r.kind}:${r.id}`) })).filter((r) => r.item);
    const copies = economy.ownedAll(userId).map((a) => ({ at: a.created, item: { ...named(a.item), copyId: a.id, serial: a.serial, forSale: a.price } }));
    return [...copies, ...plain].sort((a, b) => b.at - a.at).map((r) => r.item);
  }

  return {
    economy,
    all({ keyword = '', filter = null, collectible = false }) {
      const word = keyword.trim().toLowerCase();
      const limited = economy.limiteds().map(named);
      const ids = new Set(limited.map((i) => i.id));
      const list = collectible ? limited : [...[...items.values()].filter((i) => i.kind !== 'asset' || !ids.has(i.id)), ...limited];
      return list.filter((i) => (filter === null ? i.type !== DECAL : filter.includes(i.type)) && (!word || i.name.toLowerCase().includes(word)));
    },
    find,
    put({ added: at = 0, ...item }) {
      items.set(`${item.kind}:${item.id}`, { ...item, added: at, typeName: nameOf(item.kind, item.type) });
      if (item.kind === 'asset') added.set(item.id, at);
    },
    take: (kind, id) => items.delete(`${kind}:${id}`),
    owners: (kind, id) => q.owners.all(kind, id).map((r) => r.id),
    promote(item, terms) {
      const owners = q.owners.all('asset', item.id).map((r) => r.id);
      economy.convert(item, terms, owners, () => q.clear.run('asset', item.id));
      return owners.length;
    },
    add: (userId, item) => q.add.run(userId, item.kind, item.id, now()),
    remove: (userId, item) => (item.limited ? economy.discard(userId, item.id) : q.drop.run(userId, item.kind, item.id)),
    owns: (userId, item) => (item.limited || (item.kind === 'asset' && economy.item(item.id)) ? economy.owned(userId, item.id).length > 0 : Boolean(q.has.get(userId, item.kind, item.id))),
    copies: (userId, item) => (item.limited ? economy.owned(userId, item.id) : []),
    buy: (userId, item, expected) => (item.offSale ? { error: 'This item is not currently for sale.' } : item.limited ? economy.buyNew(userId, item, expected) : economy.buyPlain(userId, item, expected, () => q.add.run(userId, item.kind, item.id, now()), item.creatorId ?? null)),
    inventory,
    distinct: (userId) => [...new Map(inventory(userId).map((i) => [`${i.kind}:${i.id}`, i])).values()],
  };
}
