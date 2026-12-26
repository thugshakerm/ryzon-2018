import { readFileSync } from 'node:fs';
import { wholeFrom } from './numbers.js';

export const ASSET_TYPES = {
  2: 'T-Shirt', 8: 'Hat', 11: 'Shirt', 12: 'Pants', 17: 'Head', 18: 'Face', 19: 'Gear', 27: 'Torso', 28: 'Right Arm', 29: 'Left Arm', 30: 'Left Leg', 31: 'Right Leg',
  41: 'Hair Accessory', 42: 'Face Accessory', 43: 'Neck Accessory', 44: 'Shoulder Accessory', 45: 'Front Accessory', 46: 'Back Accessory', 47: 'Waist Accessory',
  48: 'Climb Animation', 49: 'Death Animation', 50: 'Fall Animation', 51: 'Idle Animation', 52: 'Jump Animation', 53: 'Run Animation', 54: 'Swim Animation', 55: 'Walk Animation', 56: 'Pose Animation',
};

const LIMITS = { 8: 3 };
const GEAR = 19;
const MODERN_HEAD = 79;
export const OUTFIT_USER_BASE = 2000000000;
export const PACKAGE_BASE = 500000000000;
const BODY_COLORS = JSON.parse(readFileSync(new URL('../reference/body-colors.json', import.meta.url), 'utf8')).map(([brickColorId, name, hexColor]) => ({ brickColorId, name, hexColor }));
const ANIMATIONS = { 48: 'climb', 50: 'fall', 51: 'idle', 52: 'jump', 53: 'run', 54: 'swim', 55: 'walk' };
const COLOR_PARTS = ['head', 'torso', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'];
const MAX_WORN = 40;
const MAX_OUTFITS = 100;

export const AVATAR_RULES = {
  playerAvatarTypes: ['R6', 'R15'],
  scales: {
    height: { min: 0.9, max: 1.05, increment: 0.01 },
    width: { min: 0.7, max: 1, increment: 0.01 },
    head: { min: 0.95, max: 1, increment: 0.01 },
    proportion: { min: 0, max: 1, increment: 0.01 },
    bodyType: { min: 0, max: 1, increment: 0.01 },
  },
  wearableAssetTypes: Object.entries(ASSET_TYPES).map(([id, name]) => ({ maxNumber: LIMITS[id] ?? 1, id: Number(id), name })),
  accountAge: 0,
  minimumDeltaEBodyColorDifference: 11.4,
  bodyColorsPalette: BODY_COLORS,
  basicBodyColorsPalette: [
    [364, 'Dark taupe', '#5A4C42'], [217, 'Brown', '#7C5C46'], [359, 'Linen', '#AF9483'], [18, 'Nougat', '#CC8E69'], [125, 'Light orange', '#EAB892'],
    [361, 'Dirt brown', '#564236'], [192, 'Reddish brown', '#694028'], [351, 'Cork', '#BC9B5D'], [352, 'Burlap', '#C7AC78'], [5, 'Brick yellow', '#D7C59A'],
    [153, 'Sand red', '#957977'], [1007, 'Dusty Rose', '#A34B4B'], [101, 'Medium red', '#DA867A'], [1025, 'Pastel orange', '#FFC9C9'], [330, 'Carnation pink', '#FF98DC'],
    [135, 'Sand blue', '#74869D'], [305, 'Steel blue', '#527CAE'], [11, 'Pastel Blue', '#80BBDC'], [1026, 'Pastel violet', '#B1A7FF'], [321, 'Lilac', '#A75E9B'],
    [107, 'Bright bluish green', '#008F9C'], [310, 'Shamrock', '#5B9A4C'], [317, 'Moss', '#7C9C6B'], [29, 'Medium green', '#A1C48C'], [105, 'Br. yellowish orange', '#E29B40'],
    [24, 'Bright yellow', '#F5CD30'], [334, 'Daisy orange', '#F8D96D'], [199, 'Dark stone grey', '#635F62'], [1002, 'Mid gray', '#CDCDCD'], [1001, 'Institutional white', '#F8F8F8'],
    [23, 'Bright blue', '#0D69AC'], [119, 'Br. yellowish green', '#A4BD47'], [21, 'Bright red', '#C4281C'], [26, 'Black', '#1B2A35'], [194, 'Medium stone grey', '#A3A2A5'],
  ].map(([brickColorId, name, hexColor]) => ({ brickColorId, name, hexColor })),
};

const PALETTE = new Set([...BODY_COLORS, ...AVATAR_RULES.basicBodyColorsPalette].map((c) => c.brickColorId));

const DEFAULT = {
  type: 'R15',
  colors: { head: 24, torso: 23, rightArm: 24, leftArm: 24, rightLeg: 119, leftLeg: 119 },
  scales: { height: 1, width: 1, head: 1, proportion: 0, bodyType: 0 },
  assets: [],
};

const listColors = (a) => Object.fromEntries(COLOR_PARTS.map((p) => [`${p}ColorId`, a.colors[p]]));
const listAssets = (a) => a.assets.map((x) => ({ id: x.id, name: x.name, assetType: { id: x.type, name: ASSET_TYPES[x.type] }, currentVersionId: x.id }));
const depthOf = (width) => Math.round((0.5 + width / 2) * 100) / 100;

export function createCatalogInfo({ own = () => undefined, db, faces = [], fetchImpl = fetch, retries = 5, delay = 1000 }) {
  db.exec('CREATE TABLE IF NOT EXISTS catalog_info (kind TEXT NOT NULL, id INTEGER NOT NULL, info TEXT NOT NULL, PRIMARY KEY (kind, id))');
  const faceByName = new Map(faces.map((f) => [f.name, f]));
  const find = db.prepare('SELECT info FROM catalog_info WHERE kind = ? AND id = ?');
  const save = db.prepare('INSERT OR REPLACE INTO catalog_info (kind, id, info) VALUES (?, ?, ?)');

  async function cached(kind, id, url, convert) {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const row = find.get(kind, id);
    if (row) return JSON.parse(row.info);
    let info = null;
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        if (r.ok) info = convert(await r.json());
        else await r.body?.cancel();
        if (r.ok || (r.status !== 429 && r.status < 500)) break;
      } catch {
        info = null;
      }
      if (attempt + 1 < retries) await new Promise((done) => setTimeout(done, delay * 2 ** attempt));
    }
    if (info) save.run(kind, id, JSON.stringify(info));
    return info;
  }

  return {
    asset: async (id) => {
      const mine = own(id);
      if (mine !== undefined) return mine;
      return cached('asset2018', id, `https://economy.roblox.com/v2/assets/${id}/details`, (d) => ({ id, name: String(d.Name ?? ''), type: Number(d.AssetTypeId) }));
    },
    put: (kind, id, value) => save.run(`${kind}2018`, id, JSON.stringify(value)),
    bundle: (id) =>
      cached('bundle2018', id, `https://catalog.roblox.com/v1/bundles/${id}/details`, (d) => ({
        id,
        name: String(d.name ?? ''),
        kind: String(d.bundleType ?? ''),
        items: (d.items ?? [])
          .filter((i) => i.type === 'Asset')
          .map((i) => ({ id: i.id, name: String(i.name ?? ''), type: i.assetType }))
          .map((i) => (i.type === MODERN_HEAD && faceByName.get(i.name.replace(/ - Head$/, ''))) || i)
          .filter((i) => ASSET_TYPES[i.type]),
      })),
  };
}

export function createAvatars({ db, info }) {
  db.exec('CREATE TABLE IF NOT EXISTS avatars (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, avatar TEXT NOT NULL)');
  const find = db.prepare('SELECT avatar FROM avatars WHERE user_id = ?');
  db.exec('CREATE TABLE IF NOT EXISTS outfits (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, avatar TEXT NOT NULL)');
  const outfitList = db.prepare('SELECT id, name FROM outfits WHERE user_id = ? ORDER BY id DESC');
  const outfitById = db.prepare('SELECT user_id, name, avatar FROM outfits WHERE id = ?');
  const addOutfit = db.prepare('INSERT INTO outfits (user_id, name, avatar) VALUES (?, ?, ?)');
  const dropOutfit = db.prepare('DELETE FROM outfits WHERE id = ? AND user_id = ?');
  const renameOutfit = db.prepare('UPDATE outfits SET name = ? WHERE id = ? AND user_id = ?');
  const replaceOutfit = db.prepare('UPDATE outfits SET avatar = ? WHERE id = ? AND user_id = ?');
  const save = db.prepare('INSERT INTO avatars (user_id, avatar) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET avatar = excluded.avatar');

  function read(text) {
    const base = structuredClone(DEFAULT);
    let saved;
    try {
      saved = JSON.parse(text);
    } catch {
      return base;
    }
    if (!saved || typeof saved !== 'object') return base;
    const assets = Array.isArray(saved.assets) ? saved.assets : base.assets;
    return {
      ...base,
      ...saved,
      type: saved.type === 'R6' || saved.type === 'R15' ? saved.type : base.type,
      colors: { ...base.colors, ...saved.colors },
      scales: { ...base.scales, ...saved.scales },
      assets: assets.filter((a) => Number.isSafeInteger(a?.id) && ASSET_TYPES[a.type]),
    };
  }

  function get(userId) {
    const row = find.get(userId);
    return row ? read(row.avatar) : structuredClone(DEFAULT);
  }

  function update(userId, change) {
    const avatar = get(userId);
    change(avatar);
    save.run(userId, JSON.stringify(avatar));
    return avatar;
  }

  function add(avatar, items) {
    for (const item of items) {
      avatar.assets = avatar.assets.filter((a) => a.id !== item.id);
      const limit = LIMITS[item.type] ?? 1;
      const same = avatar.assets.filter((a) => a.type === item.type);
      for (const old of same.slice(0, Math.max(0, same.length - limit + 1))) avatar.assets.splice(avatar.assets.indexOf(old), 1);
      avatar.assets.push({ id: item.id, name: item.name, type: item.type });
    }
  }

  let allowed = () => true;

  async function lookup(userId, ids) {
    const found = await Promise.all(ids.map((id) => info.asset(id)));
    return found.filter((a) => a && ASSET_TYPES[a.type] && allowed(userId, a));
  }

  const avatars = {
    get,
    restrict(check) {
      allowed = check;
    },
    async wear(userId, id) {
      const items = await lookup(userId, [id]);
      if (!items.length) return false;
      update(userId, (a) => add(a, items));
      return true;
    },
    async wearBundle(userId, id) {
      const bundle = await info.bundle(id);
      if (!bundle?.items.length || !allowed(userId, { kind: 'bundle', id })) return false;
      update(userId, (a) => add(a, bundle.items));
      return true;
    },
    remove(userId, id) {
      update(userId, (a) => {
        a.assets = a.assets.filter((x) => x.id !== id);
      });
      return true;
    },
    async setWearing(userId, ids) {
      if (!Array.isArray(ids) || ids.length > MAX_WORN || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) return null;
      const items = await lookup(userId, [...new Set(ids)]);
      update(userId, (a) => {
        a.assets = [];
        add(a, items);
      });
      return ids.filter((id) => !items.some((i) => i.id === id));
    },
    setType(userId, type) {
      if (type !== 'R6' && type !== 'R15') return false;
      update(userId, (a) => {
        a.type = type;
      });
      return true;
    },
    setColors(userId, colors) {
      const next = {};
      for (const part of COLOR_PARTS) {
        const id = colors?.[`${part}ColorId`];
        if (!PALETTE.has(id)) return false;
        next[part] = id;
      }
      update(userId, (a) => {
        a.colors = next;
      });
      return true;
    },
    setScales(userId, scales) {
      const current = get(userId).scales;
      const next = {};
      for (const [name, rule] of Object.entries(AVATAR_RULES.scales)) {
        const v = scales?.[name] ?? current[name];
        if (typeof v !== 'number' || !Number.isFinite(v)) return false;
        next[name] = Math.min(rule.max, Math.max(rule.min, Math.round(v * 100) / 100));
      }
      update(userId, (a) => {
        a.scales = next;
      });
      return true;
    },
    describe(userId) {
      const a = get(userId);
      return {
        scales: { ...a.scales, depth: depthOf(a.scales.width) },
        playerAvatarType: a.type,
        bodyColors: listColors(a),
        assets: listAssets(a),
        defaultShirtApplied: false,
        defaultPantsApplied: false,
        emotes: [],
      };
    },
    outfits: (userId) => outfitList.all(userId).map((o) => ({ id: Number(o.id), name: o.name, isEditable: true })),
    createOutfit(userId, name) {
      const text = String(name ?? '').trim();
      if (!text || text.length > 25 || outfitList.all(userId).length >= MAX_OUTFITS) return false;
      addOutfit.run(userId, text, JSON.stringify(get(userId)));
      return true;
    },
    ownsOutfit: (userId, id) => outfitById.get(id)?.user_id === userId,
    renameOutfit(userId, id, name) {
      const text = String(name ?? '').trim();
      return Boolean(text) && text.length <= 25 && renameOutfit.run(text, id, userId).changes > 0;
    },
    replaceOutfit: (userId, id) => replaceOutfit.run(JSON.stringify(get(userId)), id, userId).changes > 0,
    describeOutfit(id) {
      const row = outfitById.get(id);
      if (!row) return null;
      const a = read(row.avatar);
      return { id, name: row.name, assets: listAssets(a), bodyColors: listColors(a), isEditable: true };
    },
    wearOutfit(userId, id) {
      const row = outfitById.get(id);
      if (row?.user_id !== userId) return false;
      const saved = read(row.avatar);
      save.run(userId, JSON.stringify({ ...saved, assets: saved.assets.filter((a) => allowed(userId, a)) }));
      return true;
    },
    deleteOutfit: (userId, id) => dropOutfit.run(id, userId).changes > 0,
    outfitForGame(id) {
      const row = outfitById.get(id);
      return row ? avatars.forGame(row.user_id, 'PlayerChoice', read(row.avatar)) : null;
    },
    forGame(userId, universeType = 'PlayerChoice', a = get(userId)) {
      const resolved = universeType === 'MorphToR6' ? 'R6' : universeType === 'MorphToR15' ? 'R15' : a.type;
      const depth = depthOf(a.scales.width);
      const animations = Object.fromEntries(a.assets.filter((x) => ANIMATIONS[x.type]).map((x) => [ANIMATIONS[x.type], x.id]));
      const gear = a.assets.filter((x) => x.type === GEAR).map((x) => x.id);
      const worn = a.assets.filter((x) => x.type !== GEAR && !ASSET_TYPES[x.type].endsWith('Animation'));
      const legacy = Object.fromEntries(COLOR_PARTS.map((p) => [`${p[0].toUpperCase()}${p.slice(1)}Color`, a.colors[p]]));
      const modern = Object.fromEntries(COLOR_PARTS.map((p) => [`${p}ColorId`, a.colors[p]]));
      return {
        resolvedAvatarType: resolved,
        accessoryVersionIds: worn.map((x) => x.id),
        equippedGearVersionIds: gear,
        backpackGearVersionIds: gear,
        assetAndAssetTypeIds: worn.map((x) => ({ assetId: x.id, assetTypeId: x.type })),
        bodyColors: { ...legacy, ...modern },
        animations: resolved === 'R15' ? Object.fromEntries(Object.entries(animations).map(([k, v]) => [`${k[0].toUpperCase()}${k.slice(1)}`, v])) : {},
        animationAssetIds: resolved === 'R15' ? animations : {},
        scales: {
          Height: a.scales.height, Width: a.scales.width, Head: a.scales.head, Depth: depth, Proportion: a.scales.proportion, BodyType: a.scales.bodyType,
          height: a.scales.height, width: a.scales.width, head: a.scales.head, depth, proportion: a.scales.proportion, bodyType: a.scales.bodyType,
        },
      };
    },
  };
  return avatars;
}

export function createAvatarRoutes({ avatars, info, json, readBody, session, csrfOk, userExists, recent }) {
  const fail = (res, status, message) => json(res, status, { errors: [{ code: status === 404 ? 4 : 1, message }] });
  const refuse = (res, code, message) => json(res, 400, { errors: [{ code, message }] });
  const done = (res, ok, message = 'The request is not valid.') => (ok ? json(res, 200, { success: true }) : fail(res, 400, message));

  return async function handle(req, res, url) {
    const p = url.pathname.replace(/\/+$/, '').toLowerCase();
    if (req.method === 'GET') {
      if (p === '/v1/avatar-rules') return json(res, 200, AVATAR_RULES);
      const other = /^\/v1\/users\/(\d+)\/(avatar|currently-wearing)$/.exec(p);
      if (other) {
        const id = Number(other[1]);
        if (!userExists(id)) return fail(res, 404, 'The specified user does not exist!');
        const described = avatars.describe(id);
        return json(res, 200, other[2] === 'avatar' ? described : { assetIds: described.assets.map((a) => a.id) });
      }
      const bundle = /^\/v1\/bundles\/(\d+)$/.exec(p);
      if (bundle) {
        const found = await info.bundle(Number(bundle[1]));
        return found ? json(res, 200, found) : fail(res, 404, 'The bundle does not exist.');
      }
    }
    const outfitsOf = /^\/v1\/users\/(\d+)\/outfits$/.exec(p);
    if (outfitsOf && req.method === 'GET') {
      const size = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get('itemsPerPage')) || 25)));
      const current = wholeFrom(url.searchParams.get('page'), 1);
      const list = avatars.outfits(Number(outfitsOf[1]));
      return json(res, 200, { filteredCount: 0, data: list.slice((current - 1) * size, current * size), total: list.length });
    }
    const saved = /^\/v1\/outfits\/(\d+)(?:\/(details|wear|delete|update))?$/.exec(p);
    if (saved?.[2] === 'details' && req.method === 'GET') {
      const found = avatars.describeOutfit(Number(saved[1]));
      return found ? json(res, 200, found) : refuse(res, 1, 'The specified userOutfit does not exist!');
    }
    const recentKind = /^\/v1\/recent-items\/([a-z]+)\/list$/i.exec(url.pathname);
    if (p !== '/v1/avatar' && !p.startsWith('/v1/avatar/') && !saved && !recentKind && p !== '/v1/outfits/create') return false;
    const user = session(req).user;
    if (!user) return fail(res, 401, 'Authorization has been denied for this request.');
    if (req.method === 'GET' && p === '/v1/avatar') return json(res, 200, avatars.describe(user.id));
    if (req.method === 'GET' && p === '/v1/avatar/metadata') {
      return json(res, 200, { enableDefaultClothingMessage: false, isAvatarScaleEmbeddedInTab: false, isBodyTypeScaleOutOfTab: true, scaleHeightIncrement: 0.05, scaleWidthIncrement: 0.05, scaleHeadIncrement: 0.05, scaleProportionIncrement: 0.05, scaleBodyTypeIncrement: 0.05, supportProportionAndBodyType: true, showDefaultClothingMessageOnPageLoad: false, areThreeDeeThumbsEnabled: false });
    }
    if (req.method === 'GET' && recentKind) return json(res, 200, { data: await recent(user.id, recentKind[1]), total: 0 });
    if (saved) {
      const id = Number(saved[1]);
      const edit = (req.method === 'PATCH' && !saved[2]) || (req.method === 'POST' && saved[2] === 'update');
      if (!edit && !(req.method === 'POST' && ['wear', 'delete'].includes(saved[2]))) return false;
      if (!csrfOk(req, res)) return;
      if (!avatars.ownsOutfit(user.id, id)) return refuse(res, 1, 'The specified userOutfit does not exist!');
      if (saved[2] === 'wear') return json(res, 200, { success: avatars.wearOutfit(user.id, id), invalidAssets: [], invalidAssetIds: [] });
      if (saved[2] === 'delete') return done(res, avatars.deleteOutfit(user.id, id));
      const change = (await readBody(req)) ?? {};
      if (change.name !== undefined && !avatars.renameOutfit(user.id, id, change.name)) return refuse(res, 4, 'The name is not valid.');
      if (change.assetIds !== undefined || change.bodyColors !== undefined) avatars.replaceOutfit(user.id, id);
      return json(res, 200, { id, name: avatars.describeOutfit(id).name, isEditable: true });
    }
    if (req.method !== 'POST') return false;
    if (!csrfOk(req, res)) return;
    const item = /^\/v1\/avatar\/(assets|bundles)\/(\d+)\/(wear|remove)$/.exec(p);
    if (item) {
      const id = Number(item[2]);
      if (item[3] === 'remove') return item[1] === 'assets' ? done(res, avatars.remove(user.id, id)) : false;
      if (item[1] === 'assets' && id > PACKAGE_BASE) return done(res, await avatars.wearBundle(user.id, id - PACKAGE_BASE), 'This item cannot be worn.');
      return done(res, item[1] === 'assets' ? await avatars.wear(user.id, id) : await avatars.wearBundle(user.id, id), 'This item cannot be worn.');
    }
    if (p === '/v1/avatar/redraw-thumbnail') return json(res, 200, {});
    let data;
    try {
      data = JSON.parse((await readBody(req, 65536, true)) || '{}');
    } catch {
      return fail(res, 400, 'The request is not valid.');
    }
    if (p === '/v1/outfits/create') {
      if (avatars.outfits(user.id).length >= MAX_OUTFITS) return refuse(res, 1, 'Maximum number of outfits reached');
      return avatars.createOutfit(user.id, data.name) ? json(res, 200, avatars.outfits(user.id)[0]) : refuse(res, 4, 'The name is not valid.');
    }
    if (p === '/v1/avatar/set-player-avatar-type') return done(res, avatars.setType(user.id, data.playerAvatarType));
    if (p === '/v1/avatar/set-body-colors') return done(res, avatars.setColors(user.id, data));
    if (p === '/v1/avatar/set-scales') return done(res, avatars.setScales(user.id, data));
    if (p === '/v1/avatar/set-wearing-assets') {
      const invalid = await avatars.setWearing(user.id, data.assetIds);
      return invalid ? json(res, 200, { invalidAssetIds: invalid, success: true }) : fail(res, 400, 'The request is not valid.');
    }
    return false;
  };
}
