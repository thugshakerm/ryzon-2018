import { numbered } from './db.js';
import { FILE_TYPES, itemType, wearable } from './roblox.js';

const MODES = ['same', 'sale', 'off', 'limited', 'limitedu'];
export const MODE_NAMES = { same: 'Same as Roblox', sale: 'On sale', off: 'Off sale', limited: 'Limited', limitedu: 'Limited U' };
const MAX_FILES = 120;
const DEPTH = 3;
const TOGETHER = 5;
const OTHERS = { 5: 'script', 9: 'place', 21: 'badge', 34: 'game pass', 38: 'plugin' };
const MAX_PRICE = 999999999;
const MAX_STOCK = 1000000;
const MAX_WAITING = 2000;
const WORKERS = 4;
const LINK = /rbxassetid:\/\/(\d{1,16})|\/asset\/?\?(?:[^"'<>\s]*&(?:amp;)?)?id=(\d{1,16})/gi;

export function parseItems(text) {
  const found = new Map();
  const unknown = [];
  for (const word of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const bundle = /\/bundles\/(\d+)|^bundle:?(\d+)$/i.exec(word);
    const asset = bundle ? null : /\/(?:catalog|library|asset|item|gear)\/(\d+)|[?&](?:id|assetid)=(\d+)|^rbxassetid:\/\/(\d+)$|^(?:asset:?|#)?(\d+)$/i.exec(word);
    const id = Number((bundle ?? asset)?.slice(1).find(Boolean));
    if (Number.isSafeInteger(id) && id > 0) found.set(`${bundle ? 'bundle' : 'asset'}:${id}`, { kind: bundle ? 'bundle' : 'asset', id });
    else unknown.push(word);
  }
  return { items: [...found.values()], unknown };
}

export function references(buffer) {
  const out = new Set();
  const text = buffer.toString('latin1');
  if (/^version \d/.test(text) || !text.trimStart().startsWith('<roblox')) return [];
  for (const m of text.matchAll(LINK)) {
    const id = Number(m[1] ?? m[2]);
    if (Number.isSafeInteger(id) && id > 0) out.add(id);
  }
  return [...out];
}

const tooNew = (buffer) => /^version [6-9]\./.test(buffer.toString('latin1', 0, 12));

export function createCopier({ db, now, roblox, assets, thumbnails, info, market, economy, log = () => {}, used = () => null, stockScale = 0.01 }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS copied_items (
      kind TEXT NOT NULL,
      id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      creator TEXT NOT NULL,
      price INTEGER,
      limited TEXT NOT NULL,
      parts TEXT NOT NULL,
      source TEXT NOT NULL,
      by_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (kind, id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS copy_jobs (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      options TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'waiting',
      name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      by_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS copy_jobs_state ON copy_jobs (state, id);
    UPDATE copy_jobs SET state = 'waiting' WHERE state = 'working';
  `);
  const COLUMNS = 'c.kind, c.id, c.name, c.type, c.description, c.creator, c.price, c.limited, c.parts, c.source, c.by_id AS byId, c.created_at AS created, u.username AS byName';
  const FROM = 'FROM copied_items c LEFT JOIN users u ON u.id = c.by_id';
  const WHERE = "(?1 = '' OR c.name LIKE ?1 ESCAPE '\\' OR c.id = ?2) AND (?3 = '' OR ?3 = CASE WHEN c.kind = 'file' THEN 'file' WHEN c.limited <> '' THEN 'limited' WHEN c.price IS NULL THEN 'off' ELSE 'sale' END)";
  const q = {
    all: db.prepare('SELECT * FROM copied_items ORDER BY created_at'),
    one: db.prepare(`SELECT ${COLUMNS} ${FROM} WHERE c.kind = ? AND c.id = ?`),
    list: numbered(db, `SELECT ${COLUMNS} ${FROM} WHERE ${WHERE} ORDER BY c.created_at DESC, c.id DESC LIMIT ?4 OFFSET ?5`),
    count: numbered(db, `SELECT COUNT(*) AS n ${FROM} WHERE ${WHERE}`),
    save: db.prepare('INSERT OR REPLACE INTO copied_items (kind, id, name, type, description, creator, price, limited, parts, source, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    edit: db.prepare('UPDATE copied_items SET name = ?, description = ?, price = ? WHERE kind = ? AND id = ?'),
    mark: db.prepare('UPDATE copied_items SET limited = ?, price = ? WHERE kind = ? AND id = ?'),
    drop: db.prepare('DELETE FROM copied_items WHERE kind = ? AND id = ?'),
    pending: db.prepare("SELECT 1 FROM copy_jobs WHERE kind = ? AND item_id = ? AND state IN ('waiting', 'working')"),
    queue: db.prepare('INSERT INTO copy_jobs (kind, item_id, options, name, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    next: db.prepare("SELECT * FROM copy_jobs WHERE state = 'waiting' ORDER BY id LIMIT 1"),
    state: db.prepare('UPDATE copy_jobs SET state = ?, name = ?, note = ?, finished_at = ? WHERE id = ?'),
    jobs: db.prepare("SELECT j.id, j.kind, j.item_id AS itemId, j.state, j.name, j.note, j.by_id AS byId, j.created_at AS created, j.finished_at AS finished, u.username AS byName FROM copy_jobs j LEFT JOIN users u ON u.id = j.by_id ORDER BY CASE j.state WHEN 'working' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, CASE WHEN j.state = 'waiting' THEN j.id ELSE -j.id END LIMIT ? OFFSET ?"),
    latest: db.prepare('SELECT state, note FROM copy_jobs WHERE kind = ? AND item_id = ? ORDER BY id DESC LIMIT 1'),
    counts: db.prepare('SELECT state, COUNT(*) AS n FROM copy_jobs GROUP BY state'),
    retry: db.prepare("UPDATE copy_jobs SET state = 'waiting', note = '', finished_at = NULL WHERE state = 'failed'"),
    retryOne: db.prepare("UPDATE copy_jobs SET state = 'waiting', note = '', finished_at = NULL WHERE state = 'failed' AND id = ?"),
    cancel: db.prepare("DELETE FROM copy_jobs WHERE state = 'waiting'"),
    tidy: db.prepare("DELETE FROM copy_jobs WHERE state IN ('done', 'failed')"),
  };
  const shape = (row) => (row ? { ...row, type: row.kind === 'bundle' ? row.type : Number(row.type), typeName: itemType(row.kind === 'bundle' ? 'bundle' : 'asset', row.kind === 'bundle' ? row.type : Number(row.type)), parts: JSON.parse(row.parts), source: JSON.parse(row.source) } : null);

  function publish(row) {
    if (row.kind === 'file') return;
    market.put({ kind: row.kind, id: row.id, name: row.name, type: row.type, description: row.source?.site ? row.description || undefined : row.description, price: row.price, offSale: row.price === null, items: row.parts.map((p) => p.id), added: row.created });
  }
  for (const row of q.all.all()) publish(shape({ ...row, created: row.created_at }));

  const find = (kind, id) => shape(q.one.get(kind, id)) ?? (kind === 'asset' ? shape(q.one.get('file', id)) : null);
  const standing = (kind, id) => {
    const copied = find(kind, id);
    if (copied) return copied.source.site ? 'site' : copied.kind === 'file' ? 'saved' : 'copied';
    return market.find(kind, id) ? 'site' : '';
  };

  async function save(ids, required) {
    const seen = new Set();
    let level = ids;
    let bytes = 0;
    const missing = [];
    for (let depth = 0; depth < DEPTH && level.length; depth++) {
      const fresh = [...new Set(level)].filter((id) => !seen.has(id)).slice(0, MAX_FILES - seen.size);
      const next = [];
      for (let at = 0; at < fresh.length; at += TOGETHER) {
        const batch = fresh.slice(at, at + TOGETHER);
        const files = await Promise.all(batch.map((id) => assets.get(id)));
        batch.forEach((id, n) => {
          const data = files[n];
          seen.add(id);
          if (!data) {
            if (required && depth === 0) throw new Error("Roblox doesn't give out this item's file.");
            missing.push(id);
            return;
          }
          if (tooNew(data)) throw new Error("Its 3D model is in a newer format that the 2018 client can't read.");
          bytes += data.length;
          next.push(...references(data));
        });
      }
      level = next;
    }
    return { files: seen.size - missing.length, bytes, missing };
  }

  function terms(source, { mode = 'same', price = null, stock = null }) {
    if (source.kind === 'bundle' && mode.startsWith('limited')) throw new Error("Packages can't be limited.");
    const wanted = mode === 'same' ? source.limited || (source.offSale ? 'off' : 'sale') : mode;
    const own = source.limited ? source.original || source.average || source.lowest : source.price;
    if (wanted === 'off') return { limited: '', price: null };
    if (wanted === 'sale') {
      const cost = price ?? own;
      if (cost === null || cost === undefined) throw new Error("It has no price on Roblox. Copy it again with a price.");
      return { limited: '', price: Math.min(MAX_PRICE, cost) };
    }
    if (source.kind === 'bundle') throw new Error("Packages can't be limited.");
    const cost = price ?? own ?? 0;
    if (!cost) throw new Error('It has no price on Roblox. Copy it again with a price.');
    const copies = stock ?? Math.max(3, Math.min(100000, Math.round((source.quantity || 10000) * stockScale)));
    return { limited: wanted, price: Math.min(MAX_PRICE, cost), stock: copies };
  }

  async function copy({ kind, item_id: id, by_id: byId, options }, heard) {
    if (used(id) && kind === 'asset') throw new Error(`This ID already belongs to ${used(id)} on this site.`);
    if (standing(kind, id) === 'site') throw new Error('This item is already on the site.');
    if (standing(kind, id)) throw new Error('This item was already copied.');
    const seen = roblox.known?.(kind, id);
    const unpriced = seen?.limited && options.price == null && options.mode !== 'off';
    const source = seen && !unpriced && options.mode !== 'same' ? { ...seen } : await roblox.item(kind, id, true);
    if (!source) throw new Error('Roblox has no item with this ID.');
    if (options.name) source.name = options.name;
    if (typeof options.description === 'string') source.description = options.description;
    heard(source.name);
    const plain = kind === 'asset' && Object.hasOwn(FILE_TYPES, source.type);
    if (!plain && !wearable(kind, source.type)) throw new Error(OTHERS[source.type] ? `This is a ${OTHERS[source.type]}. Only catalog items and files can be copied.` : "This kind of item didn't exist in 2018, so the client can't show it.");
    const deal = plain ? { limited: '', price: null } : terms(source, options);
    let parts = [];
    let saved;
    if (kind === 'bundle') {
      parts = (await info.bundle(id))?.items ?? [];
      if (!parts.length) throw new Error('This package has no parts that work in 2018.');
      saved = await save(parts.map((p) => p.id), true);
    } else saved = await save([id], true);
    if (!plain) {
      if (kind === 'asset') info.put('asset', id, { id, name: source.name, type: source.type });
    }
    const created = now();
    const facts = { price: source.price, offSale: source.offSale, limited: source.limited, original: source.original ?? null, average: source.average ?? null, lowest: source.lowest, quantity: source.quantity, favorites: source.favorites, created: source.created, files: saved.files, bytes: saved.bytes, missing: saved.missing };
    const row = { kind: plain ? 'file' : kind, id, name: source.name, type: source.type, description: source.description, creator: source.creator, price: deal.price, limited: deal.limited, parts, created };
    if (deal.limited && !economy.add({ id, name: row.name, type: row.type, unique: deal.limited === 'limitedu', description: row.description, price: deal.price, stock: deal.stock })) throw new Error('This limited is already on the site.');
    q.save.run(row.kind, id, row.name, String(row.type), row.description, row.creator, row.price, row.limited, JSON.stringify(parts), JSON.stringify(facts), byId, created);
    publish(row);
    if (!plain) Promise.resolve(thumbnails.item(market.find(kind, id), 150)).catch(() => {});
    const sold = plain ? 'File only' : deal.limited ? `${MODE_NAMES[deal.limited]}, ${deal.stock.toLocaleString('en-US')} copies for R$${deal.price.toLocaleString('en-US')}` : deal.price === null ? 'Off sale' : deal.price ? `R$${deal.price.toLocaleString('en-US')}` : 'Free';
    log(byId, 'Copied from Roblox', `${row.name} (${id})`, sold);
    return { name: row.name, note: `${sold}${saved.missing.length ? `. ${saved.missing.length} linked ${saved.missing.length === 1 ? 'file' : 'files'} couldn't be saved` : ''}` };
  }

  let working = null;
  async function work() {
    for (let job = q.next.get(); job; job = q.next.get()) {
      let name = job.name;
      q.state.run('working', name, '', null, job.id);
      try {
        const done = await copy({ ...job, options: JSON.parse(job.options) }, (n) => {
          name = n;
          q.state.run('working', name, '', null, job.id);
        });
        q.state.run('done', done.name, done.note, now(), job.id);
      } catch (e) {
        q.state.run('failed', name, e.message, now(), job.id);
      }
    }
  }
  const start = () => {
    working ??= Promise.all(Array.from({ length: WORKERS }, () => work().catch(() => {}))).finally(() => {
      working = null;
      if (q.next.get()) start();
    });
    return working;
  };

  const counts = () => ({ waiting: 0, working: 0, done: 0, failed: 0, ...Object.fromEntries(q.counts.all().map((r) => [r.state, r.n])) });

  return {
    find, standing, counts, start,
    idle: () => working ?? Promise.resolve(),
    has: (id) => Boolean(find('asset', id)),
    job: (kind, id) => q.latest.get(kind, id) ?? null,
    jobs: (limit, offset) => q.jobs.all(limit, offset),
    list(word, state, limit, offset) {
      const like = word ? `%${word.replace(/[\\%_]/g, '\\$&')}%` : '';
      const id = /^\d{1,16}$/.test(word) ? Number(word) : -1;
      return { rows: q.list.all(like, id, state, limit, offset).map(shape), total: q.count.get(like, id, state).n };
    },
    enqueue(items, options, byId) {
      const { mode = 'same', price = null, stock = null, name = '', description = null } = options;
      if (!MODES.includes(mode)) return { error: 'Choose how to sell it.' };
      if (price !== null && !(Number.isSafeInteger(price) && price >= 0 && price <= MAX_PRICE)) return { error: 'The price has to be a whole number.' };
      if (stock !== null && !(Number.isSafeInteger(stock) && stock > 0 && stock <= MAX_STOCK)) return { error: 'The stock has to be a whole number above 0.' };
      const tally = counts();
      let queued = 0;
      let skipped = 0;
      for (const i of items) {
        if (standing(i.kind, i.id) || q.pending.get(i.kind, i.id) || tally.waiting + queued >= MAX_WAITING) skipped++;
        else {
          q.queue.run(i.kind, i.id, JSON.stringify({ mode, price, stock, name, description }), String(name || (i.name ?? '')).slice(0, 200), byId, now());
          queued++;
        }
      }
      if (queued) start();
      return { queued, skipped };
    },
    adopt(kind, id, byId) {
      const known = find(kind, id);
      const item = known ? null : market.find(kind, id);
      if (!item || item.limited) return known;
      const facts = { site: true, price: item.price, offSale: Boolean(item.offSale), limited: '', original: null, average: null, lowest: null, quantity: null, favorites: null, created: null, files: 0, bytes: 0, missing: [] };
      q.save.run(kind, id, item.name, String(item.type), item.description ?? '', 'ROBLOX', item.offSale ? null : item.price, '', JSON.stringify((item.items ?? []).map((part) => ({ id: part }))), JSON.stringify(facts), byId, now());
      return find(kind, id);
    },
    async ready(kind, id) {
      if (standing(kind, id)) return;
      const parts = kind === 'bundle' ? ((await info.bundle(id))?.items ?? []).map((p) => p.id) : [id];
      await save(parts, false);
    },
    edit(kind, id, { name, description, price }) {
      const row = find(kind, id);
      if (!row) return false;
      q.edit.run(name, description, row.limited ? row.price : price, row.kind, id);
      if (row.limited) economy.describe(id, { name, description });
      else if (row.kind === 'asset') info.put('asset', id, { id, name, type: row.type });
      publish(find(kind, id));
      return true;
    },
    remove(kind, id) {
      const row = find(kind, id);
      if (!row) return 'This item is not here anymore.';
      if (row.source.site) return "This item came with the site, so it can't be removed. Take it off sale instead.";
      if (row.limited && !economy.withdraw(id)) return "Players own copies of this limited, so it can't be removed. Take it off sale instead.";
      q.drop.run(row.kind, id);
      market.take(kind, id);
      return null;
    },
    makeLimited(id, { unique, price, stock }) {
      const row = find('asset', id);
      if (row?.kind !== 'asset' || row.limited) return { error: 'Only a normal item can become limited.' };
      const owners = market.promote(row, { unique, price, stock });
      q.mark.run(unique ? 'limitedu' : 'limited', price, 'asset', id);
      return { owners };
    },
    retry(id = null) {
      const { changes } = id === null ? q.retry.run() : q.retryOne.run(id);
      if (changes) start();
      return changes;
    },
    cancel: () => q.cancel.run().changes,
    tidy: () => q.tidy.run().changes,
  };
}
