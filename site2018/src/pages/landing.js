(function () {
  var api = document.body.getAttribute('data-api');
  var names = ['login', 'signup'];
  var reasons = {
    UsernameInvalid: "That username can't be used. Use 3 to 20 letters, numbers or one _, which can't be first or last.",
    UsernameTaken: 'That username is taken.',
    PasswordInvalid: "Use a password of at least 8 characters that isn't your username.",
    BirthdayInvalid: "That birthday isn't a real date.",
    TooManyAttempts: 'Too many new accounts were made from here. Try again later.'
  };
  var token = '';

  function next() {
    var asked = new URLSearchParams(location.search).get('returnUrl');
    if (!asked) return '/home';
    try {
      var url = new URL(asked, location.origin);
      return url.origin === location.origin ? url.pathname + url.search + url.hash : '/home';
    } catch (e) {
      return '/home';
    }
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function show(name) {
    names.forEach(function (n) {
      var tab = byId(n + '-tab');
      tab.setAttribute('aria-selected', String(n === name));
      tab.tabIndex = n === name ? 0 : -1;
      byId(n).hidden = n !== name;
    });
  }

  function send(path, fields, again) {
    return fetch(api + path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-TOKEN': token },
      body: new URLSearchParams(fields)
    }).then(function (res) {
      var fresh = res.headers.get('x-csrf-token');
      if (res.status === 403 && fresh && !again) {
        token = fresh;
        return send(path, fields, true);
      }
      return res.json().then(function (data) {
        return { ok: res.ok, data: data };
      });
    });
  }

  function handle(name, path, read, explain) {
    var form = byId(name);
    var error = form.querySelector('.error');
    var button = form.querySelector('[type=submit]');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      error.textContent = '';
      button.disabled = true;
      send(path, read(form.elements)).then(function (result) {
        if (result.ok) {
          location.href = next();
          return;
        }
        error.textContent = explain(result.data);
        button.disabled = false;
      }).catch(function () {
        error.textContent = "That didn't work. Check your connection and try again.";
        button.disabled = false;
      });
    });
  }

  handle('login', '/v2/login', function (f) {
    return { ctype: 'Username', cvalue: f.username.value.trim(), password: f.password.value };
  }, function (data) {
    return data.errors && data.errors[0] ? data.errors[0].message : "That didn't work. Try again.";
  });
  handle('signup', '/signup/v1', function (f) {
    return { username: f.username.value.trim(), password: f.password.value, birthday: [f.day.value, f.month.value, f.year.value].join(' ') };
  }, function (data) {
    return (data.reasons || []).map(function (r) { return reasons[r]; }).filter(Boolean).join(' ') || "That didn't work. Try again.";
  });

  names.forEach(function (name, i) {
    var tab = byId(name + '-tab');
    tab.addEventListener('click', function () { show(name); });
    tab.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      show(names[1 - i]);
      byId(names[1 - i] + '-tab').focus();
    });
  });
  function follow() {
    if (location.hash === '#signup') show('signup');
  }
  window.addEventListener('hashchange', follow);
  follow();
})();
