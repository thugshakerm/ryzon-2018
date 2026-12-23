(() => {
  const root = document.getElementById('avatar-editor');
  const origin = root.dataset.avatarOrigin;
  const userId = root.dataset.userId;
  const $ = (selector) => root.querySelector(selector);
  const all = (selector) => [...root.querySelectorAll(selector)];
  const PAGE = 8;
  const CATEGORIES = [['Heads', 17], ['Faces', 18], ['Accessories', 0], ['T-Shirts', 2], ['Shirts', 11], ['Pants', 12], ['Gear', 19], ['Packages', 'BodyParts']];
  const PARTS = { head: 'Head', torso: 'Torso', leftArm: 'Left Arm', rightArm: 'Right Arm', leftLeg: 'Left Leg', rightLeg: 'Right Leg' };
  let csrf = '';
  let rules;
  let wardrobe;
  let avatar;
  let outfits = [];
  let category = 0;
  let part = null;
  let redraws = 0;
  const pages = { wardrobe: 0, animations: 0 };

  async function call(path, data) {
    const init = { credentials: 'include' };
    if (data !== undefined) {
      init.method = 'POST';
      init.headers = { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf };
      init.body = JSON.stringify(data);
    }
    let r = await fetch(origin + path, init);
    if (r.status === 403 && r.headers.get('X-CSRF-TOKEN')) {
      csrf = r.headers.get('X-CSRF-TOKEN');
      init.headers['X-CSRF-TOKEN'] = csrf;
      r = await fetch(origin + path, init);
    }
    const reply = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(reply.errors?.[0]?.message ?? 'Something went wrong. Please try again.');
    return reply;
  }

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function showError(text) {
    $('.avatar-error').textContent = text;
    $('.avatar-error').hidden = !text;
  }

  function redraw() {
    const holder = $('#UserAvatar');
    const mine = ++redraws;
    const image = new Image();
    holder.classList.add('loading');
    image.alt = holder.querySelector('img').alt;
    image.onload = () => {
      if (mine !== redraws) return;
      holder.querySelector('img').replaceWith(image);
      holder.classList.remove('loading');
    };
    image.onerror = () => holder.classList.remove('loading');
    image.src = `/avatar-thumbnail/image?userId=${userId}&width=352&height=352&format=png&t=${Date.now()}`;
  }

  async function change(path, data = {}) {
    root.classList.add('busy');
    showError('');
    try {
      await call(path, data);
    } catch (err) {
      showError(err.message);
    }
    try {
      [avatar, outfits] = await Promise.all([call('/v1/avatar'), call('/v1/avatar/outfits').then((r) => r.data)]);
      show();
      redraw();
    } catch (err) {
      showError(err.message);
    }
    root.classList.remove('busy');
  }

  function tile({ image, name, type, action, run }) {
    return el(
      'div',
      { className: 'Asset' },
      el('div', { className: 'AssetThumbnail' }, el('img', { src: image, alt: name, loading: 'lazy', onclick: run }), el('button', { type: 'button', className: 'btn-control-xs', textContent: action, title: `${action} ${name}`, onclick: run })),
      el('div', { className: 'AssetDetails' }, el('div', { className: 'AssetName', textContent: name, title: name }), ...(type ? [el('div', { className: 'AssetType', textContent: `Type: ${type}` })] : [])),
    );
  }

  const picture = (id) => `/asset-thumbnail/image?assetId=${id}&width=110&height=110&format=png`;

  function wearTile(item) {
    const worn = !item.items && avatar.assets.some((a) => a.id === item.id);
    return tile({
      image: item.items ? `/bundle-thumbnail/image?bundleId=${item.id}&width=110&height=110&format=png` : picture(item.id),
      name: item.name,
      action: worn ? 'Remove' : 'Wear',
      run: () => change(item.items ? `/v1/avatar/bundles/${item.id}/wear` : `/v1/avatar/assets/${item.id}/${worn ? 'remove' : 'wear'}`),
    });
  }

  function showList(name, items) {
    const last = Math.max(0, Math.ceil(items.length / PAGE) - 1);
    pages[name] = Math.min(last, pages[name]);
    const go = (step) => () => {
      pages[name] += step;
      showList(name, items);
    };
    const at = pages[name] * PAGE;
    $(`#${name}`).replaceChildren(...(items.length ? items.slice(at, at + PAGE).map(wearTile) : [el('p', { textContent: 'No items here.' })]));
    $(`#${name}-pager`).replaceChildren(
      el('button', { type: 'button', className: 'btn-control-xs', textContent: 'Previous', disabled: pages[name] === 0, onclick: go(-1) }),
      el('span', { textContent: `${pages[name] + 1} / ${last + 1}` }),
      el('button', { type: 'button', className: 'btn-control-xs', textContent: 'Next', disabled: pages[name] === last, onclick: go(1) }),
    );
  }

  function showWardrobe() {
    $('#categories').replaceChildren(
      ...CATEGORIES.map(([name, type]) =>
        el('button', {
          type: 'button',
          className: `AttireCategorySelector${type === category ? ' AttireCategorySelector_Selected' : ''}`,
          textContent: name,
          onclick: () => {
            category = type;
            pages.wardrobe = 0;
            showWardrobe();
          },
        }),
      ),
    );
    const select = $('#AssetTypeDropDownList');
    select.hidden = category !== 0;
    const type = category || Number(select.value);
    showList('wardrobe', category === 'BodyParts' ? wardrobe.bundles.filter((b) => b.kind === category) : wardrobe.assets.filter((a) => a.type === type));
  }

  function showColors() {
    const hex = new Map(rules.basicBodyColorsPalette.map((c) => [c.brickColorId, c.hexColor]));
    for (const region of all('.ColorChooserRegion')) {
      region.style.backgroundColor = hex.get(avatar.bodyColors[`${region.dataset.part}ColorId`]) ?? '#a3a2a5';
    }
    if (!part) return;
    $('#color-title').textContent = `Choose a ${PARTS[part]} Color`;
    $('.ColorPickerContainer').replaceChildren(
      ...rules.basicBodyColorsPalette.map((c) => {
        const item = el('button', {
          type: 'button',
          className: `ColorPickerItem${avatar.bodyColors[`${part}ColorId`] === c.brickColorId ? ' selected' : ''}`,
          title: c.name,
          onclick: () => change('/v1/avatar/set-body-colors', { ...avatar.bodyColors, [`${part}ColorId`]: c.brickColorId }),
        });
        item.style.backgroundColor = c.hexColor;
        return item;
      }),
    );
  }

  function showBody() {
    for (const radio of all('.playerAvatarType input')) {
      radio.checked = radio.value === avatar.playerAvatarType;
      radio.parentElement.classList.toggle('selected', radio.checked);
    }
    for (const holder of all('.scale-holder')) {
      const name = holder.dataset.scale;
      const input = holder.querySelector('input');
      const rule = rules.scales[name];
      Object.assign(input, { min: rule.min, max: rule.max, step: rule.increment, disabled: avatar.playerAvatarType !== 'R15' });
      input.setAttribute('aria-label', holder.firstElementChild.textContent);
      input.value = avatar.scales[name];
      holder.classList.toggle('disabled', input.disabled);
      holder.querySelector('.scale-label').textContent = `${Math.round(input.value * 100)}%`;
    }
  }

  function show() {
    showBody();
    showColors();
    showWardrobe();
    showList('animations', wardrobe.bundles.filter((b) => b.kind === 'AvatarAnimations'));
    $('#wearing').replaceChildren(
      ...(avatar.assets.length
        ? avatar.assets.map((a) => tile({ image: picture(a.id), name: a.name, type: a.assetType.name.replace(/(?!^)([A-Z])/g, ' $1'), action: 'Remove', run: () => change(`/v1/avatar/assets/${a.id}/remove`) }))
        : [el('p', { textContent: 'You are not wearing any items.' })]),
    );
    $('#outfits').replaceChildren(
      ...(outfits.length
        ? outfits.map((o) => {
            const t = tile({ image: `/outfit-thumbnail/image?userOutfitId=${o.id}&width=110&height=110&format=png`, name: o.name, action: 'Wear', run: () => change(`/v1/avatar/outfits/${o.id}/wear`) });
            t.append(el('button', { type: 'button', className: 'btn-control-xs', textContent: 'Delete', onclick: () => change(`/v1/avatar/outfits/${o.id}/delete`) }));
            return t;
          })
        : [el('p', { textContent: 'You have no outfits yet.' })]),
    );
  }

  for (const tab of all('.tab-container button')) {
    tab.onclick = () => {
      for (const t of all('.tab-container button')) t.classList.toggle('tab-active', t === tab);
      for (const page of all('.tab-page')) page.hidden = page.id !== tab.dataset.id;
    };
  }
  for (const radio of all('.playerAvatarType input')) radio.onchange = () => change('/v1/avatar/set-player-avatar-type', { playerAvatarType: radio.value });
  for (const input of all('.scale-input')) {
    input.oninput = () => {
      input.nextElementSibling.textContent = `${Math.round(input.value * 100)}%`;
    };
    input.onchange = () => {
      const { depth, ...scales } = avatar.scales;
      change('/v1/avatar/set-scales', { ...scales, [input.parentElement.dataset.scale]: Number(input.value) });
    };
  }
  for (const region of all('.ColorChooserRegion')) {
    region.tabIndex = 0;
    region.setAttribute('role', 'button');
    region.setAttribute('aria-label', PARTS[region.dataset.part]);
    region.onclick = () => {
      part = region.dataset.part;
      showColors();
      $('#color-picker').hidden = false;
    };
    region.onkeydown = (event) => {
      if (event.key === 'Enter') region.click();
    };
  }
  $('#color-close').onclick = () => {
    part = null;
    $('#color-picker').hidden = true;
  };
  $('#AssetTypeDropDownList').onchange = () => {
    pages.wardrobe = 0;
    showWardrobe();
  };
  $('#redraw').onclick = (event) => {
    event.preventDefault();
    change('/v1/avatar/redraw-thumbnail');
  };
  $('#outfit-form').onsubmit = (event) => {
    event.preventDefault();
    const name = $('#outfit-name').value;
    $('#outfit-name').value = '';
    change('/v1/avatar/outfits/create', { name });
  };

  Promise.all([call('/v1/avatar-rules'), call('/v1/wardrobe'), call('/v1/avatar'), call('/v1/avatar/outfits')])
    .then(([r, w, a, o]) => {
      rules = r;
      wardrobe = w;
      avatar = a;
      outfits = o.data;
      show();
    })
    .catch((err) => showError(err.message));
})();
