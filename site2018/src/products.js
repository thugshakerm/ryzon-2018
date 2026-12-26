import fs from 'node:fs';
import path from 'node:path';
import { cleaned } from './text.js';

const FIRST_ID = 1900000001;
const LIMIT = 50;
const PICTURE_MAX = 4 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DAY = 24 * 60 * 60 * 1000;

export const KINDS = {
  badge: { type: 21, label: 'Badge', plural: 'badges', path: 'badges' },
  pass: { type: 34, label: 'Game Pass', plural: 'game passes', path: 'game-pass' },
};

const clean = (text, max) => cleaned(String(text ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ''), max);

const MAX_PRICE = 1e9;

export function createProducts({ ownerOf = () => null, mayManage = (place, userId) => place.creatorId === userId, db, now, dir, taken = () => false, approved = () => true }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL,
      place_id INTEGER NOT NULL,
      creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS products_by_place ON products (place_id, kind);
    CREATE TABLE IF NOT EXISTS product_owners (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, product_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS product_owners_by_product ON product_owners (product_id, created_at);
  `);
  if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'price')) db.exec('ALTER TABLE products ADD COLUMN price INTEGER NOT NULL DEFAULT 0');
  const COLUMNS = 'p.id, p.kind, p.place_id AS placeId, p.creator_id AS creatorId, u.username AS creatorName, p.name, p.description, p.price, p.active, p.created_at AS created, p.updated_at AS updated';
  const FROM = `SELECT ${COLUMNS} FROM products p JOIN users u ON u.id = p.creator_id`;
  const q = {
    last: db.prepare('SELECT MAX(id) AS id FROM products'),
    find: db.prepare(`${FROM} WHERE p.id = ?`),
    ofPlace: db.prepare(`${FROM} WHERE p.place_id = ? AND p.kind = ? ORDER BY p.id`),
    createdBy: db.prepare(`${FROM} WHERE p.creator_id = ? AND p.kind = ? ORDER BY p.id DESC`),
    add: db.prepare('INSERT INTO products (id, kind, place_id, creator_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    save: db.prepare('UPDATE products SET name = ?, description = ?, price = ?, active = ?, updated_at = ? WHERE id = ?'),
    give: db.prepare('INSERT OR IGNORE INTO product_owners (user_id, product_id, created_at) VALUES (?, ?, ?)'),
    take: db.prepare('DELETE FROM product_owners WHERE user_id = ? AND product_id = ?'),
    owns: db.prepare('SELECT 1 FROM product_owners WHERE user_id = ? AND product_id = ?'),
    owned: db.prepare(`SELECT ${COLUMNS}, o.created_at AS at FROM product_owners o JOIN products p ON p.id = o.product_id JOIN users u ON u.id = p.creator_id WHERE o.user_id = ? AND p.kind = ? ORDER BY o.created_at DESC, p.id DESC`),
    count: db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(created_at >= ?), 0) AS recent FROM product_owners WHERE product_id = ?'),
  };
  const file = (id) => path.join(dir, `${id}.png`);
  function shape(row) {
    if (!row) return null;
    const place = ownerOf(row.placeId);
    const groupId = place?.groupId ?? null;
    return { ...row, groupId, creatorName: groupId ? place.creatorName : row.creatorName, active: Boolean(row.active), type: KINDS[row.kind].type, typeName: KINDS[row.kind].label };
  }
  const find = (id, kind) => {
    const row = Number.isSafeInteger(id) ? shape(q.find.get(id)) : null;
    return row && (!kind || row.kind === kind) ? row : null;
  };

  const picture = (id) => {
    if (!find(id)) return null;
    try {
      return fs.readFileSync(file(id));
    } catch {
      return null;
    }
  };

  return {
    find,
    picture,
    icon: (id) => (approved(id) ? picture(id) : null),
    ofPlace: (placeId, kind) => q.ofPlace.all(placeId, kind).map(shape),
    createdBy: (userId, kind) => q.createdBy.all(userId, kind).map(shape).filter((p) => !p.groupId),
    mayManage(item, userId) {
      const place = ownerOf(item.placeId);
      return place?.groupId ? mayManage(place, userId) : item.creatorId === userId;
    },
    owned: (userId, kind) => q.owned.all(userId, kind).map(shape),
    owns: (userId, id) => Boolean(q.owns.get(userId, id)),
    give: (userId, id) => q.give.run(userId, id, now()).changes > 0,
    take: (userId, id) => q.take.run(userId, id).changes > 0,
    stats(id) {
      const { total, recent } = q.count.get(now() - DAY, id);
      return { total, recent };
    },
    create(user, { kind, place, name, description }) {
      if (!Object.hasOwn(KINDS, kind)) return { error: 'Unknown item type.' };
      if (!place || !mayManage(place, user.id)) return { error: 'Choose one of your places.' };
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: `Your ${KINDS[kind].label.toLowerCase()} needs a name.` };
      if (q.ofPlace.all(place.id, kind).length >= LIMIT) return { error: `A place can have up to ${LIMIT} ${KINDS[kind].plural}.` };
      let id = Math.max(FIRST_ID, (q.last.get().id ?? 0) + 1);
      while (taken(id)) id++;
      q.add.run(id, kind, place.id, user.id, title, clean(description, 1000), now(), now());
      if (kind === 'pass' && !place.groupId) q.give.run(user.id, id, now());
      return { id };
    },
    configure(id, { name, description, active, price }) {
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: 'This item needs a name.' };
      const cost = price === undefined || price === null || price === '' ? find(id).price : Number(price);
      if (!Number.isSafeInteger(cost) || cost < 0 || cost > MAX_PRICE) return { error: 'The price must be a whole number of Robux, or 0 for free.' };
      q.save.run(title, clean(description, 1000), find(id).kind === 'pass' ? cost : 0, active ? 1 : 0, now(), id);
      return { id };
    },
    setPicture(id, data) {
      if (data.length > PICTURE_MAX || !data.subarray(0, PNG.length).equals(PNG)) return { error: 'Pictures must be PNG files.' };
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file(id)}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, file(id));
      return { id };
    },
  };
}
