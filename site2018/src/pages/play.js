(function () {
  'use strict';
  function play(placeId, jobId) {
    if (!placeId) return;
    window.location.href = '/games/start?placeId=' + encodeURIComponent(placeId) + (jobId ? '&gameId=' + encodeURIComponent(jobId) : '');
  }
  document.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('.VisitButtonPlayGLI, .VisitButtonPlay') : null;
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    play(button.getAttribute('placeid'));
  }, true);
  window.addEventListener('load', function () {
    var page = window.Roblox && window.Roblox.GamesPage;
    if (page && page.init && !page.state) page.init();
  });
  var launcher = window.Roblox && window.Roblox.GameLauncher;
  if (launcher) {
    launcher.joinMultiplayerGame = function (placeId) { play(placeId); };
    launcher.joinGameInstance = function (placeId, jobId) { play(placeId, jobId); };
  }
})();
