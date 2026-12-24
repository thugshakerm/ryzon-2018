(function () {
  'use strict';

  var host = document.getElementById('mirror');
  var root = host.shadowRoot;
  if (!root) {
    var template = host.querySelector('template');
    root = host.attachShadow({ mode: 'open' });
    root.appendChild(template.content);
  }
  var shop = root.querySelector('.shop');
  var form = root.querySelector('.search-bars');
  var list = root.querySelector('.item-cards-stackable');
  var status = root.querySelector('.says');
  var spinner = root.querySelector('.spinner');
  var crumbs = root.querySelector('.breadcrumb-container');
  var dialog = root.querySelector('dialog');
  var sell = dialog.querySelector('form');
  var several = root.querySelector('[data-several]');
  var chosen = root.querySelector('.chosen');
  var alarm = sell.querySelector('[role=alert]');
  var remove = sell.querySelector('[data-remove]');
  var view = sell.querySelector('.view');
  var submit = sell.querySelector('button[type=submit]');
  var type = host.getAttribute('data-type');
  var order = host.getAttribute('data-order');
  var picked = new Map();
  var picking = false;
  var asking = null;
  var next = null;
  var round = 0;
  var target = [];
  var timer = 0;
  var typing = 0;
  var token = '';

  function key(item) {
    return item.kind + '-' + item.id;
  }
  function facts(tile) {
    return JSON.parse(tile.getAttribute('data-item'));
  }
  function tileOf(name) {
    return tiles().find(function (tile) {
      return key(facts(tile)) === name;
    });
  }
  function tiles() {
    return Array.from(list.querySelectorAll('.item-card-container'));
  }
  function on(name) {
    return root.querySelector('.search-options [name=' + name + ']:checked').value;
  }
  function field(name) {
    return root.querySelector('.search-options [name=' + name + ']').value.trim();
  }

  function query() {
    var out = new URLSearchParams();
    var word = form.elements.q.value.trim();
    var price = on('price');
    if (word) out.set('q', word);
    if (type !== 'all') out.set('type', type);
    if (order !== '1') out.set('order', order);
    if (price === 'free') {
      out.set('min', '0');
      out.set('max', '0');
    } else if (price === 'range') ['min', 'max'].forEach(function (name) {
      if (field(name)) out.set(name, field(name));
    });
    if (on('unavailable') === 'hide') out.set('unavailable', 'hide');
    if (on('old') === '0') out.set('old', '0');
    return out;
  }

  function say(text, again) {
    status.textContent = text;
    status.hidden = !text;
    spinner.hidden = Boolean(text);
    if (!again) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-control-sm';
    button.textContent = 'Try Again';
    button.addEventListener('click', load);
    status.appendChild(button);
  }

  function near() {
    return list.getBoundingClientRect().bottom < window.innerHeight + (window.scrollY > 40 ? 400 : -20);
  }

  function pauseHere() {
    say(on('old') === '1' ? 'Nothing from 2018 or earlier on these pages.' : 'Nothing here fits the 2018 client.', true);
    status.querySelector('button').textContent = 'Keep Looking';
  }

  function place() {
    var trail = [];
    root.querySelectorAll('.panel').forEach(function (panel) {
      var links = Array.from(panel.querySelectorAll('[data-type]'));
      var hit = links.find(function (a) {
        return a.getAttribute('data-type') === type;
      });
      var menu = panel.querySelector('.panel-collapse');
      links.forEach(function (a) {
        a.classList.toggle('active', a === hit);
      });
      if (menu) {
        menu.classList.toggle('in', Boolean(hit));
        panel.querySelector('.toggle-submenu').className = 'toggle-submenu ' + (hit ? 'icon-minus' : 'icon-plus');
      }
      if (hit) trail = hit === links[0] ? [links[0]] : [links[0], hit];
    });
    crumbs.textContent = '';
    trail.forEach(function (a, i) {
      var li = document.createElement('li');
      if (i) {
        var arrow = document.createElement('span');
        arrow.className = 'icon-right-16x16';
        li.appendChild(arrow);
        li.appendChild(document.createTextNode(' '));
      }
      var link = document.createElement('a');
      link.href = '#';
      link.className = 'text-link breadcrumb-link';
      link.setAttribute('data-type', a.getAttribute('data-type'));
      link.textContent = a.textContent.trim().replace('View All Items', 'All Categories');
      li.appendChild(link);
      crumbs.appendChild(li);
    });
    root.querySelector('[data-drop=type] .rbx-selection-label').textContent = trail[0].textContent.trim().replace('View All Items', 'All Categories');
  }

  function load() {
    if (asking) return;
    var mine = round;
    var ask = query();
    if (next) ask.set('cursor', next);
    asking = new AbortController();
    say('');
    fetch('/admin/copy/results?' + ask, { credentials: 'same-origin', signal: asking.signal }).then(function (res) {
      return res.json();
    }).then(function (data) {
      if (mine !== round) return;
      asking = null;
      if (data.error) return say(data.error, true);
      var known = new Set(tiles().map(function (tile) {
        return key(facts(tile));
      }));
      var holder = document.createElement('ul');
      holder.innerHTML = data.html;
      Array.from(holder.children).forEach(function (li) {
        if (!known.has(key(facts(li.querySelector('[data-item]'))))) list.appendChild(li);
      });
      next = data.next;
      if (picking) tiles().forEach(press);
      if (next) {
        say('');
        if (!data.count) return pauseHere();
        if (near()) load();
      } else say(list.children.length ? "That's everything Roblox has here." : 'No items found.');
      watch();
    }).catch(function (error) {
      if (mine !== round || error.name === 'AbortError') return;
      asking = null;
      say("Roblox's catalog didn't load.", true);
    });
  }

  function restart() {
    round++;
    if (asking) asking.abort();
    asking = null;
    next = null;
    list.textContent = '';
    place();
    var words = String(query());
    history.replaceState(null, '', '/admin/copy' + (words ? '?' + words : ''));
    load();
  }

  function paint(tile, state) {
    var item = facts(tile);
    item.here = state.here;
    tile.setAttribute('data-item', JSON.stringify(item));
    tile.querySelector('.mark').innerHTML = state.html;
    if (state.here.name) tile.querySelector('.item-card-name').textContent = state.here.name;
    if (state.here.name) tile.querySelector('.item-card-name').title = state.here.name;
  }

  function refresh(names) {
    return fetch('/admin/copy/states?items=' + names.join(','), { credentials: 'same-origin' }).then(function (res) {
      return res.json();
    }).then(function (states) {
      Object.keys(states).forEach(function (name) {
        var tile = tileOf(name);
        if (tile) paint(tile, states[name]);
      });
    });
  }

  function watch() {
    clearTimeout(timer);
    var busy = tiles().map(facts).filter(function (item) {
      return item.here.state === 'waiting' || item.here.state === 'working';
    }).map(key).slice(0, 200);
    if (!busy.length) return;
    timer = setTimeout(function () {
      refresh(busy).then(watch, watch);
    }, 250);
  }

  function send(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-TOKEN': token, 'Content-Type': 'application/x-www-form-urlencoded' }, body: String(body) }).then(function (res) {
      var fresh = res.headers.get('X-CSRF-TOKEN');
      if (res.status === 403 && fresh && fresh !== token) {
        token = fresh;
        return send(url, body);
      }
      return res.json().catch(function () {
        return {};
      }).then(function (data) {
        if (!res.ok || !data.success) throw new Error(data.message || 'Something went wrong. Try again.');
        return data;
      });
    });
  }

  function fail(text) {
    alarm.textContent = text;
    alarm.hidden = !text;
  }

  function mode() {
    var on = sell.querySelector('[name=mode]:checked');
    return on ? on.value : '';
  }

  function own(item) {
    return item.limited || item.price ? true : !item.offSale && item.price === 0 && mode() === 'sale';
  }

  function settle() {
    var one = target.length === 1 ? target[0] : null;
    var way = mode();
    var limited = way === 'limited' || way === 'limitedu';
    var here = one && one.here.mode;
    var price = sell.elements.price;
    var stock = sell.elements.stock;
    price.closest('[data-box]').hidden = way === 'off' || !way;
    stock.closest('[data-box]').hidden = !limited;
    price.placeholder = one && !here && !own(one) ? 'Needed' : here && !limited ? 'For example 100' : 'Same as Roblox';
    stock.placeholder = here ? 'For example 100' : 'Automatic';
    var note = '';
    if (way === 'limited' || way === 'limitedu') {
      if (one && one.here.sold !== undefined) note = one.here.sold.toLocaleString('en-US') + ' of ' + one.here.stock.toLocaleString('en-US') + ' sold so far.';
      else if (here) note = 'Once it is limited, it stays limited. Players who own it keep their copy.';
      else note = "Leave a box empty to use Roblox's price or an automatic quantity.";
    } else if (way === 'sale' && !here) note = 'Leave the price empty to use the one on Roblox. 0 makes it free.';
    sell.querySelector('.sell-note').textContent = note;
  }

  function open(items) {
    target = items;
    var one = items.length === 1 ? items[0] : null;
    var here = one ? one.here : {};
    var fixed = here.mode && here.mode.indexOf('limited') === 0 ? here.mode : '';
    var bundle = items.some(function (item) {
      return item.kind === 'bundle';
    });
    var locked = here.state === 'saved' || here.state === 'waiting' || here.state === 'working';
    var image = sell.querySelector('.modal-thumb');
    image.hidden = !one;
    if (one) image.src = tileOf(key(one)).querySelector('.item-card-thumb').src;
    image.parentElement.hidden = !one;
    sell.querySelector('h4').textContent = one ? here.name || one.name : items.length + ' items';
    sell.querySelector('.by').textContent = one ? one.type + ' by ' + (one.creator || 'Roblox') : 'They all get the same choice.';
    sell.querySelectorAll('[name=mode]').forEach(function (radio) {
      var limited = radio.value.indexOf('limited') === 0;
      radio.disabled = locked || (limited && bundle) || Boolean(fixed && radio.value !== fixed && radio.value !== 'off');
      radio.checked = false;
    });
    var first = here.mode ? (fixed && !here.live ? 'off' : here.mode) : one ? one.limited || (one.offSale ? 'off' : 'sale') : 'sale';
    if (bundle && first.indexOf('limited') === 0) first = 'off';
    if (!locked) sell.querySelector('[name=mode][value=' + first + ']').checked = true;
    sell.querySelector('.words').hidden = !one || locked;
    sell.elements.name.value = one ? here.name || one.name : '';
    sell.elements.description.value = one ? (here.name ? here.about : one.about) : '';
    sell.elements.price.value = here.mode ? (here.price === null ? '' : here.price) : one && one.price !== null && !one.limited ? one.price : '';
    sell.elements.stock.value = here.stock || '';
    submit.textContent = here.mode ? 'Save' : one ? 'Add to Ryzon' : 'Add ' + items.length + ' to Ryzon';
    submit.hidden = locked;
    remove.hidden = here.state !== 'copied';
    view.hidden = !one || (here.state !== 'copied' && here.state !== 'site');
    if (one) view.href = (one.kind === 'bundle' ? '/bundles/' : '/catalog/') + one.id + '/item';
    fail('');
    settle();
    if (locked) sell.querySelector('.sell-note').textContent = here.state === 'saved' ? 'Its file is already saved.' : 'It is being added right now.';
    else if (here.state === 'failed') fail(here.note);
    if (one && !here.mode && !locked) fetch('/admin/copy/ready?item=' + key(one), { credentials: 'same-origin' }).catch(function () {});
    dialog.showModal();
  }

  function whole(input) {
    return !input.value.trim() || /^[\d\s,.]+$/.test(input.value);
  }

  sell.addEventListener('change', settle);
  sell.addEventListener('submit', function (event) {
    event.preventDefault();
    var way = mode();
    var limited = way.indexOf('limited') === 0;
    var price = sell.elements.price;
    var stock = sell.elements.stock;
    var one = target.length === 1 ? target[0] : null;
    if (way !== 'off' && !whole(price)) return fail('The price has to be a whole number.');
    if (limited && !whole(stock)) return fail('The quantity has to be a whole number.');
    if (way !== 'off' && one && !one.here.mode && !own(one) && !price.value.trim()) {
      price.focus();
      return fail("Roblox doesn't sell this one, so type a price.");
    }
    var names = target.map(key);
    var body = new URLSearchParams({ items: names.join(','), mode: way });
    if (way !== 'off') body.set('price', price.value.replace(/[\s,.]/g, ''));
    if (limited) body.set('stock', stock.value.replace(/[\s,.]/g, ''));
    if (one) {
      if (!sell.elements.name.value.trim()) return fail('It needs a name.');
      body.set('name', sell.elements.name.value);
      body.set('description', sell.elements.description.value);
    }
    submit.disabled = true;
    fail('');
    send('/admin/copy/set', body).then(function (data) {
      if (!one) stop();
      if (data.message && !one) fail(data.message);
      else dialog.close();
      return refresh(names).then(watch, watch);
    }).catch(function (error) {
      fail(error.message);
    }).then(function () {
      submit.disabled = false;
    });
  });
  remove.addEventListener('click', function () {
    var one = target[0];
    if (!window.confirm('Remove ' + one.name + ' from Ryzon?')) return;
    remove.disabled = true;
    send('/admin/copy/' + one.kind + '/' + one.id + '/remove', '').then(function () {
      dialog.close();
      return refresh([key(one)]);
    }).catch(function (error) {
      fail(error.message);
    }).then(function () {
      remove.disabled = false;
    });
  });
  dialog.querySelector('.close').addEventListener('click', function () {
    dialog.close();
  });
  dialog.addEventListener('mousedown', function (event) {
    if (event.target === dialog) dialog.close();
  });

  function press(tile) {
    if (picking) tile.setAttribute('aria-pressed', String(picked.has(key(facts(tile)))));
    else tile.removeAttribute('aria-pressed');
  }
  function count() {
    several.setAttribute('aria-pressed', String(picking));
    several.textContent = picking ? 'Stop Selecting' : 'Select Several';
    chosen.hidden = !picking;
    chosen.querySelector('span').textContent = picked.size ? picked.size + ' selected' : 'Click the items you want';
    chosen.querySelectorAll('button').forEach(function (button) {
      button.disabled = !picked.size;
    });
    tiles().forEach(press);
  }
  function stop() {
    picking = false;
    picked.clear();
    count();
  }
  several.addEventListener('click', function () {
    if (picking) return stop();
    picking = true;
    count();
  });
  chosen.querySelector('[data-none]').addEventListener('click', function () {
    picked.clear();
    count();
  });
  chosen.querySelector('[data-sell]').addEventListener('click', function () {
    open(Array.from(picked.values()));
  });
  list.addEventListener('click', function (event) {
    var tile = event.target.closest('.item-card-container');
    if (!tile || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    var item = facts(tile);
    if (!picking) return open([item]);
    if (picked.has(key(item))) picked.delete(key(item));
    else if (picked.size < 200) picked.set(key(item), item);
    count();
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearTimeout(typing);
    restart();
  });
  function menus(name) {
    root.querySelectorAll('[data-menu]').forEach(function (menu) {
      var shown = menu.getAttribute('data-menu') === name && !menu.classList.contains('open');
      menu.classList.toggle('open', shown);
      root.querySelector('[data-drop=' + menu.getAttribute('data-menu') + ']').setAttribute('aria-expanded', String(shown));
    });
  }
  shop.addEventListener('click', function (event) {
    var drop = event.target.closest('[data-drop]');
    if (drop) return menus(drop.getAttribute('data-drop'));
    var option = event.target.closest('[data-value]');
    menus('');
    if (option) {
      event.preventDefault();
      if (option.closest('[data-menu]').getAttribute('data-menu') === 'type') type = option.getAttribute('data-value');
      else {
        order = option.getAttribute('data-value');
        root.querySelector('[data-drop=order] .rbx-selection-label').textContent = option.textContent;
        if (order === '3') root.getElementById('old-0').checked = true;
      }
      return restart();
    }
    var link = event.target.closest('[data-type]');
    if (!link) return;
    event.preventDefault();
    type = link.getAttribute('data-type');
    if (!link.classList.contains('panel-heading')) shop.classList.remove('searching');
    restart();
  });
  document.addEventListener('click', function (event) {
    if (!host.contains(event.target)) menus('');
  });
  shop.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') menus('');
    if (event.key === 'Enter' && /^(min|max)$/.test(event.target.name)) range();
  });
  function range() {
    root.getElementById('price-range').checked = true;
    restart();
  }
  root.querySelector('[data-go]').addEventListener('click', range);
  root.querySelector('.search-options').addEventListener('change', function (event) {
    if (event.target.type === 'radio' && (event.target.value !== 'range' || field('min') || field('max'))) restart();
  });
  root.querySelector('.mobile-menu-button').addEventListener('click', function () {
    shop.classList.toggle('searching');
  });
  form.elements.q.addEventListener('input', function () {
    clearTimeout(typing);
    typing = setTimeout(restart, 500);
  });
  window.addEventListener('scroll', function () {
    if (next && !asking && near()) load();
  }, { passive: true });
  place();
  load();
})();
