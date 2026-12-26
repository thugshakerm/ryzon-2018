import { readRaw } from './creator.js';
import { slug } from './games.js';
import { KINDS } from './products.js';
import { escapeHtml, render } from './templates.js';

const PICTURE_MAX = 4 * 1024 * 1024;
const VIEWS = { 21: 'badge', 34: 'pass' };
const REMOVE = { '/badges/revoke': 'badge', '/game-pass/revoke': 'pass' };
const PAGE = /^\/(badges|game-pass)\/(\d+)(?:\/.*)?$/;
const EDIT = /^\/products\/(\d+)\/(update|picture)$/;

export function productUrl(www, item) {
  return `${www}/${KINDS[item.kind].path}/${item.id}/${slug(item.name)}`;
}

export function createProductPages({ groups, economy, review, products, games, templates, page, json, html, csrfOk, form, version, count, day, placeImage, gameUrl, profileUrl, www, now }) {
  const picture = (id, size) => `${www}/asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}&format=png&v=${products.find(id)?.updated ?? 0}-${review.of('product', id)?.id ?? 0}`;
  const message = '<div class="status-error form-message" role=alert style=display:none></div>';
  const field = (id, label, control) => `<div class=place-field><label class=form-label for=${id}>${label}</label>${control}</div>`;
  const submit = (label) => `${message}<button type=submit class="btn-medium btn-primary">${label}</button>`;
  const texts = (item) => `${field('product-name', 'Name:', `<input id=product-name name=name class="text-box text-box-medium" maxlength=50 required value="${escapeHtml(item.name ?? '')}">`)}${field('product-description', 'Description:', `<textarea id=product-description name=description class="text-box text-area-medium" rows=5 maxlength=1000>${escapeHtml(item.description ?? '')}</textarea>`)}`;
  const legacy = (req, res, user, info, content) => {
    const t = templates.pages.develop;
    html(res, 200, page(req, user, { ...t, ...info }, `<link rel=stylesheet href=/pages/extra.css?v=${version}><div id=Body class=body-width>${content}</div><script src=/pages/forms.js?v=${version}></script>`));
  };

  function priceBox(user, item) {
    const box = (text, button) => `<div class="clearfix price-container"><div class="price-container-text">${text}</div><div class="action-button">${button}</div></div>`;
    if (products.owns(user.id, item.id)) return box('<div class="item-first-line">Item Owned</div>', `<a href="/users/${user.id}/inventory#!/game-passes" class="btn-fixed-width-lg btn-control-lg">Inventory</a>`);
    if (!item.active) return box('<div class="item-first-line">This item is not currently for sale.</div>', '<button type="button" class="btn-fixed-width-lg btn-primary-lg" disabled>Buy</button>');
    const price = item.price ? `<div class="icon-text-wrapper clearfix icon-robux-price-container"><span class="icon-robux"></span><span class="text-robux-lg">${count(item.price)}</span></div>` : '<span class="text-robux-lg">Free</span>';
    return box(`<div class="text-label field-label price-label">Price</div><div class="price-info">${price}</div>`, `<button type="button" class="btn-fixed-width-lg btn-primary-lg PurchaseButton" data-button-type="main" data-button-action="${item.price ? 'buy' : 'get'}">${item.price ? 'Buy' : 'Get'}</button>`);
  }

  function detail(req, user, item) {
    const t = templates.pages[item.kind === 'badge' ? 'badge' : 'gamepass'];
    const place = games.game(item.placeId);
    const links = [];
    if (products.mayManage(item, user.id)) links.push(`<li><a href="/products/${item.id}/update">Configure</a></li>`);
    if (products.owns(user.id, item.id)) links.push('<li><a id="delete-item" href="javascript:">Delete from Inventory</a></li>');
    const menu = links.length ? `<div id="item-context-menu"><a class="rbx-menu-item item-context-menu" data-toggle="popover" data-bind="popover-content"><span class="icon-more"></span></a><div class="rbx-popover-content" data-toggle="popover-content"><ul class="dropdown-menu" role="menu">${links.join('')}</ul></div></div>` : '';
    const content = render(t.content, {
      itemId: item.id, itemName: item.name, typeName: item.typeName, creatorName: item.creatorName, creatorId: item.groupId ?? item.creatorId, price: item.price, creatorUrl: item.groupId ? `${www}/groups/${item.groupId}/${slug(item.creatorName)}` : profileUrl(item.creatorId), userId: user.id,
      currentTime: new Date(now()).toISOString(), deleteUrl: `/${KINDS[item.kind].path}/revoke`, itemImage: picture(item.id, 150), itemUrl: productUrl(www, item), balance: user.robux,
      placeUrl: place ? gameUrl(place) : '', placeName: place?.name ?? '', placeImage: placeImage(item.placeId, 150, 150), priceBox: priceBox(user, item), itemDescription: item.description, updated: day(item.updated), menu,
    });
    return page(req, user, { ...t, title: item.name, path: productUrl('', item) }, content);
  }

  function passCards(user, placeId) {
    return products.ofPlace(placeId, 'pass').filter((p) => p.active || products.owns(user.id, p.id)).map((p) => {
      const owned = products.owns(user.id, p.id);
      const url = escapeHtml(productUrl(www, p));
      const name = escapeHtml(p.name);
      const buy = `<button class="PurchaseButton btn-buy-md btn-full-width rbx-gear-passes-purchase rbx-item-buy" data-item-id=${p.id} data-item-name="${name}" data-product-id=${p.id} data-expected-price=${p.price} data-asset-type="Game Pass" data-bc-requirement=0 data-expected-seller-id=${p.groupId ?? p.creatorId} data-seller-name="${escapeHtml(p.creatorName)}" data-expected-currency=1 data-button-type=main data-button-action=${p.price ? 'buy' : 'get'}><span>${p.price ? 'Buy' : 'Get'}</span></button>`;
      return `<li class="list-item real-game-pass"><div class=store-card><a href="${url}" class=gear-passes-asset><img alt="${name}" src="${escapeHtml(picture(p.id, 150))}"></a><div class=store-card-caption><div class="text-overflow store-card-name" title="${name}">${name}</div><div class=store-card-price>${p.price ? `<span class=icon-robux-16x16></span><span class=text-robux>${count(p.price)}</span>` : '<span class=text-robux>Free</span>'}</div><div class=store-card-footer>${owned ? '<h5 class=rbx-purchased>Owned</h5>' : buy}</div></div></div></li>`;
    }).join('');
  }

  function badgeRows(placeId) {
    const list = products.ofPlace(placeId, 'badge').filter((b) => b.active);
    if (!list.length) return '';
    const stat = (label, value) => `<li><div class=text-label>${label}</div><div class=badge-stats-info>${value}</div></li>`;
    const visits = games.game(placeId)?.visits ?? 0;
    const rows = list.map((b) => {
      const url = escapeHtml(productUrl(www, b));
      const { total, recent } = products.stats(b.id);
      const rarity = visits ? Math.min(100, (total / visits) * 100).toFixed(1) : '0.0';
      return `<li class="stack-row badge-row"><div class=badge-image><a href="${url}"><img src="${escapeHtml(picture(b.id, 150))}" alt="${escapeHtml(b.name)}"></a></div><div class=badge-content><div class=badge-data-container><div class="font-header-2 badge-name">${escapeHtml(b.name)}</div><p class=para-overflow>${escapeHtml(b.description)}</p></div><ul class=badge-stats-container>${stat('Rarity', `${rarity}%`)}${stat('Won Yesterday', count(recent))}${stat('Won Ever', count(total))}</ul></div></li>`;
    }).join('');
    return `<div class="stack badge-container game-badges-list"><div class=container-header><h3>Game Badges</h3></div><ul class=stack-list>${rows}</ul></div>`;
  }

  function creations(user, view, group = null) {
    const kind = VIEWS[view];
    if (!kind) return null;
    const { label, plural } = KINDS[kind];
    const owned = group ? games.ofGroup(group.id) : null;
    const mine = group ? owned.flatMap((g) => products.ofPlace(g.id, kind)) : products.createdBy(user.id, kind);
    const manage = !group || groups.can(group.id, user.id, 'CanManageGroupGames');
    const rows = mine.map((p) => {
      const url = escapeHtml(productUrl(www, p));
      const name = escapeHtml(p.name);
      const place = games.game(p.placeId);
      return `<table class=item-table data-item-id=${p.id} data-type=${kind}><tr><td class=image-col><a href="${url}" class=game-image> <img src="${escapeHtml(picture(p.id, 69))}" alt="${name}"> </a><td class=name-col><a class="title notranslate" href="${url}">${name}</a><table class=details-table><tr><td class=item-date><span>Updated:</span>${new Date(p.updated).toLocaleDateString('en-US', { timeZone: 'UTC' })}</table><td class=stats-col-games><div class=totals-label>${kind === 'badge' ? 'Won Ever' : 'Total Sales'}:<span>${count(kind === 'badge' ? products.stats(p.id).total : economy.passSales(p.id))}</span></div><div class=totals-label>${escapeHtml(place?.name ?? '')}</div><td class=edit-col><a class="btn-control btn-control-large" href=/products/${p.id}/update>Edit</a></table><div class=separator></div>`;
    }).join('');
    return { rows, plural, button: manage ? `<a href="/products/create?type=${kind}${group ? `&amp;groupId=${group.id}` : ''}" class="create-new-button btn-medium btn-primary">Create ${label}</a>` : '' };
  }

  function create(req, res, user, kind, group) {
    const { label } = KINDS[kind];
    const places = group ? games.ofGroup(group.id) : games.createdBy(user.id);
    const options = places.map((g) => `<option value=${g.id}>${escapeHtml(g.name)}</option>`).join('');
    const body = places.length
      ? `<form class=place-form data-post=/products/create><input type=hidden name=kind value=${kind}>${field('product-place', 'Place:', `<select id=product-place name=placeid class=form-select>${options}</select>`)}${texts({})}${field('product-picture', 'Picture (PNG):', '<input id=product-picture type=file accept=image/png data-upload=picture>')}${submit(`Create ${label}`)} <a class="btn-medium btn-negative" href="/develop?View=${KINDS[kind].type}">Cancel</a></form>`
      : `<p>${group ? 'This group needs' : 'You need'} a place first. <a href="/places/create${group ? `?groupId=${group.id}` : ''}">Create New Place</a></p>`;
    legacy(req, res, user, { title: `Create ${label}`, path: '/products/create' }, `<h1>Create a ${label}</h1>${body}`);
  }

  function update(req, res, user, item) {
    const name = escapeHtml(item.name);
    const label = item.kind === 'badge' ? 'Badge can be earned' : 'Item is for sale';
    legacy(req, res, user, { title: `Configure ${item.name}`, path: `/products/${item.id}/update` }, `<h1>Configure ${item.typeName}</h1><p><a href="${escapeHtml(productUrl(www, item))}">${name}</a> (ID ${item.id})</p><form class=place-form data-post=/products/${item.id}/update>${texts(item)}${item.kind === 'pass' ? field('product-price', 'Price in Robux (0 for free):', `<input id=product-price name=price type=number min=0 max=1000000000 class="text-box text-box-small" value=${item.price}>`) : ''}<div class=place-field><label><input type=checkbox name=active value=true${item.active ? ' checked' : ''}> ${label}</label></div>${submit('Save')}</form><form class=place-form data-upload-to=/products/${item.id}/picture><h2>Picture</h2><img class="place-picture product-picture" alt="${name}" src="${escapeHtml(picture(item.id, 150))}"><p>${escapeHtml(review.note('product', item.id))}</p>${field('new-picture', 'Upload a PNG picture:', '<input id=new-picture type=file accept=image/png required>')}${submit('Upload')}</form><p><a class="btn-control btn-control-medium" href="/develop?View=${item.type}">Back To Develop</a></p>`);
  }

  async function post(req, res, lower, user, params) {
    if (lower === '/api/item.ashx' && params.get('rqtype') === 'purchase') {
      const item = products.find(Number(params.get('productid')), 'pass');
      if (!item) return false;
      if (!csrfOk(req, res)) return true;
      const failed = (title, errorMsg) => json(res, 200, { statusCode: 500, showDivID: 'TransactionFailureView', title, errorMsg });
      if (!item.active) failed('Error', 'This item is not available.');
      else {
        const price = Number(params.get('expectedprice'));
        const answer = products.owns(user.id, item.id) ? { owned: true } : economy.buyPass(user.id, item, price, () => products.give(user.id, item.id));
        if (answer.owned) failed('Item Owned', 'You already own this item.');
        else if (answer.shortfall) json(res, 200, { statusCode: 500, showDivID: 'InsufficientFundsView', title: 'Insufficient Funds', shortfallPrice: answer.shortfall, currentPrice: price, currentCurrency: 1, source: 'item' });
        else if (answer.error && 'price' in answer) json(res, 200, { statusCode: 500, showDivID: 'PriceChangedView', title: 'Item Price Has Changed', expectedPrice: price, currentPrice: answer.price, expectedCurrency: 1, currentCurrency: 1, balanceAfterSale: economy.balance(user.id) - answer.price, AssetID: item.id });
        else if (answer.error) failed('Error', answer.error);
        else json(res, 200, { statusCode: 200, Price: answer.price, AssetID: item.id, AssetName: item.name, AssetType: item.typeName, AssetIsWearable: false, SellerName: item.creatorName, TransactionVerb: 'bought', IsMultiPrivateSale: false });
      }
      return true;
    }
    const edit = EDIT.exec(lower);
    if (!REMOVE[lower] && !edit && lower !== '/products/create') return false;
    if (!csrfOk(req, res)) return true;
    if (REMOVE[lower]) {
      const item = products.find(Number((await form(req)).get('id')), REMOVE[lower]);
      json(res, 200, { isValid: Boolean(item) && products.take(user.id, item.id) });
      return true;
    }
    let result;
    let answer = { success: true, message: 'Saved.' };
    if (!edit) {
      const f = await form(req);
      result = products.create(user, { kind: f.get('kind'), place: games.game(Number(f.get('placeid'))), name: f.get('name'), description: f.get('description') });
      answer = { success: true, id: result.id, upload: `/products/${result.id}/picture`, next: `/products/${result.id}/update` };
    } else {
      const item = products.find(Number(edit[1]));
      if (!item || !products.mayManage(item, user.id)) return json(res, 403, { success: false, message: 'You cannot change this item.' }), true;
      if (edit[2] === 'picture') {
        result = products.setPicture(item.id, await readRaw(req, PICTURE_MAX));
        if (!result.error) {
          review.submit('product', item.id, user.id);
          answer = { success: true, message: 'Uploaded. It is now in review.' };
        }
      }
      else {
        const f = await form(req);
        result = products.configure(item.id, { name: f.get('name'), description: f.get('description'), active: f.get('active') === 'true', price: f.get('price') });
      }
    }
    json(res, result.error ? 400 : 200, result.error ? { success: false, message: result.error } : answer);
    return true;
  }

  async function handle(req, res, lower, user, params) {
    if (req.method === 'POST') return post(req, res, lower, user, params);
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const shown = PAGE.exec(lower);
    if (shown) {
      const item = products.find(Number(shown[2]), shown[1] === 'badges' ? 'badge' : 'pass');
      return item ? (html(res, 200, detail(req, user, item)), true) : false;
    }
    if (lower === '/products/create') {
      const wanted = Number(params.get('groupid')) || 0;
      if (wanted && !groups.can(wanted, user.id, 'CanManageGroupGames')) return false;
      return create(req, res, user, Object.hasOwn(KINDS, params.get('type') ?? '') ? params.get('type') : 'pass', wanted ? groups.get(wanted) : null), true;
    }
    const edit = EDIT.exec(lower);
    if (edit?.[2] === 'update') {
      const item = products.find(Number(edit[1]));
      return item && products.mayManage(item, user.id) ? (update(req, res, user, item), true) : false;
    }
    if (lower === '/games/getgamepassesinnerpartial') return html(res, 200, passCards(user, Number(params.get('placeid')))), true;
    if (lower === '/games/getpromotedproductsinnerpartial') return html(res, 200, ''), true;
    return false;
  }

  return { handle, badgeRows, creations, picture };
}
