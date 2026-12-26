import fs from 'node:fs';
import path from 'node:path';
import { baseplate } from './baseplate.js';
import { slug } from './games.js';
import { escapeHtml, render } from './templates.js';
import { cleaned } from './text.js';

const PLACE_LIMIT = 200;
const PLACE_MAX = 64 * 1024 * 1024;
const PICTURE_MAX = 4 * 1024 * 1024;
const BINARY = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const AVATAR_TYPES = ['PlayerChoice', 'MorphToR6', 'MorphToR15'];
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

export function createPlaces({ dir, games, groups = null }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id, ext) => path.join(dir, `${id}.${ext}`);
  const clean = (text, max) => cleaned(String(text ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ''), max);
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
      return g && games.mayManage(g, userId) ? g : null;
    },
    create(user, { name, description = '', avatarType = 'PlayerChoice', groupId = null }) {
      const group = groupId ? groups?.get(groupId) : null;
      if (groupId && !groups?.can(groupId, user.id, 'CanManageGroupGames')) return { error: 'You do not have permission to create games for this group.' };
      const title = clean(name, 50).replace(/\n/g, ' ');
      if (!title) return { error: 'Your place needs a name.' };
      if ((group ? games.ofGroup(group.id) : games.createdBy(user.id)).length >= PLACE_LIMIT) return { error: `${group ? 'A group' : 'You'} can have up to ${PLACE_LIMIT} places.` };
      const used = fs.readdirSync(dir).map((n) => Number(/^(\d+)\./.exec(n)?.[1] ?? 0));
      const id = Math.max(0, ...used) + 1;
      writeAtomic(file(id, 'json'), JSON.stringify({ name: title, description: clean(description, 1000), avatarType: AVATAR_TYPES.includes(avatarType) ? avatarType : 'PlayerChoice', creatorId: user.id, creatorName: user.username, ...(group ? { groupId: group.id, groupName: group.name } : {}) }));
      writeAtomic(file(id, 'rbxlx'), baseplate());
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
    hasPicture: (id) => fs.existsSync(file(id, 'png')),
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

const VIEWS = [['View=9', 'Places'], ['Page=universes', 'Games'], ['View=10', 'Models'], ['View=13', 'Decals'], ['View=21', 'Badges'], ['View=34', 'Game Passes'], ['View=3', 'Audio'], ['View=24', 'Animations'], ['View=40', 'Meshes'], ['View=11', 'Shirts'], ['View=2', 'T-Shirts'], ['View=12', 'Pants'], ['View=38', 'Plugins']];

const LIBRARY = [[10, 'Models'], [13, 'Decals'], [3, 'Audio'], [40, 'Meshes'], [38, 'Plugins']];
const LIBRARY_PAGE = 42;
const ORDERS = [['relevance', 'Relevance'], ['updated', 'Recently updated'], ['name', 'Name']];

export function createCreatorPages({ redirect, market, membershipOf, review, places, games, gameServers, templates, page, json, html, csrfOk, form, version, count, placeImage, creations = () => null, groups = null }) {
  const t = templates.pages.develop;
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC' });
  const types = { PlayerChoice: 'Player Choice', MorphToR6: 'R6', MorphToR15: 'R15' };
  const tail = `<script src=/pages/forms.js?v=${version}></script>`;
  const style = `<link rel=stylesheet href=/pages/extra.css?v=${version}>`;
  const send = (req, res, user, info, content) => html(res, 200, page(req, user, { ...t, ...info }, `${style}${content}${tail}`));
  const message = '<div class="status-error form-message" role=alert style=display:none></div>';
  const submit = (label) => `${message}<button type=submit class="btn-medium btn-primary">${label}</button>`;
  const field = (id, label, control) => `<div class=place-field><label class=form-label for=${id}>${label}</label>${control}</div>`;
  const fields = (g) => `${field('place-name', 'Name:', `<input id=place-name name=name class="text-box text-box-medium" maxlength=50 required value="${escapeHtml(g.name ?? '')}">`)}${field('place-description', 'Description:', `<textarea id=place-description name=description class=text-box rows=8 maxlength=1000>${escapeHtml(g.description ?? '')}</textarea>`)}${field('place-avatar', 'Avatar Type:', `<select id=place-avatar name=avatarType class=form-select>${Object.entries(types).map(([v, label]) => `<option value=${v}${g.avatarType === v ? ' selected' : ''}>${label}</option>`).join('')}</select>`)}`;

  const groupsOf = (user) => (groups ? groups.of(user.id).filter((g) => ['CanCreateItems', 'CanManageItems', 'CanManageGroupGames'].some((right) => groups.can(g.id, user.id, right))) : []);
  const groupTab = (user, on) => (groupsOf(user).length ? `<div id=GroupCreationsTabLink${on ? ' class=tab-active' : ''}><a onclick="event.stopPropagation()" href=/develop/groups>Group Creations</a></div>` : '');

  function develop(req, res, user, params, group = null) {
    const base = group ? `/develop/groups/${group.id}` : '/develop';
    const view = params.get('page') ? `Page=${params.get('page').toLowerCase()}` : `View=${Number(params.get('view')) || 9}`;
    const [selected, heading] = VIEWS.find(([v]) => v === view) ?? VIEWS[0];
    const isPlaces = selected === 'View=9' || selected === 'Page=universes';
    const list = isPlaces ? (group ? games.ofGroup(group.id) : games.createdBy(user.id)).sort((a, b) => b.updated - a.updated) : [];
    const rows = list.map((g) => render(t.placeRow, { placeId: g.id, rowType: selected === 'View=9' ? 'game' : 'universes', gameUrl: `/games/${g.id}/${g.slug}`, picture: placeImage(g.id, 69, 69), placeName: g.name, updated: day(g.updated), visits: count(g.visits), playing: count(g.players) })).join('');
    const made = creations(user, Number(selected.slice(5)), group);
    const chooser = group ? `<div class=groups-dropdown-container data-get-url=/develop/groups><label class=sort-label for=SelectedGroupId>Select Group:</label> <select id=SelectedGroupId name=SelectedGroupId>${groupsOf(user).map((g) => `<option value=${g.id}${g.id === group.id ? ' selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}</select></div>` : '';
    send(req, res, user, { title: 'Develop', path: base }, render(t.content, {
      heading, rows: rows || made?.rows || `<p class=no-creations>${group ? 'This group hasn\'t' : 'You haven\'t'} created any ${escapeHtml(heading.toLowerCase())}.${isPlaces ? ' <a href=/create>See how to get started</a>' : ''}</p>`,
      panel: group ? 'GroupCreationsTab' : 'MyCreationsTab', panelClass: ' class=tab-active', groupTab: groupTab(user, Boolean(group)), creationsClass: group ? '' : ' class=tab-active', libraryClass: '', library: '',
      menu: chooser + VIEWS.map(([v, label]) => `<a href="${base}?${v}" class="tab-item${v === selected ? ' tab-item-selected' : ''}">${label}</a>`).join(''),
      createButton: isPlaces ? (group && !groups.can(group.id, user.id, 'CanManageGroupGames') ? '' : `<a href="/places/create${group ? `?groupId=${group.id}` : ''}" id=CreatePlace class="create-new-button btn-medium btn-primary">Create New Place</a>`) : made?.button ?? '',
    }));
  }

  function library(req, res, user, params) {
    const type = LIBRARY.find(([id]) => id === Number(params.get('category')))?.[0] ?? 13;
    const keyword = String(params.get('keyword') ?? '').slice(0, 50);
    const order = ORDERS.find(([id]) => id === params.get('sort'))?.[0] ?? 'relevance';
    const found = market.all({ keyword, filter: [type] }).sort(order === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => (b.added ?? 0) - (a.added ?? 0) || b.id - a.id);
    const pages = Math.max(1, Math.ceil(found.length / LIBRARY_PAGE));
    const at = Math.min(Math.max(1, Number.parseInt(params.get('pagenumber'), 10) || 1), pages);
    const to = (more) => escapeHtml(`/develop/library?${new URLSearchParams({ Category: type, ...(keyword ? { Keyword: keyword } : {}), ...(order === 'relevance' ? {} : { Sort: order }), ...more })}`);
    const label = LIBRARY.find(([id]) => id === type)[1];
    const info = (name, value) => `<div><span class=CatalogItemInfoLabel>${name}</span> <span class=HoverInfo>${value}</span></div>`;
    const cards = found.slice((at - 1) * LIBRARY_PAGE, at * LIBRARY_PAGE).map((item) => {
      const name = escapeHtml(item.name);
      const url = `/library/${item.id}/${slug(item.name)}`;
      const overlay = ['', 'bc', 'tbc', 'obc'][item.creatorId && !item.groupId ? membershipOf(item.creatorId) : 0];
      const maker = item.groupId ? `<a class=notranslate href="/groups/${item.groupId}/${slug(item.groupName)}">${escapeHtml(item.groupName)}</a>` : item.creatorId ? `<a class=notranslate href="/users/${item.creatorId}/profile">${escapeHtml(item.creatorName ?? '')}</a>` : '<span>Ryzon</span>';
      const price = item.offSale ? '<span class=NotAPrice>Off Sale</span>' : item.price ? `<span class=robux-price>R$ ${count(item.price)}</span>` : '<span class=NotAPrice>Free</span>';
      return `<div class="CatalogItemOuter SmallOuter"><div class="SmallCatalogItemView SmallView"><div class="CatalogItemInner SmallInner"><div class="roblox-item-image image-small"><div class=item-image-wrapper><a href="${url}"><img title="${name}" alt="${name}" src="/asset-thumbnail/image?assetId=${item.id}&amp;width=110&amp;height=110&amp;format=png" width=110 height=110></a>${overlay ? `<img class=bc-overlay alt="" src="/images/Icons/overlay_${overlay}Only.png">` : ''}</div></div><div id=textDisplay><div class="CatalogItemName notranslate"><a class="name notranslate" href="${url}" title="${name}">${name}</a></div><div>${price}</div></div><div class=CatalogHoverContent>${info('Creator:', maker)}${item.added ? info('Updated:', day(item.added)) : ''}</div></div></div></div>`;
    }).join('');
    const pager = pages > 1 ? `<div class="PagingContainerDivTop pager-holder">${at > 1 ? `<a class=pager-previous href="${to({ PageNumber: at - 1 })}">Previous</a>` : ''} <span>Page ${at} of ${pages}</span> ${at < pages ? `<a class=pager-next href="${to({ PageNumber: at + 1 })}">Next</a>` : ''}</div>` : '';
    const content = `<div id=catalog><div class=left-nav-menu><h2 class=filter-title>Category</h2><ul>${LIBRARY.map(([id, name]) => `<li><a href="/develop/library?Category=${id}"${id === type ? ' class=selected' : ''}>${name}</a>`).join('')}</ul></div><div class=right-content><form class=CatalogSearchBar action=/develop/library><input type=hidden name=Category value=${type}><input name=Keyword class="translate text-box text-box-small" maxlength=50 placeholder="Search ${label}" value="${escapeHtml(keyword)}"> <select name=Sort onchange=this.form.submit()>${ORDERS.map(([id, name]) => `<option value=${id}${id === order ? ' selected' : ''}>${name}</option>`).join('')}</select> <button type=submit class="btn-control btn-control-small">Search</button></form><h2>${label}</h2><p>${found.length ? `Showing ${count((at - 1) * LIBRARY_PAGE + 1)} - ${count(Math.min(at * LIBRARY_PAGE, found.length))} of ${count(found.length)} results` : 'No results found.'}</p><div class=library-items>${cards}</div>${pager}</div><div style=clear:both></div></div>`;
    send(req, res, user, { title: 'Library', path: '/develop/library', pageScripts: '' }, render(t.content.replace(/<script>[\s\S]*?<\/script>/g, ''), { heading: '', rows: '', menu: '', createButton: '', panel: 'MyCreationsTab', panelClass: '', groupTab: groupTab(user, false), creationsClass: '', libraryClass: ' class=tab-active', library: content }));
  }

  function create(req, res, user, group) {
    const back = group ? `/develop/groups/${group.id}` : '/develop';
    send(req, res, user, { title: 'Create New Place', path: '/places/create' }, `<div id=Body class=body-width><h1>Create New Place</h1><form class=place-form data-post=/places/create>${group ? `<input type=hidden name=groupId value=${group.id}><p>This place will belong to <a href="/groups/${group.id}/${slug(group.name)}">${escapeHtml(group.name)}</a>.</p>` : ''}${fields({ name: `${group ? group.name : user.username}'s Place`.slice(0, 50) })}${field('place-file', 'Place File:', '<input id=place-file type=file accept=.rbxl,.rbxlx data-upload=file><div class=footnote>Leave this empty to start with a Baseplate.</div>')}${submit('Create Place')} <a class="btn-medium btn-negative" href=${back}>Cancel</a></form></div>`);
  }

  function update(req, res, user, g) {
    const picture = (w, h) => escapeHtml(placeImage(g.id, w, h));
    const tabs = [
      ['basic', 'Basic Settings', `<form class=place-form data-post=/places/${g.id}/update><h2>Basic Settings</h2>${fields(g)}${submit('Save')}</form>`],
      ['file', 'Place File', `<form class=place-form data-upload-to=/places/${g.id}/file><h2>Place File</h2>${field('new-file', 'Upload a new version:', '<input id=new-file type=file accept=.rbxl,.rbxlx required>')}<div class=footnote>Servers that are already running keep the old version until they are shut down.</div>${submit('Upload')}</form>`],
      ['picture', 'Thumbnail', `<form class=place-form data-upload-to=/places/${g.id}/picture><h2>Thumbnail</h2><img class=place-picture alt="${escapeHtml(g.name)}" src="${picture(576, 324)}"><p>${escapeHtml(review.note('place', g.id))}</p>${field('new-picture', 'Upload a PNG picture:', '<input id=new-picture type=file accept=image/png required>')}${submit('Upload')}</form>`],
      ['servers', 'Servers', `<form class=place-form data-post=/places/${g.id}/shutdown><h2>Servers</h2><p>${count(g.players)} playing now.</p>${submit('Shut Down All Servers')}</form>`],
    ];
    send(req, res, user, { title: `Configure ${g.name}`, path: `/places/${g.id}/update` }, `<div id=Body class=body-width><h1>Configure Place</h1><p><a href="/games/${g.id}/${g.slug}">${escapeHtml(g.name)}</a></p><div id=configure-place><div class="divider-right menu-area">${tabs.map(([id, label], i) => `<div class="verticaltab${i ? '' : ' selected'}" data-pane=${id}><a href=#nav-${id}>${label}</a></div>`).join('')}<div class=back-to-develop><a class="btn-control btn-control-medium" href=/develop${g.groupId ? `/groups/${g.groupId}` : ''}>Back To Develop</a></div></div><div class=configure-content>${tabs.map(([id, , content], i) => `<div class=configure-pane data-pane=${id}${i ? ' style=display:none' : ''}>${content}</div>`).join('')}</div><div style=clear:both></div></div></div>`);
  }

  return async function handle(req, res, lower, user, params) {
    const place = /^\/places\/(\d+)\/(update|file|picture|shutdown)$/.exec(lower);
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/develop') return develop(req, res, user, params), true;
      const ofGroup = /^\/develop\/groups(?:\/(\d+))?$/.exec(lower);
      if (ofGroup) {
        const mine = groupsOf(user);
        const group = ofGroup[1] ? mine.find((g) => g.id === Number(ofGroup[1])) : mine[0];
        if (group) develop(req, res, user, params, group);
        else redirect(res, '/develop');
        return true;
      }
      if (lower === '/develop/library') return library(req, res, user, params), true;
      if (lower === '/places/create') {
        const wanted = Number(params.get('groupid')) || 0;
        const group = wanted ? groups?.get(wanted) : null;
        if (wanted && !(group && groups.can(wanted, user.id, 'CanManageGroupGames'))) return false;
        return create(req, res, user, group), true;
      }
      const g = place?.[2] === 'update' && places.owned(user.id, Number(place[1]));
      if (g) return update(req, res, user, g), true;
      return false;
    }
    const shutdown = lower === '/games/shutdown-all-instances' || lower === '/universes/shutdown-all-games';
    if (req.method !== 'POST' || !(place || shutdown || lower === '/places/create')) return false;
    if (!csrfOk(req, res)) return true;
    if (shutdown) {
      const f = await form(req);
      const owned = places.owned(user.id, Number(f.get('placeid') ?? f.get('universeid')));
      if (owned) await gameServers.shutdown(owned.id);
      json(res, owned ? 200 : 403, { success: Boolean(owned) });
      return true;
    }
    if (lower === '/places/create') {
      const f = await form(req);
      const made = places.create(user, { name: f.get('name'), description: f.get('description'), avatarType: f.get('avatartype'), groupId: Number(f.get('groupid')) || null });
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
    if (place[2] === 'picture' && !result.error) {
      if (places.hasPicture(g.id)) review.submit('place', g.id, user.id);
      else review.drop('place', g.id);
    }
    json(res, result.error ? 400 : 200, result.error ? { success: false, message: result.error } : { success: true, message: place[2] === 'shutdown' ? 'All servers were shut down.' : place[2] === 'picture' && review.state('place', g.id) === 'InReview' ? 'Uploaded. It is now in review.' : 'Saved.' });
    return true;
  };
}

