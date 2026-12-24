(function () {
  var form = document.getElementById('reset-password');
  var error = form.querySelector('.error-message');
  var button = form.querySelector('button');

  function send(token) {
    return fetch('/login/reset-password', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-TOKEN': token },
      body: new URLSearchParams(new FormData(form))
    }).then(function (res) {
      var fresh = res.headers.get('x-csrf-token');
      return res.status === 403 && fresh && !token ? send(fresh) : res.json();
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (form.newPassword.value !== form.confirmPassword.value) {
      error.textContent = 'Passwords do not match';
      return;
    }
    error.textContent = '';
    button.disabled = true;
    send('').then(function (data) {
      if (!data.success) {
        error.textContent = data.message || 'An error occurred, try again later.';
        return;
      }
      form.hidden = true;
      document.getElementById('reset-done').hidden = false;
      history.replaceState(null, '', '/login/reset-password');
    }).catch(function () {
      error.textContent = 'An error occurred, try again later.';
    }).then(function () {
      button.disabled = false;
    });
  });
})();
