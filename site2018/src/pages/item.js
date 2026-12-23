$(function () {
  $(document).on('click', '.delete-item', function (event) {
    event.preventDefault();
    var address = $(this).attr('data-delete-url');
    Roblox.Dialog.open({
      titleText: Roblox.Lang.ItemResources['Label.DeleteItem'],
      bodyContent: Roblox.Lang.ItemResources['Label.DeleteFromInventoryConfirm'],
      acceptText: Roblox.Lang.ItemResources['Action.Delete'],
      declineText: Roblox.Lang.ItemResources['Action.Cancel'],
      onAccept: function () {
        $.post(address, function () {
          window.location.reload();
        });
      },
    });
  });
});
