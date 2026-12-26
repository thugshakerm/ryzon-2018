import fs from 'node:fs';
import path from 'node:path';
import { MAX_PRICE, saleFee } from './economy.js';
import { decodePng, encodePng, resizePng } from './png.js';
import { cleaned } from './text.js';

export const DECAL = 13;
export const CREATION_TYPES = {
  2: { label: 'T-Shirt', plural: 'T-Shirts', kind: 'ShirtGraphic', property: 'Graphic', minimum: 2, flat: true },
  11: { label: 'Shirt', plural: 'Shirts', kind: 'Shirt', property: 'ShirtTemplate', minimum: 5, club: true, template: 'Template-Shirts-R15_04202017.png' },
  12: { label: 'Pants', plural: 'Pants', kind: 'Pants', property: 'PantsTemplate', minimum: 5, club: true, template: 'Template-Pants-R15_04202017.png' },
  13: { label: 'Decal', plural: 'Decals', kind: 'Decal', property: 'Texture', flat: true, free: true },
};
export const TEMPLATE_WIDTH = 585;
export const TEMPLATE_HEIGHT = 559;
const FIRST_ID = 1800000002;
const LAST_ID = 1899990000;
const MAX_FLAT = 1024;
const PER_DAY = 30;
const DAY = 24 * 60 * 60 * 1000;
const CLUB = 'You must be a Builders Club member to';

const clean = (text, max) => cleaned(String(text ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ''), max);

export function createCreations({ db, now, dir, origin, review, taken = () => false, groups = null }) {
  fs.mkdirSync(dir, { recursive: true });
  db.exec(`
    CREATE TABLE IF NOT EXISTS creations (
      id INTEGER PRIMARY KEY,
      type INTEGER NOT NULL,
      creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS creations_creator ON creations (creator_id, type, id);
  `);
  if (!db.prepare('PRAGMA table_info(creations)').all().some((c) => c.name === 'group_id')) db.exec('ALTER TABLE creations ADD COLUMN group_id INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS creations_group ON creations (group_id, type, id) WHERE group_id IS NOT NULL');
  const ROW = 'SELECT c.id, c.type, c.creator_id AS creatorId, u.username AS creatorName, c.name, c.description, c.price, c.created_at AS created, c.updated_at AS updated, c.group_id AS groupId FROM creations c JOIN users u ON u.id = c.creator_id';
  const q = {
    find: db.prepare(`${ROW} WHERE c.id = ?`),
    all: db.prepare(`${ROW} ORDER BY c.id`),
    mine: db.prepare(`${ROW} WHERE c.creator_id = ? AND c.type = ? AND c.group_id IS NULL ORDER BY c.updated_at DESC, c.id DESC`),
    ofGroup: db.prepare(`${ROW} WHERE c.group_id = ? AND c.type = ? ORDER BY c.updated_at DESC, c.id DESC`),
    last: db.prepare('SELECT MAX(id) AS id FROM creations'),
    recent: db.prepare('SELECT COUNT(*) AS n FROM creations WHERE creator_id = ? AND created_at > ?'),
    add: db.prepare('INSERT INTO creations (id, type, creator_id, name, created_at, updated_at, group_id) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    change: db.prepare('UPDATE creations SET name = ?, description = ?, price = ?, updated_at = ? WHERE id = ?'),
  };
  let market = null;

  const file = (id) => path.join(dir, `${id}.png`);
  const shape = (row) => row && { ...row, ...CREATION_TYPES[row.type], typeName: CREATION_TYPES[row.type].label, picture: row.id - 1, groupName: row.groupId ? groups?.get(row.groupId)?.name ?? '' : null };
  const find = (id) => (Number.isSafeInteger(id) && id >= FIRST_ID && id <= LAST_ID ? shape(q.find.get(id)) ?? null : null);
  const either = (id) => find(id) ?? find(id + 1);
  const approved = (id) => review.state('creation', id) === 'Completed';

  function publish(item) {
    if (!approved(item.id)) return market.take('asset', item.id);
    market.put({ kind: 'asset', id: item.id, name: item.name, type: item.type, description: item.description, price: item.price ?? 0, offSale: item.price === null, creatorId: item.creatorId, creatorName: item.creatorName, groupId: item.groupId, groupName: item.groupName, added: item.created });
  }

  function mayCreate(type, member) {
    const kind = CREATION_TYPES[type];
    if (!kind) return 'Choose what you want to create.';
    return kind.club && !member ? `${CLUB} create ${kind.plural.toLowerCase()}.` : null;
  }

  function convert(type, picture) {
    let image;
    try {
      image = decodePng(picture);
    } catch (err) {
      return { problem: err.message === 'unsupported PNG' ? 'This kind of PNG is not supported. Save it as a normal 8-bit PNG without interlacing.' : 'Please choose a PNG picture.' };
    }
    const { flat } = CREATION_TYPES[type];
    if (!flat && (image.width !== TEMPLATE_WIDTH || image.height !== TEMPLATE_HEIGHT)) return { problem: `Your picture must be ${TEMPLATE_WIDTH} pixels wide and ${TEMPLATE_HEIGHT} pixels tall. Did you use the template?` };
    const plain = encodePng(image);
    return { data: flat ? resizePng(plain, MAX_FLAT) : plain };
  }

  return {
    find,
    attach(to) {
      market = to;
      q.sales = db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'purchase' AND item_kind = 'asset' AND item_id = ?");
      for (const row of q.all.all()) publish(shape(row));
      review.watch((kind, id) => {
        const item = kind === 'creation' ? find(id) : null;
        if (item) publish(item);
      });
    },
    mayCreate,
    used: (id) => either(id)?.name ?? null,
    createdBy: (userId, type) => q.mine.all(userId, type).map(shape),
    ofGroup: (groupId, type) => q.ofGroup.all(groupId, type).map(shape),
    mayManage: (item, userId) => (item.groupId ? Boolean(groups?.can(item.groupId, userId, 'CanManageItems')) : item.creatorId === userId),
    sales: (id) => q.sales.get(id).n,
    approved,
    pictureFile: (id) => file(id),
    create(user, { type, name, member, groupId = null }, picture) {
      if (groupId && !groups?.can(groupId, user.id, 'CanCreateItems')) return { error: 'You do not have permission to create items for this group.' };
      const refused = mayCreate(type, member);
      if (refused) return { error: refused };
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: `Your ${CREATION_TYPES[type].label} needs a name.` };
      if (q.recent.get(user.id, now() - DAY).n >= PER_DAY) return { error: 'You are uploading too much. Please try again later.' };
      const { problem, data } = convert(type, picture);
      if (problem) return { error: problem };
      let id = Math.max(FIRST_ID, (q.last.get().id ?? 0) + 2);
      while (taken(id) || taken(id - 1)) id += 2;
      if (id > LAST_ID) return { error: 'No more items can be created.' };
      fs.writeFileSync(file(id), data);
      q.add.run(id, type, user.id, title, now(), now(), groupId);
      review.submit('creation', id, user.id);
      if (!groupId) market.add(user.id, { kind: 'asset', id });
      return { id };
    },
    configure(item, { name, description, sell, price, member }) {
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: `Your ${item.label} needs a name.` };
      let amount = null;
      if (sell && item.free) amount = 0;
      else if (sell) {
        amount = Number(price);
        if (!member) return { error: `${CLUB} sell items.` };
        if (!Number.isSafeInteger(amount) || amount < item.minimum || amount > MAX_PRICE) return { error: `The price must be at least ${item.minimum} Robux.` };
      }
      q.change.run(title, clean(description, 1000), amount, now(), item.id);
      publish(find(item.id));
      return { id: item.id };
    },
    earns: (price) => price - saleFee(price),
    asset(id) {
      const item = either(id);
      if (!item) return undefined;
      if (!approved(item.id)) return null;
      if (id === item.picture) return fs.readFileSync(file(item.id));
      return Buffer.from(`<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4"><External>null</External><External>nil</External><Item class="${item.kind}" referent="RBX0"><Properties>${item.type === DECAL ? '<token name="Face">5</token>' : ''}<Content name="${item.property}"><url>${origin}/asset/?id=${item.picture}</url></Content><string name="Name">${item.type === 2 ? 'Shirt Graphic' : item.type === DECAL ? 'Decal' : 'Clothing'}</string></Properties></Item></roblox>`);
    },
    icon(id) {
      const item = either(id);
      return item && approved(item.id) && (item.flat || id === item.picture) ? fs.readFileSync(file(item.id)) : null;
    },
    info(id) {
      const item = either(id);
      if (!item) return undefined;
      return id === item.id && approved(id) ? { id, name: item.name, type: item.type } : null;
    },
  };
}
