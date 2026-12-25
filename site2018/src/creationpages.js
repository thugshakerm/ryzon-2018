import { CREATION_TYPES } from './creations.js';
import { readRaw } from './creator.js';
import { slug } from './games.js';
import { escapeHtml } from './templates.js';

const PICTURE_MAX = 4 * 1024 * 1024;
const EDIT = /^\/build\/(\d+)\/update$/;
const NOTES = { InReview: 'In review. It appears in the catalog once it is approved.', Blocked: 'Not approved' };

export function createCreationPages({ groups, creations, review, membershipOf, templates, page, json, html, csrfOk, form, version, www, cdn, count }) {
  const kindOf = (value) => (Object.hasOwn(CREATION_TYPES, value ?? '') ? Number(value) : 0);
  const member = (user) => membershipOf(user.id) > 0;
  const picture = (item, size) => `${www}/asset-thumbnail/image?assetId=${item.id}&width=${size}&height=${size}&format=png&v=${review.of('creation', item.id)?.reviewed_at ?? 0}`;
  const url = (item) => `${www}/catalog/${item.id}/${slug(item.name)}`;
  const message = '<div class="status-error form-message" role=alert style=display:none></div>';
  const field = (id, label, control) => `<div class=place-field><label class=form-label for=${id}>${label}</label>${control}</div>`;

  function uploadBox(user, type, group) {
    const { label, template } = CREATION_TYPES[type];
    const refused = creations.mayCreate(type, member(user));
    const title = `<h2>Create a ${label}</h2>`;
    if (refused) return `<div class=upload-box>${title}<p>${refused} <a href=/premium/membership>Upgrade</a></p></div>`;
    const help = template ? `<p>Did you use the template? If not, <a href="${cdn('static')}/images/${template}" target=_blank>download it here</a>.</p>` : '';
    return `<form class=upload-box data-upload-to="/build/upload?assetTypeId=${type}${group ? `&amp;groupId=${group.id}` : ''}" data-upload-name=upload-name>${title}${help}<div class=upload-row><label for=upload-file>Find your image:</label><input id=upload-file type=file accept=image/png required></div><div class=upload-row><label for=upload-name>${label} Name:</label><input id=upload-name name=name class="text-box text-box-medium" maxlength=50 required></div>${message}<button type=submit class="btn-medium btn-primary">Upload</button></form>`;
  }

  function rows(user, view, group = null) {
    const type = kindOf(String(view));
    if (!type) return null;
    const { plural } = CREATION_TYPES[type];
    const manage = !group || groups.can(group.id, user.id, 'CanManageItems');
    const list = (group ? creations.ofGroup(group.id, type) : creations.createdBy(user.id, type)).map((item) => {
      const name = escapeHtml(item.name);
      const state = review.state('creation', item.id);
      const edit = `/build/${item.id}/update`;
      const link = state === 'Completed' ? escapeHtml(url(item)) : manage ? edit : '#';
      const status = NOTES[state] ?? (item.price === null ? 'Not for sale' : item.price ? `${count(item.price)} Robux` : 'Free');
      return `<table class=item-table data-item-id=${item.id} data-type=asset><tr><td class=image-col><a href="${link}" class=game-image> <img src="${escapeHtml(picture(item, 69))}" alt="${name}"> </a><td class=name-col><a class="title notranslate" href="${link}">${name}</a><table class=details-table><tr><td class=item-date><span>Created:</span>${new Date(item.created).toLocaleDateString('en-US', { timeZone: 'UTC' })}<tr><td>${status}</table><td class=stats-col-games><div class=totals-label>Total Sales: <span>${count(creations.sales(item.id))}</span></div><td class=edit-col>${manage ? `<a class="roblox-edit-button btn-control btn-control-large" href="${edit}">Configure</a>` : ''}</table>`;
    }).join('');
    return { rows: list, plural, button: group && !groups.can(group.id, user.id, 'CanCreateItems') ? '' : uploadBox(user, type, group) };
  }

  function update(req, res, user, item) {
    const t = templates.pages.develop;
    const state = review.of('creation', item.id);
    const note = state?.state === 'InReview' ? `This ${item.label.toLowerCase()} is in review. Other players will see it once it is approved.` : state?.state === 'Blocked' ? `This ${item.label.toLowerCase()} was not approved: ${escapeHtml(state.reason)}.` : '';
    const seller = item.groupId ? 'The group' : 'You';
    const sale = item.free
      ? `<div class=place-field><label><input type=checkbox name=sell value=true${item.price === null ? '' : ' checked'}> Allow Copying</label><div class=footnote>Anyone can take a free copy.</div></div>`
      : `<div class=place-field><label><input type=checkbox name=sell value=true${item.price === null ? '' : ' checked'}${member(user) ? '' : ' disabled'}> Sell this Item</label>${member(user) ? '' : '<div class=footnote>You must be a Builders Club member to sell items.</div>'}</div>${field('creation-price', `Price in Robux (minimum ${item.minimum}):`, `<input id=creation-price name=price class="text-box text-box-small" inputmode=numeric maxlength=9 value="${item.price ?? item.minimum}">`)}<div class=footnote>The marketplace fee is 30% of the price. ${seller} earn${item.groupId ? 's' : ''} ${item.price ? `${count(creations.earns(item.price))} Robux from each sale` : 'the rest'}.</div>`;
    const content = `<h1>Configure ${item.label}</h1><p>${creations.approved(item.id) ? `<a href="${escapeHtml(url(item))}">${escapeHtml(item.name)}</a>` : escapeHtml(item.name)} (ID ${item.id})${item.groupId ? ` in <a href="/groups/${item.groupId}/${slug(item.groupName)}">${escapeHtml(item.groupName)}</a>` : ''}</p>${item.free ? `<p>Image ID for games: ${item.picture}</p>` : ''}${note ? `<p>${note}</p>` : ''}<img class="place-picture product-picture" alt="" src="${escapeHtml(picture(item, 150))}"><form class=place-form data-post=/build/${item.id}/update data-next=/build/${item.id}/update>${field('creation-name', 'Name:', `<input id=creation-name name=name class="text-box text-box-medium" maxlength=50 required value="${escapeHtml(item.name)}">`)}${field('creation-description', 'Description:', `<textarea id=creation-description name=description class="text-box text-area-medium" rows=5 maxlength=1000>${escapeHtml(item.description)}</textarea>`)}${sale}<br>${message}<button type=submit class="btn-medium btn-primary">Save</button> <a class="btn-medium btn-negative" href="/develop?View=${item.type}">Back</a></form>`;
    html(res, 200, page(req, user, { ...t, title: `Configure ${item.name}`, path: `/build/${item.id}/update` }, `<link rel=stylesheet href=/pages/extra.css?v=${version}><div id=Body class=body-width>${content}</div><script src=/pages/forms.js?v=${version}></script>`));
  }

  async function handle(req, res, lower, user, params) {
    const edit = EDIT.exec(lower);
    if (!edit && lower !== '/build/upload') return false;
    const item = edit ? creations.find(Number(edit[1])) : null;
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (item) return creations.mayManage(item, user.id) ? (update(req, res, user, item), true) : false;
      if (edit) return false;
      res.writeHead(302, { Location: `/develop?View=${kindOf(params.get('assettypeid')) || 11}` });
      res.end();
      return true;
    }
    if (req.method !== 'POST') return false;
    if (!csrfOk(req, res)) return true;
    let result;
    let answer;
    if (edit) {
      if (!item || !creations.mayManage(item, user.id)) return json(res, 403, { success: false, message: 'You cannot change this item.' }), true;
      const f = await form(req);
      result = creations.configure(item, { name: f.get('name'), description: f.get('description'), sell: f.get('sell') === 'true', price: f.get('price'), member: member(user) });
      answer = { success: true, message: 'Saved.' };
    } else {
      const type = kindOf(params.get('assettypeid'));
      const groupId = params.has('groupid') ? Number(params.get('groupid')) || -1 : null;
      result = creations.create(user, { type, name: params.get('name'), member: member(user), groupId }, await readRaw(req, PICTURE_MAX));
      answer = { success: true, id: result.id, next: groupId && !groups.can(groupId, user.id, 'CanManageItems') ? `/develop/groups/${groupId}?View=${type}` : `/build/${result.id}/update` };
    }
    json(res, result.error ? 400 : 200, result.error ? { success: false, message: result.error } : answer);
    return true;
  }

  return { handle, rows, url };
}
