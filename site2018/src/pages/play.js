(function () {
  'use strict';
  function play(placeId, jobId) {
    if (!placeId) return;
    window.location.href = '/games/start?placeId=' + encodeURIComponent(placeId) + (jobId ? '&gameId=' + encodeURIComponent(jobId) : '');
  }
  var pressed = 0;
  function claim(game, go) {
    var mine = game + '|' + Math.random();
    try {
      if (String(window.localStorage.getItem('party-game')).split('|')[0] === game) return;
      window.localStorage.setItem('party-game', mine);
    } catch (e) {
      return;
    }
    window.setTimeout(function () {
      if (window.localStorage.getItem('party-game') === mine) go();
    }, 300);
  }
  document.addEventListener('click', function (event) {
    if (event.target.closest && event.target.closest('.dialog-container')) pressed = Date.now();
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
    launcher.followPlayerIntoGame = function (userId) {
      if (userId) window.location.href = '/games/start?userId=' + encodeURIComponent(userId);
    };
    launcher.joinGameWithParty = function (placeId, partyId, jobId) {
      var go = function () { play(placeId, jobId); };
      if (Date.now() - pressed < 1000) go();
      else window.setTimeout(claim, document.hidden ? 700 : 0, partyId + ':' + jobId, go);
    };
  }
})();
