(function () {
  'use strict';
  var R = window.Roblox;
  if (!R || !R.RealTime || !R.RealTime.Factory) return;
  R.websiteLinks = R.websiteLinks || {};
  R.websiteLinks.GetMyUnreadMessagesCountLink = R.websiteLinks.GetMyUnreadMessagesCountLink || '/messages/api/unread-messages-summary';
  $(function () {
    if (!$('#header').data('isauthenticated')) return;
    R.RealTime.Factory.GetClient().Subscribe('MessageNotifications', function () {
      $(document).triggerHandler('Roblox.Messages.CountChanged');
    });
  });
}());
