import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from './templates.js';

const PLACE_LIMIT = 200;
const PLACE_MAX = 64 * 1024 * 1024;
const PICTURE_MAX = 4 * 1024 * 1024;
const BINARY = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const AVATAR_TYPES = ['PlayerChoice', 'MorphToR6', 'MorphToR15'];
const BASEPLATE = `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" version="4">
<Item class="Workspace" referent="RBX0"><Properties><string name="Name">Workspace</string></Properties>
<Item class="Part" referent="RBX1"><Properties><string name="Name">Baseplate</string><bool name="Anchored">true</bool><bool name="Locked">true</bool><int name="BrickColor">199</int><CoordinateFrame name="CFrame"><X>0</X><Y>-10</Y><Z>0</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame><token name="TopSurface">3</token><Vector3 name="size"><X>512</X><Y>20</Y><Z>512</Z></Vector3></Properties></Item>
<Item class="SpawnLocation" referent="RBX2"><Properties><string name="Name">SpawnLocation</string><bool name="Anchored">true</bool><int name="BrickColor">194</int><CoordinateFrame name="CFrame"><X>0</X><Y>0.5</Y><Z>0</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame><Vector3 name="size"><X>12</X><Y>1</Y><Z>12</Z></Vector3></Properties></Item>
</Item></roblox>
`;

export function placeKind(data) {
  if (data.length > 32 && data.subarray(0, BINARY.length).equals(BINARY)) return 'rbxl';
  const text = data.subarray(0, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*\?>\s*)?<roblox[\s>]/.test(text) && data.subarray(-64).toString('utf8').trimEnd().endsWith('</roblox>')) return 'rbxlx';
  return null;
}

export async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export function createPlaces({ dir, games }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id, ext) => path.join(dir, `${id}.${ext}`);
  const clean = (text, max) => String(text ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
  const read = (id) => {
    try {
      return JSON.parse(fs.readFileSync(file(id, 'json'), 'utf8'));
    } catch {
      return {};
    }
  };

  return {
    owned: (userId, id) => {
      const g = games.game(id);
      return g && g.creatorId === userId ? g : null;
    },
    create(user, { name, description = '', avatarType = 'PlayerChoice' }) {
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: 'Your place needs a name.' };
      if (games.createdBy(user.id).length >= PLACE_LIMIT) return { error: `You can have up to ${PLACE_LIMIT} places.` };
      const used = fs.readdirSync(dir).map((n) => Number(/^(\d+)\./.exec(n)?.[1] ?? 0));
      const id = Math.max(0, ...used) + 1;
      writeAtomic(file(id, 'json'), JSON.stringify({ name: title, description: clean(description, 1000), avatarType: AVATAR_TYPES.includes(avatarType) ? avatarType : 'PlayerChoice', creatorId: user.id, creatorName: user.username }));
      writeAtomic(file(id, 'rbxlx'), BASEPLATE);
      return { id };
    },
    configure(id, { name, description, avatarType }) {
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: 'Your place needs a name.' };
      const meta = { ...read(id), name: title, description: clean(description, 1000) };
      if (AVATAR_TYPES.includes(avatarType)) meta.avatarType = avatarType;
      writeAtomic(file(id, 'json'), JSON.stringify(meta));
      return { id };
    },
    upload(id, data) {
      const kind = placeKind(data);
      if (!kind) return { error: 'This is not a Roblox place file (.rbxl or .rbxlx).' };
      writeAtomic(file(id, kind), data);
      fs.rmSync(file(id, kind === 'rbxl' ? 'rbxlx' : 'rbxl'), { force: true });
      return { id };
    },
    picture(id, data) {
      if (!data.length) {
        fs.rmSync(file(id, 'png'), { force: true });
        return { id };
      }
      if (!data.subarray(0, PNG.length).equals(PNG)) return { error: 'Pictures must be PNG files.' };
      writeAtomic(file(id, 'png'), data);
      return { id };
    },
  };
}

export function createCreatorPages({ places, games, gameServers, page, json, html, csrfOk, form, version, css, placeImage }) {
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC' });
  const count = (n) => Number(n).toLocaleString('en-US');
  const types = { PlayerChoice: 'Player Choice', MorphToR6: 'R6', MorphToR15: 'R15' };
  const script = `<script src=/pages/forms.js?v=${version} defer></script>`;
  const fields = (g) => `<div class=form-group><label class=text-label for=place-name>Name</label><input id=place-name name=name class="form-control input-field" maxlength=50 required value="${escapeHtml(g.name ?? '')}"></div>
<div class=form-group><label class=text-label for=place-description>Description</label><textarea id=place-description name=description class="form-control input-field" rows=6 maxlength=1000>${escapeHtml(g.description ?? '')}</textarea></div>
<div class=form-group><label class=text-label for=place-avatar>Avatar Type</label><select id=place-avatar name=avatarType class="form-control input-field">${Object.entries(types).map(([v, t]) => `<option value=${v}${g.avatarType === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>`;

  function develop(req, user) {
    const list = games.createdBy(user.id).sort((a, b) => b.updated - a.updated);
    const rows = list.map((g) => `<table class=item-table data-item-id=${g.id} data-type=game><tr><td class=image-col><a href="/games/${g.id}/${g.slug}" class=game-image><img alt="${escapeHtml(g.name)}" src="${escapeHtml(placeImage(g.id, 69, 69))}"></a></td>
<td class=name-col><a class=title href="/games/${g.id}/${g.slug}">${escapeHtml(g.name)}</a><table class=details-table><tr><td class=item-date><span>Updated:</span> ${day(g.updated)}</td></tr></table></td>
<td class=stats-col-games><div class=totals-label>Total Visitors: <span>${count(g.visits)}</span></div><div class=totals-label>Playing: <span>${count(g.players)}</span></div></td>
<td class=edit-col><a class="btn-control btn-control-large" href="/places/${g.id}/update">Edit</a></td></tr></table><div class=separator></div>`).join('');
    const content = `<link rel=stylesheet href=/pages/extra.css?v=${version}><div class=creator-page><h1>Develop</h1><div id=MyCreationsTab class=tab-active><div class=BuildPageContent><table id=build-page><tr><td class="menu-area divider-right"><a href=/develop class="tab-item tab-item-selected">Places</a><a href=/catalog class=tab-item>Catalog</a></td>
<td class=content-area><table class=section-header><tr><td class=content-title><h2 class=header-text>Places</h2></td><td class=header-action><a class="btn-primary-md" href=/places/create>Create New Place</a></td></tr></table><div class="items-container games-container">${rows || '<p class=empty-note>You have not created any places yet.</p>'}</div></td></tr></table></div></div></div>`;
    return page(req, user, { title: 'Develop', pageName: 'Develop', path: '/develop', pageCss: css }, content);
  }

  function create(req, user) {
    return page(req, user, { title: 'Create a Place', pageName: 'Develop', path: '/places/create' }, `<link rel=stylesheet href=/pages/extra.css?v=${version}><div class="row page-content narrow-page"><h1>Create a Place</h1><form class="section-content" data-post=/places/create>
${fields({ name: `${user.username}'s Place` })}
<div class=form-group><label class=text-label for=place-file>Place file</label><input id=place-file type=file accept=.rbxl,.rbxlx data-upload=file><p class=text-footer>Leave this empty to start with a baseplate.</p></div>
<p class="text-error form-message" role=alert></p><button type=submit class=btn-primary-md>Create Place</button> <a class=btn-control-md href=/develop>Cancel</a></form></div>${script}`);
  }

  function update(req, user, g) {
    return page(req, user, { title: `Configure ${g.name}`, pageName: 'Develop', path: `/places/${g.id}/update` }, `<link rel=stylesheet href=/pages/extra.css?v=${version}><div class="row page-content narrow-page"><h1>Configure Place</h1><p><a class=text-link href="/games/${g.id}/${g.slug}">Back to ${escapeHtml(g.name)}</a></p>
<form class="section-content" data-post=/places/${g.id}/update><h3>Basic Settings</h3>${fields(g)}<p class="text-error form-message" role=alert></p><button type=submit class=btn-primary-md>Save</button></form>
<form class="section-content" data-upload-to=/places/${g.id}/file><h3>Place File</h3><div class=form-group><input type=file accept=.rbxl,.rbxlx required aria-label="Place file"></div><p class=text-footer>Servers that are already running keep the old version until they close.</p><p class="text-error form-message" role=alert></p><button type=submit class=btn-primary-md>Upload</button></form>
<form class="section-content" data-upload-to=/places/${g.id}/picture><h3>Picture</h3><img class=place-picture alt="" src="${escapeHtml(placeImage(g.id, 576, 324))}"><div class=form-group><input type=file accept=image/png required aria-label="Picture"></div><p class="text-error form-message" role=alert></p><button type=submit class=btn-primary-md>Upload Picture</button></form>
<form class="section-content" data-post=/places/${g.id}/shutdown><h3>Servers</h3><p>${count(g.players)} playing now.</p><p class="text-error form-message" role=alert></p><button type=submit class=btn-alert-md>Shut Down All Servers</button></form></div>${script}`);
  }

  return async function handle(req, res, lower, user) {
    const place = /^\/places\/(\d+)\/(update|file|picture|shutdown)$/.exec(lower);
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/develop') return html(res, 200, develop(req, user)), true;
      if (lower === '/places/create') return html(res, 200, create(req, user)), true;
      const g = place?.[2] === 'update' && places.owned(user.id, Number(place[1]));
      if (g) return html(res, 200, update(req, user, g)), true;
      return false;
    }
    if (req.method !== 'POST' || !(place || lower === '/places/create')) return false;
    if (!csrfOk(req, res)) return true;
    if (lower === '/places/create') {
      const f = await form(req);
      const made = places.create(user, { name: f.get('name'), description: f.get('description'), avatarType: f.get('avatartype') });
      json(res, made.error ? 400 : 200, made.error ? { success: false, message: made.error } : { success: true, id: made.id, upload: `/places/${made.id}/file`, next: `/places/${made.id}/update` });
      return true;
    }
    const g = places.owned(user.id, Number(place[1]));
    if (!g) return json(res, 403, { success: false, message: 'You cannot change this place.' }), true;
    let result;
    if (place[2] === 'update') {
      const f = await form(req);
      result = places.configure(g.id, { name: f.get('name'), description: f.get('description'), avatarType: f.get('avatartype') });
    } else if (place[2] === 'shutdown') {
      await gameServers.shutdown(g.id);
      result = { id: g.id };
    } else result = place[2] === 'file' ? places.upload(g.id, await readRaw(req, PLACE_MAX)) : places.picture(g.id, await readRaw(req, PICTURE_MAX));
    json(res, result.error ? 400 : 200, result.error ? { success: false, message: result.error } : { success: true, message: place[2] === 'shutdown' ? 'All servers were shut down.' : 'Saved.' });
    return true;
  };
}

