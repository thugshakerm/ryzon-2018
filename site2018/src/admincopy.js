import { card, head, icon, pill } from './adminview.js';
import { MODE_NAMES, parseItems } from './copier.js';
import { ORDERS, SEARCHES } from './roblox.js';
import { escapeHtml as e } from './templates.js';

const PAGE = 24;
const JOBS = 50;
const VIEWS = { catalog: 'Catalog', paste: 'Paste IDs or links', queue: 'Queue', copied: 'On Ryzon' };
const STATES = { '': 'All', sale: 'On sale', off: 'Off sale', limited: 'Limited', file: 'Files' };
const JOB = { waiting: ['Waiting', ''], working: ['Copying', 'staff'], done: ['Copied', 'good'], failed: ['Failed', 'bad'] };
const CATALOG_CSS = ['leanbase___49aad29dafc0d6c6966d24e041dc3b82_m.css', 'page___3f02a7d67e55f0304f767c0ea9eb36ef_m.css'];
const MENU = [
  ['all', 'View All Items', []],
  ['collectibles', 'Collectibles', []],
  ['clothing', 'Clothing', [['shirts', 'Shirts'], ['tshirts', 'T-Shirts'], ['pants', 'Pants']]],
  ['body', 'Body Parts', [['heads', 'Heads'], ['faces', 'Faces'], ['packages', 'Packages']]],
  ['gear', 'Gear', []],
  ['accessories', 'Accessories', [['hats', 'Hats'], ['hair', 'Hair'], ['face', 'Face'], ['neck', 'Neck'], ['shoulder', 'Shoulder'], ['front', 'Front'], ['back', 'Back'], ['waist', 'Waist']]],
  ['animations', 'Avatar Animations', []],
];
const short = (n) => (n >= 1e6 ? `${Math.floor(n / 1e5) / 10}M` : n >= 1e4 ? `${Math.floor(n / 1e3)}K` : n.toLocaleString('en-US'));
const ABOUT = 1000;
const ITEM = /^(asset|bundle)-(\d{1,16})$/;

const whole = (value) => (/^\d{1,12}$/.test(String(value ?? '').trim().replace(/,/g, '')) ? Number(String(value).trim().replace(/,/g, '')) : null);
const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const robux = (n) => `<span class=robux>R$ ${Number(n).toLocaleString('en-US')}</span>`;
const plain = (row) => ({ price: row.price, offSale: row.price === null, limited: row.limited, lowest: row.source.lowest });

function cost(item) {
  const kind = item.limited ? pill(item.limited === 'limitedu' ? 'Limited U' : 'Limited', 'gold') : '';
  if (item.limited) return `${kind} ${item.lowest ? `from ${robux(item.lowest)}` : item.price ? robux(item.price) : ''}`;
  if (item.offSale) return 'Off sale';
  return item.price ? robux(item.price) : 'Free';
}

export function createCopyAdmin({ playerMade = () => false, copier, market, roblox, economy, www, log, ui, version = '', cdn = '' }) {
  const { table, field, text, select, small, action, pager, person, when } = ui;
  const picture = (kind, id, size = 150) => `${www}/${kind === 'bundle' ? 'bundle-thumbnail/image?bundleId' : 'asset-thumbnail/image?assetId'}=${id}&width=${size}&height=${size}&format=png`;
  const page = (kind, id) => `${www}/${kind === 'bundle' ? 'bundles' : 'catalog'}/${id}/item`;

  const terms = (button, more = '') => `<fieldset class=terms><legend class=hidden>How to sell them here</legend>${field('Sell as', select('mode', Object.entries(MODE_NAMES), 'same'))}${field('Price', text('price', '', 'inputmode=numeric size=10 placeholder="From Roblox"'))}${field('Copies, for limiteds', text('stock', '', 'inputmode=numeric size=10 placeholder=Automatic'))}<div class=go>${more}<button type=submit class="btn main">${button}</button></div></fieldset><div class="status-error form-message" role=alert style=display:none></div>`;

  function jobsTable(jobs = copier.jobs(JOBS, 0)) {
    const rows = jobs.map((j) => {
      const [label, kind] = JOB[j.state];
      const name = j.name || `${j.kind === 'bundle' ? 'Package' : 'Item'} ${j.itemId}`;
      const saved = j.state === 'done' && copier.find(j.kind, j.itemId);
      return [
        `<img alt="" loading=lazy src="${e(picture(j.kind, j.itemId, 110))}">`,
        `${saved && saved.kind !== 'file' ? `<a href="${e(page(j.kind, j.itemId))}">${e(name)}</a>` : e(name)}<small>${j.itemId}</small>`,
        pill(label, kind), e(j.note), person(j.byId, j.byName), when(j.finished ?? j.created),
        j.state === 'failed' ? small('/admin/copy/retry', 'Try again', '', `<input type=hidden name=job value=${j.id}>`) : '',
      ];
    });
    return table(['', 'Item', 'State', 'Details', 'By', 'Date', ''], rows, 'Nothing has been copied yet.');
  }

  function progress() {
    const c = copier.counts();
    const total = c.waiting + c.working + c.done + c.failed;
    const ended = c.done + c.failed;
    const busy = c.waiting + c.working > 0;
    const bar = total ? `<div class=progress role=progressbar aria-valuemin=0 aria-valuemax=${total} aria-valuenow=${ended}><i style="width:${((ended / total) * 100).toFixed(1)}%"></i></div>` : '';
    const line = [busy ? `${many(c.waiting + c.working, 'item')} left` : '', c.done ? `${c.done.toLocaleString('en-US')} copied` : '', c.failed ? `${c.failed.toLocaleString('en-US')} failed` : ''].filter(Boolean).join(', ');
    const buttons = [c.failed ? small('/admin/copy/retry', 'Try failed ones again') : '', c.waiting ? small('/admin/copy/cancel', 'Cancel waiting', 'Take everything that is still waiting out of the queue?') : '', ended ? small('/admin/copy/tidy', 'Clear finished') : ''].join('');
    return { busy, html: `<div class=queue-head><b>${line || 'The queue is empty'}</b><div>${buttons}</div></div>${bar}${jobsTable()}` };
  }

  let preparing = 0;
  const HERE = { waiting: 'Waiting', working: 'Adding' };

  function here(kind, id) {
    const has = copier.standing(kind, id);
    const limited = has === 'copied' || has === 'site' ? kind === 'asset' && economy.item(id) : null;
    if (limited) return { state: has, name: limited.name, about: limited.description ?? '', mode: limited.unique ? 'limitedu' : 'limited', live: limited.onSale, price: limited.price, stock: limited.stock, sold: limited.sold };
    const item = has === 'copied' || has === 'site' ? market.find(kind, id) : null;
    if (item) return { state: has, name: item.name, about: item.description ?? '', mode: item.offSale ? 'off' : 'sale', price: item.offSale ? null : item.price };
    if (has) return { state: has };
    const job = copier.job(kind, id);
    return job && job.state !== 'done' ? { state: job.state, note: job.note } : { state: '' };
  }

  function mark(h) {
    if (h.state === 'failed') return ['Not added', 'bad'];
    if (HERE[h.state]) return [`${HERE[h.state]}…`, 'busy'];
    if (h.state === 'saved') return ['File saved', 'on'];
    if (!h.state) return ['', ''];
    if (h.mode === 'off') return ['Off sale here', 'off'];
    if (h.mode === 'sale') return [h.price ? `${short(h.price)} here` : 'Free here', 'on'];
    return [`${MODE_NAMES[h.mode]}: ${h.live ? `${short(h.stock - h.sold)} left` : h.sold >= h.stock ? 'sold out' : 'off sale'}`, 'limited'];
  }

  function status(h) {
    const [label, tone] = mark(h);
    return label ? `<div class="here here-${tone}">${e(label)}</div>` : '';
  }

  function amount(i) {
    if (i.limited && !i.lowest) return '<span class=text-label>No Resellers</span>';
    if (!i.limited && i.offSale) return '<span class=text-label>Offsale</span>';
    const n = i.limited ? i.lowest : i.price;
    return n ? `<span class="icon icon-robux"></span> <span class=text-robux>${n.toLocaleString('en-US')}</span>` : '<span class="text-label text-robux">Free</span>';
  }

  function tile(i) {
    const h = here(i.kind, i.id);
    const facts = { kind: i.kind, id: i.id, name: i.name, creator: i.creator, about: (i.description ?? '').slice(0, ABOUT), type: i.typeName, limited: i.limited, offSale: i.offSale, price: i.limited ? null : i.price, here: h };
    const label = i.limited ? ` <span class=icon-${i.limited === 'limitedu' ? 'limited-unique' : 'limited'}-label></span>` : '';
    return `<li class="list-item item-card"><a href="${e(page(i.kind, i.id))}" class=item-card-container data-item="${e(JSON.stringify(facts))}"><div class=mark>${status(h)}</div><div class=item-card-link><div class=item-card-thumb-container><img class=item-card-thumb alt="" loading=lazy src="${e(picture(i.kind, i.id))}">${label}</div></div><div class=item-card-caption><div class=item-card-name-link><div class="text-overflow item-card-name" title="${e(i.name)}">${e(i.name)}</div></div><div class="text-overflow item-card-price">${amount(i)}</div></div></a></li>`;
  }

  function wanted(params) {
    const given = (name) => (params.get(name) ?? '').trim().slice(0, 80);
    const robuxOf = (name) => (/^\d{1,9}$/.test(given(name)) ? Number(given(name)) : null);
    const type = Object.hasOwn(SEARCHES, given('type')) ? given('type') : 'all';
    return {
      keyword: given('q'), creator: '', min: robuxOf('min'), max: robuxOf('max'), cursor: (params.get('cursor') ?? '').slice(0, 2000), type,
      sale: type === 'collectibles' ? 'limited' : given('unavailable') === 'hide' || robuxOf('min') !== null || robuxOf('max') !== null ? 'sale' : 'any',
      order: Object.hasOwn(ORDERS, given('order')) ? Number(given('order')) : 1, old: given('old') !== '0',
    };
  }

  async function results(params, signal) {
    let found;
    try {
      found = await roblox.search(wanted(params), signal);
    } catch (err) {
      return { error: err.message };
    }
    roblox.warm?.(MENU.flatMap(([id, , subs]) => [id, ...subs.map(([sub]) => sub)]).map((type) => wanted(new Map([['type', type]]))));
    if (found.refused) return { error: "Roblox didn't accept this search. Try fewer filters." };
    return { html: found.items.map(tile).join(''), count: found.items.length, next: found.next };
  }

  function ready(params) {
    const m = ITEM.exec(params.get('item') ?? '');
    if (m && preparing < 6) {
      preparing++;
      copier.ready(m[1], Number(m[2])).catch(() => {}).finally(() => preparing--);
    }
    return {};
  }

  function states(params) {
    const out = {};
    for (const word of String(params.get('items') ?? '').split(',').slice(0, 200)) {
      const m = ITEM.exec(word);
      if (!m) continue;
      const h = here(m[1], Number(m[2]));
      out[word] = { here: h, html: status(h) };
    }
    return out;
  }

  function catalogView(params) {
    const w = wanted(params);
    const open = MENU.find(([id, , subs]) => id === w.type || subs.some(([sub]) => sub === w.type))?.[0];
    const menu = MENU.map(([id, label, subs]) => `<li class="panel panel-default"><a href="#" class="small text menu-link panel-heading${id === w.type ? ' active' : ''}" data-type=${id}><span>${label}</span>${subs.length ? ` <span class="toggle-submenu icon-${id === open ? 'minus' : 'plus'}"></span>` : ''}</a>${subs.length ? `<div class="panel-collapse collapse${id === open ? ' in' : ''}"><ul class=subcategory-menu>${subs.map(([sub, name]) => `<li class=top-border><a href="#" class="small text menu-link${sub === w.type ? ' active' : ''}" data-type=${sub}>${name}</a></li>`).join('')}</ul></div>` : ''}</li>`).join('');
    const radio = (name, value, label, on) => `<li class="radio top-border"><input type=radio name=${name} id=${name}-${value} value=${value}${on ? ' checked' : ''}> <label for=${name}-${value}>${label}</label></li>`;
    const drop = (name, chosen, options, wide = '') => `<button type=button class="input-dropdown-btn${wide}" data-drop=${name} aria-haspopup=true aria-expanded=false><span class=rbx-selection-label>${chosen}</span> <span class=icon-down-16x16></span></button><ul class=dropdown-menu role=menu data-menu=${name}>${options.map(([v, label]) => `<li><a href="#" role=menuitem data-value=${v}>${label}</a></li>`).join('')}</ul>`;
    const free = w.min === 0 && w.max === 0;
    const ranged = !free && (w.min !== null || w.max !== null);
    const price = (name, hint, n) => `<input class="form-control input-field input-number price-input" type=number min=0 name=${name} placeholder=${hint} aria-label="${hint} price" value="${ranged ? n ?? '' : ''}">`;
    const ways = [['sale', 'On Sale', 'Anyone can buy it.'], ['off', 'Offsale', 'It is in the catalog, but nobody can buy it.'], ['limited', 'Limited', 'A set number of copies. Players can resell them.'], ['limitedu', 'Limited U', 'Like Limited, and each copy has a serial number.']]
      .map(([v, label, about]) => `<li class="radio way"><input type=radio name=mode id=mode-${v} value=${v}> <label for=mode-${v}>${label}<span class="small text-secondary">${about}</span></label></li>`).join('');
    const box = (name, label) => `<div class="form-group" data-box=${name}><label class=text-label for=sell-${name}>${label}</label><input type=text class="form-control input-field" id=sell-${name} name=${name} inputmode=numeric autocomplete=off></div>`;
    const modal = `<dialog aria-labelledby=sell-name><form class=modal-dialog novalidate><div class=modal-content><div class=modal-header><button type=button class=close aria-label=Close><span class=icon-close></span></button><div class=modal-title><h4 id=sell-name></h4></div></div><div class=modal-body><div class=modal-image-container><img class=modal-thumb alt=""></div><p class="text-secondary by"></p><div class=words><div class=form-group><label class=text-label for=sell-name-text>Name</label><input type=text class="form-control input-field" id=sell-name-text name=name maxlength=100 autocomplete=off></div><div class=form-group><label class=text-label for=sell-description>Description</label><textarea class="form-control input-field" id=sell-description name=description rows=3 maxlength=${ABOUT}></textarea></div></div><ul class=ways>${ways}</ul><div class=boxes>${box('price', 'Price in Robux')}${box('stock', 'Quantity')}</div><p class="small text-secondary sell-note"></p><p class=text-error role=alert hidden></p></div><div class=modal-footer><button type=submit class="btn-primary-md">Add to Ryzon</button> <a class="btn-control-md view" hidden>Item Page</a> <button type=button class="btn-control-md" data-remove hidden>Remove</button></div></div></form></dialog>`;
    const css = [...CATALOG_CSS.map((f) => `${cdn}/css/${f}/fetch`), `/pages/mirror.css?v=${version}`].map((f) => `<link rel=stylesheet href="${e(f)}">`).join('');
    const search = `<div class=input-group><input class="form-control input-field search-input" name=q placeholder=Search aria-label="Search Roblox" maxlength=50 value="${e(w.keyword)}"><div class=input-group-btn>${drop('type', MENU.find(([id]) => id === open)[1].replace('View All Items', 'All Categories'), MENU.map(([id, label]) => [id, label.replace('View All Items', 'All Categories')]), ' category-options')}<button class=input-addon-btn type=submit aria-label=Search><span class=icon-search></span></button></div></div>`;
    const filters = `<h3 class="search-options-header filters-header">Filters</h3><div class="border-bottom filters-section"><div class=filter-label>Price</div><ul>${radio('price', 'any', 'Any Price', !free && !ranged)}<li class="radio top-border"><input type=radio name=price id=price-range value=range aria-label="Price range"${ranged ? ' checked' : ''}> <label for=price-range class=has-input>${price('min', 'Min', w.min)} ${price('max', 'Max', w.max)} <button type=button class="btn-secondary-xs btn-update-filter" data-go>Go</button></label></li>${radio('price', 'free', 'Free', free)}</ul><div class=filter-label>Unavailable Items</div><ul>${radio('unavailable', 'hide', 'Hide', params.get('unavailable') === 'hide')}${radio('unavailable', 'show', 'Show', params.get('unavailable') !== 'hide')}</ul><div class=filter-label>Made In</div><ul>${radio('old', '1', '2018 or Earlier', w.old)}${radio('old', '0', 'Any Year', !w.old)}</ul></div>`;
    return `<div id=mirror data-type=${w.type} data-order=${w.order}><template shadowrootmode=open>${css}<div class="shop catalog-container"><div class="clearfix catalog-content c-version"><form class="clearfix search-bars" role=search><button type=button class="btn-generic-menu-black-sm mobile-menu-button" aria-label="Categories and filters"><span class=icon-menu-black></span></button><h1 class=heading>Catalog</h1><div class=search-container>${search}</div></form><div class=catalog-results><div class=breadcrumbs><ul class=breadcrumb-container></ul><div class=sort-menus><button type=button class=btn-control-md data-several aria-pressed=false>Select Several</button> <div class="input-group-btn sort-dropdown">${drop('order', ORDERS[w.order], Object.entries(ORDERS))}</div></div></div><div class=results-container><ul class="hlist item-cards-stackable" aria-label="Roblox catalog"></ul><div class="section-content-off says" role=status hidden></div><div class="spinner spinner-sm"></div></div></div><div class=search-options><div class="border-right search-options-form"><div class="border-bottom category-section"><h3 class=search-options-header>Category</h3><ul class=panel-group>${menu}</ul></div>${filters}</div></div></div><div class="section-content chosen" hidden><span class=font-bold role=status></span> <button type=button class=btn-control-md data-none>Clear</button> <button type=button class=btn-primary-md data-sell>Choose How to Sell</button></div>${modal}</div></template></div><script src=/pages/mirror.js?v=${version} defer></script>`;
  }

  const pasteView = () => card('', `<form data-post=/admin/copy/paste>${field('Roblox IDs or links, separated by spaces, commas or new lines', '<textarea name=ids rows=8 required placeholder="1365767&#10;https://www.roblox.com/catalog/48545806/Dominus-Frigidus&#10;https://www.roblox.com/bundles/192/Korblox-Deathspeaker"></textarea>')}${terms('Copy them')}</form><p class=note>Hats, gear, clothes, faces and packages go into the catalog. Images, sounds, meshes, decals, models and animations are saved with their files, so games here can use them under the same ID.</p>`);

  function edit(row) {
    const base = `/admin/copy/${row.kind}/${row.id}`;
    const limited = row.limited ? economy.item(row.id) : null;
    const facts = [['Creator on Roblox', e(row.creator)], ['Files', `${many(row.source.files, 'file')}, ${(row.source.bytes / 1024).toFixed(0)} KB`], ['Price on Roblox', row.source.limited ? `${MODE_NAMES[row.source.limited]}${row.source.original ? `, first sold for ${row.source.original.toLocaleString('en-US')}` : ''}` : row.source.offSale ? 'Off sale' : (row.source.price ?? 0).toLocaleString('en-US')], ...(row.source.favorites ? [['Favorites there', row.source.favorites.toLocaleString('en-US')]] : []), ['Copied', `${when(row.created)} by ${person(row.byId, row.byName) || 'staff'}`]];
    const details = `<dl class=facts>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${row.source.missing.length ? `<p class=note>These linked files could not be saved: ${row.source.missing.join(', ')}</p>` : ''}`;
    const form = action(`${base}/edit`, '', `${field('Name', text('name', row.name, 'required maxlength=100'))}${field('Description', `<textarea name=description rows=3 maxlength=1000>${e(row.description)}</textarea>`)}${row.kind === 'file' || row.limited ? '' : field('Price. Leave it empty to take it off sale, or 0 for free', text('price', row.price ?? '', 'inputmode=numeric'))}`, 'Save');
    const stock = limited ? `<p class=note>${limited.sold.toLocaleString('en-US')} of ${limited.stock.toLocaleString('en-US')} sold. Change its price and stock under <a href="/admin/items?q=${row.id}">Limiteds</a>.</p>` : '';
    const promote = row.kind === 'asset' && !row.limited ? action(`${base}/limited`, 'Make it limited', `<div class=grid2>${field('Kind', select('kind', [['limitedu', 'Limited U'], ['limited', 'Limited']]))}${field('Price', text('price', row.price ?? '', 'required inputmode=numeric'))}${field('Copies', text('stock', '', 'required inputmode=numeric'))}</div>`, 'Make Limited', { plain: true, confirm: `Make ${row.name} limited? This can't be undone. People who own it keep their copy.` }) : '';
    return `<div class=editing>${details}${form}${stock}${promote}${action(`${base}/remove`, '', '', 'Remove from the site', { negative: true, confirm: `Remove ${row.name} from the site?` })}</div>`;
  }

  function copiedView(params) {
    const word = (params.get('q') ?? '').trim().slice(0, 80);
    const state = Object.hasOwn(STATES, params.get('state') ?? '') ? params.get('state') ?? '' : '';
    const at = Math.max(1, whole(params.get('page')) ?? 1);
    const { rows, total } = copier.list(word, state, PAGE, (at - 1) * PAGE);
    const find = `<form method=get action=/admin/copy class=finder><input type=hidden name=view value=copied>${text('q', word, 'placeholder="Name or ID" aria-label="Name or ID"')}${select('state', Object.entries(STATES), state)}<button type=submit class="btn blue">${icon('search', 15)}Search</button></form>`;
    const items = rows.map((r) => `<li><details><summary><img alt="" loading=lazy src="${e(picture(r.kind, r.id, 110))}"><span><b>${e(r.name)}</b><small>${e(r.typeName)}, ${r.id}</small></span><span class=cost>${r.kind === 'file' ? 'File' : cost(plain(r))}</span></summary>${edit(r)}</details>${r.kind === 'file' ? '' : `<a class=btn href="${e(page(r.kind, r.id))}">View</a>`}</li>`).join('');
    return card('', `${find}${items ? `<ul class=copied>${items}</ul>` : `<p class=empty>${word || state ? 'No copied items match.' : 'Nothing has been copied yet.'}</p>`}${pager(`/admin/copy?view=copied&q=${encodeURIComponent(word)}&state=${state}&`, at, total, PAGE)}`, 'wide');
  }

  function show(rank, params) {
    const view = Object.hasOwn(VIEWS, params.get('view') ?? '') ? params.get('view') : 'catalog';
    const c = copier.counts();
    const left = c.waiting + c.working;
    const tabs = Object.entries(VIEWS).map(([id, label]) => `<a href="/admin/copy${id === 'catalog' ? '' : `?view=${id}`}"${id === view ? ' aria-current=page' : ''}>${label}${id === 'queue' && left ? ` <span>(${left})</span>` : ''}</a>`).join('');
    const now = view === 'queue' ? progress() : null;
    const [skipped, unknown] = ['skipped', 'unknown'].map((n) => whole(params.get(n)) ?? 0);
    const aside = [skipped ? `${many(skipped, 'item')} left out, already on the site or in the queue.` : '', unknown ? `${many(unknown, 'word')} left out, not a Roblox ID or link.` : ''].filter(Boolean).join(' ');
    const body = view === 'paste' ? pasteView() : view === 'copied' ? copiedView(params) : view === 'queue' ? card('', `${aside ? `<p class=note role=status>${aside}</p>` : ''}<div data-live=/admin/copy/progress data-busy=${now.busy ? 1 : 0}>${now.html}</div>`, 'wide') : catalogView(params);
    return ['Copy from Roblox', `${head('Copy from Roblox', 'Bring items over with their pictures, files, prices and limited status')}<div class="tabs switch">${tabs}</div>${body}`];
  }

  const ok = (message, next = null) => ({ success: true, message, ...(next ? { next } : {}) });
  const no = (message) => ({ success: false, message });
  const QUEUE = '/admin/copy?view=queue';
  const numbers = (f, names) => {
    const out = {};
    for (const n of names) {
      const given = String(f.get(n) ?? '').trim();
      out[n] = given ? whole(given) : null;
      if (given && out[n] === null) return null;
    }
    return out;
  };

  function enqueue(items, f, me, unknown = []) {
    if (!items.length) return no(unknown.length ? `This isn't a Roblox ID or link: ${unknown[0].slice(0, 60)}` : 'Choose at least one item.');
    const n = numbers(f, ['price', 'stock']);
    if (!n) return no('Prices and copies have to be whole numbers.');
    const done = copier.enqueue(items, { mode: f.get('mode') ?? 'same', ...n }, me.id);
    if (done.error) return no(done.error);
    if (!done.queued) return no(items.length === 1 ? 'This is already on the site or in the queue.' : 'All of these are already on the site or in the queue.');
    return ok(`${many(done.queued, 'item')} added to the queue.`, `${QUEUE}${done.skipped ? `&skipped=${done.skipped}` : ''}${unknown.length ? `&unknown=${unknown.length}` : ''}`);
  }

  const priced = (n) => (n ? `R$${n.toLocaleString('en-US')}` : 'Free');

  function words(f) {
    if (!f.has('name')) return { name: '', description: null };
    return { name: f.get('name').replace(/\s+/g, ' ').trim().slice(0, 100), description: String(f.get('description') ?? '').replace(/\r\n?/g, '\n').trim().slice(0, ABOUT) };
  }

  function change(kind, id, mode, { price, stock, name, description }, me) {
    if (kind === 'asset' && playerMade(id)) return no('A player made this item, so only they can change how it sells.');
    const h = here(kind, id);
    const limited = mode.startsWith('limited');
    if (h.mode?.startsWith('limited')) {
      const item = economy.item(id);
      if (mode === 'sale' || (limited && mode !== h.mode)) return no(`${item.name} is already ${MODE_NAMES[h.mode]}, and that can't be undone.`);
      if (limited && (price === 0 || stock === 0)) return no('A limited needs a price and a quantity above 0.');
      if (limited && stock !== null && stock <= item.sold) return no(`${many(item.sold, 'copy', 'copies')} already sold, so the quantity has to be higher.`);
      if (name && copier.find(kind, id)) copier.edit(kind, id, { name, description, price: null });
      else if (name) economy.describe(id, { name, description });
      economy.configure(id, limited ? { price: price ?? undefined, stock: stock ?? undefined, onSale: true } : { onSale: false });
      const now = economy.item(id);
      log(me.id, 'Changed limited', `${item.name} (${id})`, limited ? `R$${now.price}, ${now.stock} copies, on sale` : 'Off sale');
      return ok('Saved.');
    }
    if (limited && kind === 'bundle') return no("Packages can't be limited.");
    if (limited && (!(price ?? h.price) || !stock)) return no('A limited needs a price and a quantity above 0.');
    const row = copier.adopt(kind, id, me.id);
    if (!limited) {
      const next = mode === 'off' ? null : price ?? row.price ?? row.source.price;
      if (mode === 'sale' && next === null) return no(`${row.name} needs a price.`);
      copier.edit(kind, id, { name: name || row.name, description: description ?? row.description, price: next });
      log(me.id, 'Edited copied item', `${row.name} (${id})`, next === null ? 'Off sale' : priced(next));
      return ok('Saved.');
    }
    if (name) copier.edit(kind, id, { name, description, price: row.price });
    const cost = price ?? row.price;
    const made = copier.makeLimited(id, { unique: mode === 'limitedu', price: cost, stock });
    if (made.error) return no(made.error);
    log(me.id, 'Made limited', `${row.name} (${id})`, `${stock.toLocaleString('en-US')} copies for ${priced(cost)}`);
    return ok('Saved.');
  }

  function set(f, me) {
    const mode = f.get('mode');
    if (!Object.hasOwn(MODE_NAMES, mode) || mode === 'same') return no('Choose how to sell it.');
    const n = numbers(f, ['price', 'stock']);
    if (!n) return no('Prices and quantities have to be whole numbers.');
    const items = String(f.get('items') ?? '').split(',').map((word) => ITEM.exec(word)).filter(Boolean).map((m) => ({ kind: m[1], id: Number(m[2]) }));
    if (!items.length) return no('Choose at least one item.');
    if (items.length === 1 && f.has('name')) {
      Object.assign(n, words(f));
      if (!n.name) return no('It needs a name.');
    }
    if (mode.startsWith('limited') && (n.price === 0 || n.stock === 0)) return no('A limited needs a price and a quantity above 0.');
    const fresh = [];
    const problems = [];
    let changed = 0;
    for (const i of items) {
      const h = here(i.kind, i.id);
      if (h.mode) {
        const done = change(i.kind, i.id, mode, n, me);
        if (done.success) changed++;
        else problems.push(done.message);
      } else if (h.state === '' || h.state === 'failed') fresh.push(i);
      else problems.push(h.state === 'saved' ? 'Its file is already saved.' : 'This item is already being added.');
    }
    if (fresh.length) {
      const done = copier.enqueue(fresh, { mode, ...n }, me.id);
      if (done.error) return no(done.error);
      changed += done.queued;
    }
    return changed ? ok(problems[0] ?? '') : no(problems[0]);
  }

  function post(lower, f, me) {
    const to = lower.slice('/admin/copy/'.length);
    if (to === 'set') return set(f, me);
    if (to === 'paste') {
      const { items, unknown } = parseItems(f.get('ids'));
      return enqueue(items, f, me, unknown);
    }
    if (to === 'retry') return copier.retry(whole(f.get('job'))) ? ok('Trying again.', QUEUE) : no('There is nothing to try again.');
    if (to === 'cancel') return copier.cancel() ? ok('Cancelled.', QUEUE) : no('Nothing is waiting.');
    if (to === 'tidy') return copier.tidy() ? ok('Cleared.', QUEUE) : no('Nothing has finished yet.');
    const m = /^(asset|bundle|file)\/(\d{1,16})\/(edit|limited|remove)$/.exec(to);
    const row = m && copier.find(m[1], Number(m[2]));
    if (!m) return null;
    if (!row) return no('This item is not here anymore.');
    const n = numbers(f, ['price', 'stock']);
    if (!n) return no('Prices and copies have to be whole numbers.');
    if (m[3] === 'edit') {
      const name = String(f.get('name') ?? '').trim().slice(0, 100);
      if (!name) return no('It needs a name.');
      copier.edit(row.kind, row.id, { name, description: String(f.get('description') ?? '').trim().slice(0, 1000), price: n.price });
      log(me.id, 'Edited copied item', `${name} (${row.id})`, row.kind === 'file' || row.limited ? '' : n.price === null ? 'Off sale' : n.price ? `R$${n.price.toLocaleString('en-US')}` : 'Free');
      return ok('Saved.');
    }
    if (m[3] === 'remove') {
      const problem = copier.remove(row.kind, row.id);
      if (problem) return no(problem);
      log(me.id, 'Removed copied item', `${row.name} (${row.id})`);
      return ok('Removed.', '/admin/copy?view=copied');
    }
    if (!n.price || !n.stock) return no('A limited needs a price and a number of copies above 0.');
    const made = copier.makeLimited(row.id, { unique: f.get('kind') !== 'limited', price: n.price, stock: n.stock });
    if (made.error) return no(made.error);
    log(me.id, 'Made limited', `${row.name} (${row.id})`, `${n.stock.toLocaleString('en-US')} copies for R$${n.price.toLocaleString('en-US')}`);
    return ok(`It's limited now.${made.owners ? ` ${many(made.owners, 'owner')} got a copy.` : ''}`, `/admin/copy?view=copied&q=${row.id}`);
  }

  return { show, post, progress, results, states, ready };
}
