(function () {
  'use strict';

  var narrow = window.matchMedia('(max-width: 760px)');
  var flip = function () {
    document.body.classList.toggle('slim');
  };
  document.getElementById('toggle').addEventListener('click', flip);
  document.getElementById('shade').addEventListener('click', flip);
  narrow.addEventListener('change', function () {
    document.body.classList.remove('slim');
  });

  var palette = document.getElementById('palette');
  var input = palette.querySelector('input');
  var list = palette.querySelector('ul');
  var pages = Array.from(document.querySelectorAll('#side nav a')).map(function (a) {
    return { label: a.querySelector('span').textContent, href: a.getAttribute('href') };
  });
  var chosen = 0;

  function mark(index) {
    var links = list.querySelectorAll('a');
    if (!links.length) return;
    chosen = (index + links.length) % links.length;
    links.forEach(function (a, i) {
      a.classList.toggle('on', i === chosen);
    });
    links[chosen].scrollIntoView({ block: 'nearest' });
  }

  function fill() {
    var word = input.value.trim();
    var found = pages.filter(function (p) {
      return p.label.toLowerCase().indexOf(word.toLowerCase()) >= 0;
    });
    if (word) found.push({ label: 'Find the user “' + word + '”', href: '/admin/users?q=' + encodeURIComponent(word) });
    list.textContent = '';
    found.forEach(function (p) {
      var item = document.createElement('li');
      var a = document.createElement('a');
      a.href = p.href;
      a.textContent = p.label;
      item.appendChild(a);
      list.appendChild(item);
    });
    mark(0);
  }

  function open() {
    input.value = '';
    fill();
    if (!palette.open) palette.showModal();
    input.focus();
  }

  document.getElementById('find').addEventListener('click', open);
  input.addEventListener('input', fill);
  input.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowDown') mark(chosen + 1);
    else if (event.key === 'ArrowUp') mark(chosen - 1);
    else if (event.key === 'Enter') list.querySelectorAll('a')[chosen].click();
    else return;
    event.preventDefault();
  });
  palette.addEventListener('click', function (event) {
    if (event.target === palette) palette.close();
  });
  document.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      open();
    }
  });

  var live = document.querySelector('[data-live]');
  function refresh() {
    fetch(live.getAttribute('data-live'), { credentials: 'same-origin' }).then(function (res) {
      return res.json();
    }).then(function (data) {
      if (!live.contains(document.activeElement) || document.activeElement === document.body) live.innerHTML = data.html;
      if (data.busy) setTimeout(refresh, 1500);
      else live.innerHTML = data.html;
    }).catch(function () {
      setTimeout(refresh, 5000);
    });
  }
  if (live && live.getAttribute('data-busy') === '1') setTimeout(refresh, 1500);

  var picking = null;
  function boxes() {
    return Array.from(picking.querySelectorAll('.pick input[type=checkbox]'));
  }
  function count() {
    var all = boxes();
    var on = all.filter(function (b) {
      return b.checked;
    }).length;
    picking.querySelector('[data-picked]').textContent = on + ' selected';
    picking.querySelector('[data-all]').checked = on === all.length;
    picking.querySelector('button[type=submit]').disabled = !on;
  }
  function pick() {
    picking = document.querySelector('.picking');
    if (!picking || !picking.querySelector('[data-all]')) return;
    picking.addEventListener('change', function (event) {
      if (event.target.hasAttribute('data-all')) boxes().forEach(function (b) {
        b.checked = event.target.checked;
      });
      count();
    });
    count();
  }

  var empty = document.querySelector('[data-fill]');
  if (empty) {
    fetch(empty.getAttribute('data-fill'), { credentials: 'same-origin' }).then(function (res) {
      return res.json();
    }).then(function (data) {
      empty.innerHTML = data.html;
      pick();
    }).catch(function () {
      empty.querySelector('.empty').textContent = "The search didn't work. Try again.";
    });
  }

  var tip = document.getElementById('tip');
  function show(event) {
    var bar = event.target.closest && event.target.closest('[data-tip]');
    tip.hidden = !bar;
    if (!bar) return;
    var parts = bar.getAttribute('data-tip').split('|');
    var box = (bar.querySelector('path') || bar.querySelector('rect')).getBoundingClientRect();
    var value = document.createElement('b');
    value.textContent = parts[1];
    tip.textContent = parts[0];
    tip.appendChild(value);
    var half = tip.offsetWidth / 2 + 6;
    tip.style.left = Math.min(window.innerWidth - half, Math.max(half, box.left + box.width / 2)) + 'px';
    tip.style.top = Math.max(60, box.top - 8) + 'px';
  }
  document.addEventListener('mouseover', show);
  document.addEventListener('focusin', show);
})();
