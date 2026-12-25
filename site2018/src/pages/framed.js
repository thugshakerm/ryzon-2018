(() => {
  const arrived = (how) => parent.postMessage({ arrived: location.pathname + location.search, how }, location.origin);
  arrived(performance.getEntriesByType('navigation')[0]?.type);
  addEventListener('pageshow', (e) => e.persisted && arrived('back_forward'));
  const chatWith = (id) => parent.postMessage({ chatWith: Number(id) }, location.origin);
  const go = (address) => location.assign(address);
  window.Roblox = window.Roblox || {};
  Roblox.Hybrid = {
    Chat: { startChatConversation: (chat) => chatWith(chat.userIds[0]) },
    Navigation: {
      startWebChatConversation: chatWith,
      navigateToFeature: (feature) => go(feature.urlPath),
      openUserProfile: (id) => go(`/users/${Number(id)}/profile`),
    },
  };
  const NEAR_END = 40;
  Roblox.Scrollbar = Roblox.Scrollbar || {
    setUpOverflowY(list) {
      list.css('overflow-y', 'auto');
    },
    listenToScroll(target, unused, more) {
      document.addEventListener('scroll', (e) => {
        const box = e.target.scrollingElement || e.target;
        if (box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END) more();
      }, { capture: true, passive: true });
    },
  };
  if (window.jQuery) jQuery(document).on('Roblox.Chat.StartChat', (e, chat) => chatWith(chat.userId));
})();
