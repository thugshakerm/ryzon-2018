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
    out.classList.toggle('text-success', Boolean(ok));
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    var post = form.getAttribute('data-post');
    var to = form.getAttribute('data-upload-to');
    if (!post && !to) return;
    event.preventDefault();
    var button = form.querySelector('button[type=submit]');
    var input = form.querySelector('input[type=file]');
    var file = input && input.files[0];
    button.disabled = true;
    say(form, file ? 'Uploading…' : '', true);
    var work = to ? send(to, file, 'application/octet-stream') : send(post, new URLSearchParams(new FormData(form)).toString(), 'application/x-www-form-urlencoded').then(function (data) {
      if (!file || !data.upload) return data;
      return send(data.upload, file, 'application/octet-stream').then(function () {
        return data;
      }, function (error) {
        throw new Error('Your place was created with a baseplate, but the file was not used: ' + error.message);
      });
    });
    work.then(function (data) {
      if (data.next) {
        location.href = data.next;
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

  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-item-action]');
    if (!button) return;
    var box = button.parentNode;
    var action = button.getAttribute('data-item-action');
    var bundle = box.getAttribute('data-item-kind') === 'bundle';
    var id = box.getAttribute('data-item-id');
    var url = action === 'wear' ? box.getAttribute('data-avatar') + '/v1/avatar/' + (bundle ? 'bundles/' : 'assets/') + id + '/wear' : '/' + (bundle ? 'bundles/' : 'catalog/') + id + '/' + action;
    button.disabled = true;
    say(box, '', true);
    send(url, '').then(function () {
      if (action === 'wear') say(box, 'You are now wearing this item.', true);
      else {
        box.querySelector('[data-item-action=get]').hidden = action === 'get';
        box.querySelector('[data-item-action=wear]').hidden = action !== 'get';
        box.querySelector('[data-item-action=delete]').hidden = action !== 'get';
      }
    }).catch(function (error) {
      say(box, error.message, false);
    }).then(function () {
      button.disabled = false;
    });
  });
})();
