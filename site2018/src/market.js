export const TYPE_NAMES = { 2: 'T-Shirt', 8: 'Hat', 11: 'Shirt', 12: 'Pants', 17: 'Head', 18: 'Face', 19: 'Gear', 41: 'Hair Accessory', 42: 'Face Accessory', 43: 'Neck Accessory', 44: 'Shoulder Accessory', 45: 'Front Accessory', 46: 'Back Accessory', 47: 'Waist Accessory' };

export function createMarket({ db, now, wardrobe }) {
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
    has: db.prepare('SELECT 1 FROM inventory WHERE user_id = ? AND kind = ? AND item_id = ?'),
    of: db.prepare('SELECT kind, item_id AS id, created_at AS at FROM inventory WHERE user_id = ? ORDER BY created_at DESC, item_id'),
  };
  const items = new Map();
  for (const a of wardrobe.assets) items.set(`asset:${a.id}`, { kind: 'asset', id: a.id, name: a.name, type: a.type, typeName: TYPE_NAMES[a.type] ?? 'Item' });
  for (const b of wardrobe.bundles) items.set(`bundle:${b.id}`, { kind: 'bundle', id: b.id, name: b.name, type: b.kind, typeName: b.kind === 'AvatarAnimations' ? 'Animation Package' : 'Bundle', items: b.items });
  const all = [...items.values()];

  return {
    all({ keyword = '', filter = null }) {
      const word = keyword.trim().toLowerCase();
      return all.filter((i) => (filter === null || filter.includes(i.type)) && (!word || i.name.toLowerCase().includes(word)));
    },
    find: (kind, id) => items.get(`${kind}:${id}`) ?? null,
    add: (userId, item) => q.add.run(userId, item.kind, item.id, now()),
    remove: (userId, item) => q.drop.run(userId, item.kind, item.id),
    owns: (userId, item) => Boolean(q.has.get(userId, item.kind, item.id)),
    purchases: (userId) => q.of.all(userId).map((r) => ({ at: r.at, item: items.get(`${r.kind}:${r.id}`) })).filter((r) => r.item),
    inventory: (userId) => q.of.all(userId).map((r) => items.get(`${r.kind}:${r.id}`)).filter(Boolean),
  };
}
