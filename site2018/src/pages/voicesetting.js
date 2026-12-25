(function () {
  'use strict';
  var url = '/account/settings/voice-chat';
  var enabled = null;

  function draw(box) {
    box.innerHTML = '<div class="col-sm-12"><h4>Voice Chat</h4><div class="form-group visible-container"><label class="text-label account-settings-label" id="voice-chat-label">Enable voice chat</label>' +
      '<span id="voice-chat-toggle" role="switch" tabindex="0" aria-labelledby="voice-chat-label" class="btn-toggle receiver-destination-type-toggle"><span class="toggle-flip"></span><span class="toggle-on">on</span><span class="toggle-off">off</span></span>' +
      '<div class="text-description" id="voice-chat-note">Talk with nearby players in games with your microphone. You always join muted.</div></div></div>';
    var button = box.querySelector('#voice-chat-toggle');
    var busy = false;
    var show = function () {
      button.classList.toggle('on', enabled);
      button.setAttribute('aria-checked', String(enabled));
    };
    show();
    var toggle = function () {
      if (busy) return;
      busy = true;
      window.jQuery.post(url, { VoiceChatEnabled: String(!enabled) }).done(function () {
        enabled = !enabled;
        show();
      }).fail(function (xhr) {
        var body = xhr.responseJSON;
        box.querySelector('#voice-chat-note').textContent = body && body.errors ? body.errors[0].message : 'Something went wrong. Please try again later.';
      }).always(function () {
        busy = false;
      });
    };
    button.addEventListener('click', toggle);
    button.addEventListener('keydown', function (e) {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      toggle();
    });
  }

  function place() {
    var other = document.querySelector('.settings-privacy-other-container');
    if (!other || enabled === null || document.getElementById('voice-chat-setting')) return;
    var box = document.createElement('div');
    box.id = 'voice-chat-setting';
    box.className = 'section-content privacy-section';
    draw(box);
    other.parentNode.insertBefore(box, other.nextSibling);
  }

  window.jQuery.getJSON(url).done(function (data) {
    enabled = data.VoiceChatEnabled === 'true';
    place();
    new MutationObserver(place).observe(document.getElementById('user-account') || document.body, { childList: true, subtree: true });
  });
}());
