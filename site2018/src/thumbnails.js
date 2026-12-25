import { PACKAGE_BASE } from './avatar.js';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OUTFIT_USER_BASE } from './avatar.js';
import { placeFile } from './baseplate.js';
import { MANNEQUIN_USER } from './mannequin.js';
import { createModels } from './models.js';
import { resizePng, shrinkPng } from './png.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const MAX_WAITING = 200;
const MAX_IMAGE = 8 * 1024 * 1024;
const AVATAR_SIZES = [48, 60, 75, 100, 110, 150, 180, 250, 352, 420];
const SMOOTHING = 4;
const BATCH_SIZE = 100;
const BATCH_TRIES = 5;
const PLACE_SIZES = [[256, 256], [768, 432]];
const ASSET_SIZES = [[30, 30], [42, 42], [50, 50], [75, 75], [110, 110], [150, 150], [250, 250], [420, 420], [700, 700]];

const ITEM_SIZES = [30, 42, 50, 75, 110, 150, 250, 420];
const LARGEST = 420;
const FITTED = 300;
const MANNEQUIN = 1785197;
const RETRY = 5 * 60 * 1000;
const NEWER = 2800000000;
const ITEM_SCRIPTS = { 8: 'Hat', 11: 'Shirt', 12: 'Pants', 17: 'Head', 18: 'Decal', 19: 'Gear', 41: 'Hat', 42: 'Hat', 43: 'Hat', 44: 'Hat', 45: 'Hat', 46: 'Hat', 47: 'Hat', 48: 'AvatarAnimation', 50: 'AvatarAnimation', 51: 'AvatarAnimation', 52: 'AvatarAnimation', 53: 'AvatarAnimation', 54: 'AvatarAnimation', 55: 'AvatarAnimation' };

export const hasModel = (item) => item.kind === 'bundle' || (Object.hasOwn(ITEM_SCRIPTS, item.type) && ITEM_SCRIPTS[item.type] !== 'Decal');

export const isAnimation = (item) => item.kind !== 'bundle' && ITEM_SCRIPTS[item.type] === 'AvatarAnimation';

export function nearest(sizes, wanted) {
  return sizes.find((s) => s >= wanted) ?? sizes.at(-1);
}

export function thumbnailJob({ type, placeId = 0, userId = 0, domain, args }) {
  return JSON.stringify({
    Mode: 'Thumbnail',
    Settings: { Type: type, PlaceId: placeId, UserId: userId, BaseUrl: domain, MatchmakingContextId: 1, Arguments: args },
    Arguments: { MachineAddress: '127.0.0.1' },
  });
}

export function createThumbnails({ missing = () => 0, assetFile = async () => null, dir, rcc, avatars, domain, apiOrigin, wwwOrigin, placesDir, fetchImpl = fetch, batchDelay = 500, log = () => {} }) {
  const inflight = new Map();
  const models = createModels({ dir: path.join(dir, 'models') });
  const mannequin = `${apiOrigin}/v1.1/avatar-fetch/?placeId=0&userId=${MANNEQUIN_USER}`;
  let tail = Promise.resolve();
  let waiting = 0;

  function queued(work) {
    if (waiting >= MAX_WAITING) return Promise.resolve(null);
    waiting++;
    const result = tail.then(work).finally(() => waiting--);
    tail = result.catch(() => null);
    return result;
  }

  async function cached(name, make) {
    const file = path.join(dir, name);
    try {
      return fs.readFileSync(file);
    } catch {
      if (inflight.has(name)) return inflight.get(name);
    }
    const work = (async () => {
      const before = missing();
      const image = await make();
      if (!image || image.length > MAX_IMAGE || !image.subarray(0, 4).equals(PNG)) return null;
      if (missing() !== before) return image;
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, image);
      fs.renameSync(tmp, file);
      return image;
    })()
      .catch((err) => {
        log(`thumbnail ${name}: ${err.message}`);
        return null;
      })
      .finally(() => inflight.delete(name));
    inflight.set(name, work);
    return work;
  }

  async function render(type, args, userId, placeId = 0) {
    const value = /<ns1:value>([A-Za-z0-9+/=\s]{100,})<\/ns1:value>/.exec(await run(type, args, userId, placeId))?.[1];
    return value ? Buffer.from(value, 'base64') : null;
  }

  async function smooth(type, start, size, rest, userId) {
    const big = await render(type, [...start, size * SMOOTHING, size * SMOOTHING, ...rest], userId);
    return big && shrinkPng(big, SMOOTHING);
  }

  function model(name, type, args, userId, store = models.store) {
    const known = models.read(name);
    if (known || !rcc) return Promise.resolve(known);
    if (inflight.has(name)) return inflight.get(name);
    const work = queued(async () => store(name, await run(type, args, userId, 0)))
      .catch((err) => {
        log(`model ${name}: ${err.message}`);
        return null;
      })
      .finally(() => inflight.delete(name));
    inflight.set(name, work);
    return work;
  }

  let lost = 0;
  let stalled = 0;

  async function run(type, args, userId, placeId) {
    const id = `thumbnail-${randomUUID()}`;
    try {
      return await rcc.batchJob({ id, expiration: 60, name: id, args: [], script: thumbnailJob({ type, userId, placeId, domain, args }) });
    } catch (err) {
      if (/ECONN|hang up/.test(err.message)) lost = Date.now();
      if (/timed out/.test(err.message)) stalled = Date.now();
      throw err;
    } finally {
      await rcc.closeJob(id).catch(() => {});
    }
  }

  async function itemJob(item) {
    const base = `${wwwOrigin}/`;
    const file = (id) => `${base}asset/?id=${id}`;
    const type = ITEM_SCRIPTS[item.type];
    if (isAnimation(item)) return (await assetFile(item.id)) ? { type, args: (format, size) => [mannequin, base, format, size, size, file(item.id)] } : null;
    if (item.kind === 'bundle') {
      const all = item.items ?? [];
      const era = all.filter((id) => id < NEWER);
      const parts = era.length ? era : all;
      const held = await Promise.all(parts.map((id) => assetFile(id)));
      const urls = parts.filter((_, n) => held[n]).map(file).join(';');
      return urls ? { type: 'Package', args: (format, size) => [urls, base, format, size, size, file(MANNEQUIN), ''] } : null;
    }
    if (!type || !(await assetFile(item.id))) return null;
    return { type, args: (format, size) => [file(item.id), format, size, size, base, MANNEQUIN] };
  }

  const refused = new Map();
  const slow = new Set();

  function pause(name) {
    if (Date.now() - lost < 5000) return 5000;
    if (Date.now() - stalled >= 5000 || slow.has(name)) return RETRY;
    slow.add(name);
    return 5000;
  }

  const itemName = (item) => `${isAnimation(item) ? 'pose' : 'item'}-${item.kind}-${item.id}`;

  async function item(it, width) {
    if (!rcc) return null;
    const name = itemName(it);
    const size = nearest(ITEM_SIZES, width);
    if (Date.now() - (refused.get(name) ?? 0) < RETRY) return null;
    const whole = () => cached(`${name}-${LARGEST}.png`, async () => {
      const job = await itemJob(it);
      const flat = job?.type === 'Decal';
      const image = job && await queued(() => render(job.type, job.args('PNG', flat ? LARGEST : LARGEST * SMOOTHING), 0));
      return image && !flat ? shrinkPng(image, SMOOTHING) : image;
    });
    const image = await (size === LARGEST ? whole() : cached(`${name}-${size}.png`, async () => {
      const large = await whole();
      return large && resizePng(large, size);
    }));
    if (image) refused.delete(name);
    else refused.set(name, Date.now() - RETRY + pause(name));
    return image;
  }

  async function itemModel(it) {
    const name = itemName(it);
    const known = models.read(name);
    if (known || !rcc || !hasModel(it)) return known;
    const job = await itemJob(it);
    return job && model(name, job.type, job.args('OBJ', 352), 0);
  }

  async function animated(it) {
    const name = `moving-${it.id}`;
    const known = models.read(name);
    if (known || !rcc || !isAnimation(it) || !(await assetFile(it.id))) return known;
    return model(name, 'AnimationManifest', [`${wwwOrigin}/`, mannequin, `${wwwOrigin}/asset/?id=${it.id}`], 0, models.storeMoving);
  }

  let preparing = false;
  async function prepare(list) {
    if (preparing || !rcc) return;
    preparing = true;
    let misses = 0;
    for (const it of list) {
      if (fs.existsSync(path.join(dir, `${itemName(it)}-${LARGEST}.png`))) continue;
      while (waiting) await new Promise((r) => setTimeout(r, 200).unref());
      misses = (await item(it, 150)) ? 0 : misses + 1;
      if (misses >= 5) break;
    }
    preparing = false;
  }

  const batches = new Map();

  async function ask(kind, size, ids) {
    const address = kind === 'bundle' ? `https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${ids.join(',')}&size=${size}&format=Png` : `https://thumbnails.roblox.com/v1/assets?assetIds=${ids.join(',')}&size=${size}&format=Png`;
    const found = new Map();
    let left = ids;
    for (let attempt = 0; attempt < BATCH_TRIES && left.length; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, batchDelay * 2 ** attempt));
      const r = await fetchImpl(address, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) {
        await r.body?.cancel();
        if (r.status === 429 || r.status >= 500) continue;
        break;
      }
      for (const d of (await r.json()).data ?? []) if (d.state === 'Completed') found.set(d.targetId, new URL(d.imageUrl));
      else if (d.state !== 'Pending') found.set(d.targetId, null);
      left = ids.filter((id) => !found.has(id));
    }
    return found;
  }

  function lookup(kind, size, id) {
    const key = `${kind}:${size}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { ids: new Set() };
      batch.result = new Promise((r) => setTimeout(r, batchDelay / 10)).then(() => {
        if (batches.get(key) === batch) batches.delete(key);
        return ask(kind, size, [...batch.ids]);
      });
      batches.set(key, batch);
    }
    batch.ids.add(id);
    if (batch.ids.size >= BATCH_SIZE) batches.delete(key);
    return batch.result.then((found) => found.get(id) ?? null);
  }

  function hash(avatar) {
    return createHash('sha256').update(JSON.stringify(avatar)).digest('hex').slice(0, 24);
  }

  const look = (userId) => hash(avatars.forGame(userId));

  return {
    look, item, itemModel, animated, prepare,
    modelPart: models.partFile,
    avatarModel: (userId) => model(`figure2-${look(userId)}`, 'Avatar_R15_Action', [`${wwwOrigin}/`, `${apiOrigin}/v1.1/avatar-fetch/?placeId=0&userId=${userId}`, 'OBJ', 352, 352], userId),
    outfitLook: (id) => createHash('sha256').update(JSON.stringify(avatars.outfitForGame(id) ?? null)).digest('hex').slice(0, 12),
    outfit(id, width) {
      const avatar = rcc && avatars.outfitForGame(id);
      if (!avatar) return Promise.resolve(null);
      const size = nearest(AVATAR_SIZES, width);
      return cached(`body-${hash(avatar)}-${size}-s2.png`, () => queued(() => smooth('Avatar_R15_Action', [`${wwwOrigin}/`, `${apiOrigin}/v1.1/avatar-fetch/?placeId=0&userId=${OUTFIT_USER_BASE + id}`, 'PNG'], size, [], 0)));
    },
    avatar(userId, width, headshot = false) {
      if (!rcc) return Promise.resolve(null);
      const size = nearest(AVATAR_SIZES, width);
      const kind = headshot ? 'head' : 'body';
      return cached(`${kind}-${look(userId)}-${size}-s2.png`, () =>
        queued(() => {
          const url = `${apiOrigin}/v1.1/avatar-fetch/?placeId=0&userId=${userId}`;
          return headshot
            ? smooth('Closeup', [`${wwwOrigin}/`, url, 'PNG'], size, [true, 30, 100, 0, 0], userId)
            : smooth('Avatar_R15_Action', [`${wwwOrigin}/`, url, 'PNG'], size, [], userId);
        }),
      );
    },
    async place(id, width = 256, height = width) {
      try {
        return fs.readFileSync(path.join(placesDir, `${id}.png`));
      } catch {}
      const file = placeFile(placesDir, id);
      if (!rcc || !file) return null;
      const { mtimeMs } = fs.statSync(file);
      const [w, h] = width > height * 1.2 ? PLACE_SIZES[1] : PLACE_SIZES[0];
      return cached(`place-${id}-${Math.floor(mtimeMs)}-${w}-s3.png`, () => queued(() => render('Place', [`${apiOrigin.replace('//api.', '//assetgame.')}/asset/?id=${id}`, 'PNG', w, h, `${wwwOrigin}/`, id], 0, id)));
    },
    asset(id, width, bundle = false) {
      const [w, h] = ASSET_SIZES.find(([s]) => s >= width) ?? ASSET_SIZES.at(-1);
      return cached(`${bundle ? 'bundle' : 'asset'}-${id}-${w}.png`, async () => {
        const source = await lookup(bundle ? 'bundle' : 'asset', bundle ? (w >= 420 ? '420x420' : '150x150') : `${w}x${h}`, id);
        if (!source || source.protocol !== 'https:' || !source.hostname.endsWith('.rbxcdn.com')) return null;
        const image = await fetchImpl(source, { signal: AbortSignal.timeout(10000) });
        if (!image.ok) {
          await image.body?.cancel();
          return null;
        }
        return Buffer.from(await image.arrayBuffer());
      });
    },
  };
}

const AVATAR_ROUTE = /^\/(?:(avatar|headshot|bust)-thumbnail\/(json|image)|thumbs\/(avatar)\.ashx|thumbnail\/(avatar-headshots?|user-avatar))$/;
const fittedPictures = new Map();

function fitted(id, picture, width) {
  const size = nearest(ITEM_SIZES, width);
  const key = `${id}-${size}`;
  const known = fittedPictures.get(key);
  if (known?.from === picture.length) return known.image;
  const image = resizePng(picture, size);
  if (fittedPictures.size >= FITTED) fittedPictures.delete(fittedPictures.keys().next().value);
  fittedPictures.set(key, { from: picture.length, image });
  return image;
}

const ASSET_ROUTE = /^\/(?:asset-thumbnail\/(json|image)|thumbs\/(asset|gameicon)\.ashx)$/;

export function createThumbnailRoutes({ uploaded = () => false, animationOf = async () => null, itemOf = () => null, patience = 1500, held = () => false, picture = () => null, productPlace = () => 0, thumbnails, origin, placeholder, json, isPlace, userExists }) {
  const reply = (req, res, image, age, kind, width, height) => {
    const { body, type } = image ? { body: image, type: 'image/png' } : placeholder(req, kind, width, height);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': image ? `private, max-age=${age}` : 'no-store' });
    res.end(body);
  };

  async function poseOf(id) {
    const found = Number.isSafeInteger(id) && id > 0 ? await animationOf(id) : null;
    return found && isAnimation(found) ? found : null;
  }

  async function sendItem(res, send, kind, id, width) {
    const item = itemOf(kind, id) ?? (kind === 'asset' ? await poseOf(id) : null);
    const drawn = item && await Promise.race([thumbnails.item(item, width), new Promise((r) => setTimeout(r, item && isAnimation(item) ? patience * 10 : patience, null))]);
    if (drawn) return send(res, drawn);
    if ((item && isAnimation(item)) || (kind === 'asset' && uploaded(id))) return send(res, null, 0);
    return send(res, await thumbnails.asset(id, width, kind === 'bundle'), item ? 0 : 3600);
  }

  return async function handle(req, res, url) {
    if (req.method !== 'GET') return false;
    const p = url.pathname.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1').toLowerCase();
    const query = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
    const width = Math.min(1000, Math.max(1, Number(query.get('width') ?? query.get('x')) || 150));
    const height = Math.min(1000, Math.max(1, Number(query.get('height') ?? query.get('y')) || width));
    const send = (response, image, age = 3600, kind = 'asset') => reply(req, response, image, age, kind, width, height);
    if (p === '/outfit-thumbnail/image') {
      const id = Number(query.get('useroutfitid'));
      send(res, Number.isSafeInteger(id) ? await thumbnails.outfit(id, width) : null, 3600, 'avatar');
      return true;
    }
    if (p === '/bundle-thumbnail/image') {
      const id = Number(query.get('bundleid'));
      if (Number.isSafeInteger(id) && id > 0) await sendItem(res, send, 'bundle', id, width);
      else send(res, null);
      return true;
    }
    if (p === '/outfit-thumbnail/json') {
      const id = Number(query.get('useroutfitid')) || 0;
      json(res, 200, { Url: `${origin('www')}/outfit-thumbnail/image?userOutfitId=${id}&width=${width}&height=${width}&format=png&v=${thumbnails.outfitLook(id)}`, Final: true, SubstitutionType: 0 });
      return true;
    }
    if (p === '/thumbnail/user-avatar' && query.has('thumbnailformatid')) {
      const id = Number(query.get('userid'));
      if (!Number.isSafeInteger(id) || !userExists(id)) return false;
      const image = `${origin('www')}/avatar-thumbnail/image?userId=${id}&width=${width}&height=${width}&format=png&v=${thumbnails.look(id)}`;
      const body = `<span class="thumbnail-span" data-3d-url="/avatar-thumbnail-3d/json?userId=${id}" data-orig-retry-url="/avatar-thumbnail/json?userId=${id}&amp;width=${width}&amp;height=${width}&amp;format=png"><img alt="" class="" src="${image.replace(/&/g, '&amp;')}" /></span>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return true;
    }
    if (p === '/avatar-thumbnail-3d/json') {
      const id = Number(query.get('userid'));
      const model = Number.isSafeInteger(id) && userExists(id) ? await thumbnails.avatarModel(id) : null;
      json(res, 200, model ? { Url: `${origin('www')}/avatar-thumbnail-3d/model?userId=${id}&v=${thumbnails.look(id)}`, Final: true } : { Url: '', Final: false });
      return true;
    }
    if (p === '/avatar-thumbnail-3d/model') {
      const id = Number(query.get('userid'));
      const model = Number.isSafeInteger(id) && userExists(id) ? await thumbnails.avatarModel(id) : null;
      if (!model) return false;
      json(res, 200, model);
      return true;
    }
    const moving = /^\/asset-thumbnail-animated\/(json|model)$/.exec(p);
    if (moving) {
      const id = Number(query.get('assetid'));
      const item = Number.isSafeInteger(id) ? await animationOf(id) : null;
      const model = item && await thumbnails.animated(item);
      if (moving[1] === 'json') json(res, 200, model ? { Url: `${origin('www')}/asset-thumbnail-animated/model?assetId=${id}`, Final: true } : { Url: '', Final: false });
      else if (model) json(res, 200, model);
      else return false;
      return true;
    }
    const solid = /^\/(asset|bundle)-thumbnail-3d\/(json|model)$/.exec(p);
    if (solid) {
      const id = Number(query.get(`${solid[1]}id`));
      const item = Number.isSafeInteger(id) ? itemOf(solid[1], id) : null;
      const model = item && await thumbnails.itemModel(item);
      if (solid[2] === 'json') json(res, 200, model ? { Url: `${origin('www')}/${solid[1]}-thumbnail-3d/model?${solid[1]}Id=${id}`, Final: true } : { Url: '', Final: false });
      else if (model) json(res, 200, model);
      else return false;
      return true;
    }
    const avatar = query.has('userids') ? null : AVATAR_ROUTE.exec(p);
    if (avatar) {
      const userId = Number(query.get('userid'));
      const known = Number.isSafeInteger(userId) && userExists(userId);
      const head = avatar[1] === 'headshot' || avatar[1] === 'bust' || Boolean(avatar[4]?.startsWith('avatar-headshot'));
      if (avatar[2] === 'json' || avatar[4]) {
        const address = known ? `${origin('www')}/${head ? 'headshot' : 'avatar'}-thumbnail/image?userId=${userId}&width=${width}&height=${width}&format=png&v=${thumbnails.look(userId)}` : `${origin('www')}/images/webclient/placeholder.png`;
        json(res, 200, { Url: address, Final: true, SubstitutionType: 0 });
      } else send(res, known ? await thumbnails.avatar(userId, width, head) : null, 3600, head ? 'headshot' : 'avatar');
      return true;
    }
    const asset = ASSET_ROUTE.exec(p);
    if (!asset) return false;
    const id = Number(query.get('assetid') ?? query.get('aid') ?? query.get('id'));
    if (asset[1] === 'json') {
      json(res, 200, { Url: `${origin('www')}/asset-thumbnail/image?assetId=${Number.isSafeInteger(id) ? id : 0}&width=${width}&height=${Number(query.get('height')) || width}&format=png`, Final: true, SubstitutionType: 0 });
      return true;
    }
    if (Number.isSafeInteger(id) && held(req, res, id, width, height)) return true;
    const own = Number.isSafeInteger(id) ? picture(id) : null;
    if (own) send(res, fitted(id, own, width), 60);
    else if (!Number.isSafeInteger(id) || id <= 0) send(res, null);
    else if (productPlace(id)) send(res, await thumbnails.place(productPlace(id), width, width));
    else if (id > PACKAGE_BASE) send(res, await thumbnails.asset(id - PACKAGE_BASE, width, true));
    else if (isPlace(id)) send(res, await thumbnails.place(id, width, height), 60, 'game');
    else await sendItem(res, send, 'asset', id, width);
    return true;
  };
}
