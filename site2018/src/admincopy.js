import { card, head, icon, pill } from './adminview.js';
import { MODE_NAMES, parseItems } from './copier.js';
import { ORDERS, SALES, SEARCHES } from './roblox.js';
import { escapeHtml as e } from './templates.js';

const PAGE = 24;
const JOBS = 50;
const VIEWS = { search: 'Search Roblox', paste: 'Paste IDs or links', queue: 'Queue', copied: 'Copied items' };
const STATES = { '': 'All', sale: 'On sale', off: 'Off sale', limited: 'Limited', file: 'Files' };
const JOB = { waiting: ['Waiting', ''], working: ['Copying', 'staff'], done: ['Copied', 'good'], failed: ['Failed', 'bad'] };
const STANDING = { copied: ['Copied', 'good'], saved: ['Saved', 'good'], site: ['On the site', 'staff'] };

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

export function createCopyAdmin({ copier, roblox, economy, www, log, ui }) {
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

  const standing = (i) => {
    const has = copier.standing(i.kind, i.id);
    if (has) return pill(...STANDING[has]);
    return i.usable ? '' : pill('Not in 2018', 'warn');
  };

  function result(i) {
    const state = standing(i);
    const pick = state ? '' : `<input type=checkbox name="item-${i.kind}-${i.id}" value="${e(i.name)}" aria-label="Choose ${e(i.name)}">`;
    const body = `<span class=shot><img alt="" loading=lazy src="${e(picture(i.kind, i.id))}">${pick}</span><span class=about><b>${e(i.name)}</b><small>${e(i.typeName)} by ${e(i.creator || 'Unknown')}</small><small>${i.created ? new Date(i.created).getUTCFullYear() : ''}</small><span class=cost>${cost(i)}</span>${state}</span>`;
    return state ? `<li class="pick had">${body}</li>` : `<li class=pick><label>${body}</label></li>`;
  }

  function wanted(params) {
    const given = (name) => (params.get(name) ?? '').trim().slice(0, 80);
    const asked = params.has('type');
    return {
      asked,
      keyword: given('q'), creator: given('creator'), min: whole(given('min')), max: whole(given('max')), cursor: (params.get('cursor') ?? '').slice(0, 2000),
      type: Object.hasOwn(SEARCHES, given('type')) ? given('type') : 'all', sale: Object.hasOwn(SALES, given('sale')) ? given('sale') : 'any',
      order: Object.hasOwn(ORDERS, given('order')) ? Number(given('order')) : 1, old: !asked || given('old') === '1',
    };
  }

  function searchView(params) {
    const w = wanted(params);
    const form = `<form method=get action=/admin/copy class=search-roblox>${field('Name', text('q', w.keyword, 'placeholder="Any name"'))}${field('Type', select('type', Object.entries(SEARCHES).map(([k, v]) => [k, v[0]]), w.type))}${field('For sale', select('sale', Object.entries(SALES), w.sale))}${field('Sort by', select('order', Object.entries(ORDERS), w.order))}${field('Creator', text('creator', w.creator, 'placeholder=Anyone'))}${field('Price from', text('min', w.min ?? '', 'inputmode=numeric size=6'))}${field('to', text('max', w.max ?? '', 'inputmode=numeric size=6'))}<label class=tick><input type=checkbox name=old value=1${w.old ? ' checked' : ''}> Made before 2019</label><button type=submit class="btn blue">${icon('search', 15)}Search</button></form>`;
    if (!w.asked) return card('', `${form}<p class=empty>Search the Roblox catalog, tick what you want and copy it here with its picture, files, price and description.</p>`);
    return `${card('', form)}<div data-fill="${e(`/admin/copy/results?${new URLSearchParams([...params])}`)}">${card('', '<p class=empty role=status>Searching Roblox…</p>')}</div>`;
  }

  async function results(params) {
    let found;
    try {
      found = await roblox.search(wanted(params));
    } catch (err) {
      return card('', `<p class=empty role=alert>${e(err.message)}</p>`);
    }
    if (found.refused) return card('', `<p class=empty role=alert>Roblox didn't accept this search. Try fewer filters.</p>`);
    const next = new URLSearchParams([...params]);
    if (found.next) next.set('cursor', found.next);
    const more = found.next ? `<div class=pages><a href="${e(`/admin/copy?${next}`)}">More results</a></div>` : '';
    if (!found.items.length) return card('', `<p class=empty>Nothing on this page fits.${found.next ? ' There is more to look through.' : ' Try another name or fewer filters.'}</p>${more}`);
    const open = found.items.filter((i) => i.usable && !copier.standing(i.kind, i.id)).length;
    return `<form data-post=/admin/copy/add class="card wide picking">${open ? `<div class=bar>${terms('Copy selected', '<label class=tick><input type=checkbox data-all> Select all</label><output data-picked>0 selected</output>')}</div>` : ''}<ul class=picks>${found.items.map(result).join('')}</ul>${more}</form>`;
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
    const view = Object.hasOwn(VIEWS, params.get('view') ?? '') ? params.get('view') : 'search';
    const c = copier.counts();
    const left = c.waiting + c.working;
    const tabs = Object.entries(VIEWS).map(([id, label]) => `<a href="/admin/copy${id === 'search' ? '' : `?view=${id}`}"${id === view ? ' aria-current=page' : ''}>${label}${id === 'queue' && left ? ` <span>(${left})</span>` : ''}</a>`).join('');
    const now = view === 'queue' ? progress() : null;
    const [skipped, unknown] = ['skipped', 'unknown'].map((n) => whole(params.get(n)) ?? 0);
    const aside = [skipped ? `${many(skipped, 'item')} left out, already on the site or in the queue.` : '', unknown ? `${many(unknown, 'word')} left out, not a Roblox ID or link.` : ''].filter(Boolean).join(' ');
    const body = view === 'paste' ? pasteView() : view === 'copied' ? copiedView(params) : view === 'queue' ? card('', `${aside ? `<p class=note role=status>${aside}</p>` : ''}<div data-live=/admin/copy/progress data-busy=${now.busy ? 1 : 0}>${now.html}</div>`, 'wide') : searchView(params);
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

  function post(lower, f, me) {
    const to = lower.slice('/admin/copy/'.length);
    if (to === 'add') {
      const items = [];
      for (const [k, name] of f) {
        const m = /^item-(asset|bundle)-(\d{1,16})$/.exec(k);
        if (m) items.push({ kind: m[1], id: Number(m[2]), name });
      }
      return enqueue(items, f, me);
    }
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

  return { show, post, progress, results };
}
