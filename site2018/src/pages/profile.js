(function () {
  'use strict';
  var root = document.getElementById('profile');
  var error = document.getElementById('profile-error');
  var userId = root.getAttribute('data-user-id');
  var paths = {
    add: '/api/friends/sendfriendrequest',
    accept: '/api/friends/acceptfriendrequest',
    unfriend: '/api/friends/removefriend',
    follow: '/user/follow',
    unfollow: '/api/user/unfollow'
  };

  function post(path, token) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token || '' },
      body: JSON.stringify({ targetUserId: Number(userId) })
    }).then(function (res) {
      var next = res.headers.get('X-CSRF-TOKEN');
      if (res.status === 403 && next && !token) return post(path, next);
      return res.json();
    });
  }

  root.addEventListener('click', function (event) {
    var button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    var action = button.getAttribute('data-action');
    if (action === 'join') {
      window.location.href = '/games/start?placeId=' + button.getAttribute('data-place');
      return;
    }
    if (!paths[action]) return;
    button.disabled = true;
    post(paths[action]).then(function (body) {
      if (body.success) return window.location.reload();
      throw new Error(body.message);
    }).catch(function (e) {
      button.disabled = false;
      error.textContent = e.message || 'Something went wrong. Please try again later.';
      error.hidden = false;
    });
  });

  function show(hash) {
    var link = root.querySelector('.rbx-tab-heading[href="' + hash + '"]');
    if (!link) return;
    root.querySelectorAll('.rbx-tab').forEach(function (tab) { tab.classList.toggle('active', tab.contains(link)); });
    root.querySelectorAll('.tab-pane').forEach(function (pane) { pane.classList.toggle('active', '#' + pane.id === hash); });
  }
  root.querySelectorAll('.rbx-tab-heading').forEach(function (link) {
    link.addEventListener('click', function (event) {
      event.preventDefault();
      show(link.getAttribute('href'));
      history.replaceState(null, '', link.getAttribute('href'));
    });
  });
  if (location.hash === '#creations') show('#creations');
})();
