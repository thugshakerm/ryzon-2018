(function () {
  'use strict';

  function send(url, body, type, token) {
    var headers = { 'X-CSRF-TOKEN': token || '' };
    if (type) headers['Content-Type'] = type;
    return fetch(url, { method: 'POST', credentials: 'include', headers: headers, body: body }).then(function (res) {
      var next = res.headers.get('X-CSRF-TOKEN');
      if (res.status === 403 && next && !token) return send(url, body, type, next);
      return res.json().catch(function () {
        return {};
      }).then(function (data) {
        if (!res.ok || data.success === false) {
          var error = data.errors && data.errors[0] && data.errors[0].message;
          throw new Error(data.message || error || (res.status === 413 ? 'This file is too large.' : 'Something went wrong. Please try again.'));
        }
        return data;
      });
    });
  }

  function say(form, text, ok) {
    var out = form.querySelector('.form-message');
    out.textContent = text;
    out.style.display = text ? '' : 'none';
    out.classList.toggle('status-confirm', Boolean(ok));
    out.classList.toggle('status-error', !ok);
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    var post = form.getAttribute('data-post');
    var to = form.getAttribute('data-upload-to');
    if (!post && !to) return;
    event.preventDefault();
    if (form.hasAttribute('data-confirm') && !window.confirm(form.getAttribute('data-confirm'))) return;
    var button = form.querySelector('button[type=submit]');
    var input = form.querySelector('input[type=file]');
    var file = input && input.files[0];
    button.disabled = true;
    say(form, file ? 'Uploading…' : '', true);
    var named = document.getElementById(form.getAttribute('data-upload-name'));
    if (to && named) to += '&name=' + encodeURIComponent(named.value);
    var work = to ? send(to, file, 'application/octet-stream') : send(post, new URLSearchParams(new FormData(form)).toString(), 'application/x-www-form-urlencoded').then(function (data) {
      if (!file || !data.upload) return data;
      return send(data.upload, file, 'application/octet-stream').then(function () {
        return data;
      }, function (error) {
        throw new Error('It was created, but the file was not used: ' + error.message);
      });
    });
    work.then(function (data) {
      var next = data.next || form.getAttribute('data-next');
      if (next) {
        if (next === location.pathname + location.search) location.reload();
        else location.href = next;
        return;
      }
      say(form, data.message || 'Saved.', true);
      if (form.hasAttribute('data-clear') || to) form.reset();
      var picture = form.querySelector('img.place-picture');
      if (picture) picture.src = picture.src.replace(/&t=\d+$/, '') + '&t=' + Date.now();
    }).catch(function (error) {
      say(form, error.message, false);
    }).then(function () {
      button.disabled = false;
    });
  });

  function open(id) {
    var chosen = document.querySelector('.configure-pane[data-pane="' + id + '"]');
    if (!chosen) return;
    document.querySelectorAll('.configure-pane').forEach(function (pane) {
      pane.style.display = pane === chosen ? '' : 'none';
    });
    document.querySelectorAll('.verticaltab').forEach(function (tab) {
      tab.classList.toggle('selected', tab.getAttribute('data-pane') === id);
    });
  }

  document.addEventListener('click', function (event) {
    var tab = event.target.closest('.verticaltab[data-pane]');
    if (tab) open(tab.getAttribute('data-pane'));
    if (event.target.closest('#LibraryTabLink')) {
      event.stopPropagation();
      location.href = '/develop/library';
    }
  }, true);

  if (/^#nav-\w+$/.test(location.hash)) open(location.hash.slice(5));
})();
