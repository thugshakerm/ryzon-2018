$(function () {
  var field = '#ctl00_ctl00_cphRoblox_cphMyRobloxContent_';
  var body = $('.group-admin-body');
  var id = body.data('group-id');
  var tabs = $('.GroupAdminMenu .verticaltab');
  var contents = $('#content');

  $(document).ajaxSend(function (event, xhr, options) {
    if (options.type === 'POST' && options.url === '/group/handle-join-request') options.url += '?groupId=' + id;
  });

  $(document).ajaxError(function (event, xhr, options) {
    if (!/-payout(\/|$)/.test(options.url)) return;
    var message = xhr.responseJSON && xhr.responseJSON.message;
    $('#payout-form:visible, #update-distribution-form:visible').find('.error-message').text(message || Roblox.Group.Payout.Resources.error).show();
  });

  tabs.on('click', function () {
    var chosen = this.id;
    tabs.each(function () { $(this).toggleClass('selected', this.id === chosen); });
    contents.children('div').each(function () { $(this).toggle(this.id + 'Tab' === chosen); });
  });
  if (/^#nav-\w+$/.test(window.location.hash)) $('#' + window.location.hash.slice(5) + 'Tab').click();

  function send(url, data, error, next) {
    $(error).hide();
    return $.post(url, data).done(function (result) {
      if (result.success) next();
      else $(error).text(result.message).show();
    }).fail(function () {
      $(error).text('Sorry, an error occurred. Please try again later.').show();
    });
  }
  function reload() {
    window.location.reload();
  }
  function group(action) {
    return '/groups/' + id + '/' + action;
  }

  $(field + 'UploadNewEmblemButton').on('click', function () {
    var file = $(field + 'UpdateEmblemFileUpload')[0].files[0];
    function describe() {
      send(group('configure'), { description: $(field + 'GroupDescription').val() }, '#GroupInfoError', reload);
    }
    if (!file) return describe();
    $.ajax({ type: 'POST', url: group('emblem'), processData: false, contentType: 'image/png', data: file }).done(function (result) {
      if (result.success) describe();
      else $('#GroupInfoError').text(result.message).show();
    }).fail(function () {
      $('#GroupInfoError').text('The emblem must be a PNG picture of up to 4 MB.').show();
    });
  });

  contents.on('click', '[data-relate]', function () {
    var name = $(this).data('name-from') ? $($(this).data('name-from')).val() : $(this).attr('data-group-name');
    var asked = $(this).data('name-from') && $(this).data('relate') === 'ally';
    $('#RelationshipSent').hide();
    send('/group/relate', { groupId: id, kind: $(this).data('relate'), name: name }, '#RelationshipError', asked ? function () { $('#RelationshipSent').show(); } : reload);
  });
  contents.on('click', '[data-unrelate]', function () {
    send('/group/unrelate', { groupId: id, otherId: $(this).data('unrelate') }, '#RelationshipError', reload);
  });

  function saveRoles() {
    var roles = $('#rolesetTable [data-role]').map(function () {
      var row = $(this);
      var role = row.data('role');
      function value(name) { return row.find('[name="' + role + '-' + name + '"]').val(); }
      return {
        id: role, name: value('Name'), description: value('Description'), rank: value('Rank'),
        permissions: row.find('[type=checkbox]:checked').map(function () { return this.name.split(':')[1]; }).get()
      };
    }).get();
    send(group('roles'), { roles: JSON.stringify(roles) }, '#RolesError', reload);
  }
  $(field + 'grouprolesetmodifier_UpdateButton').on('click', saveRoles);
  $('#UpdatePermissionsButton').on('click', saveRoles);
  $('#DeleteRolesetButton').on('click', function () {
    send(group('remove-role'), { roleId: $('#RoleSetToDeleteId').val() }, '#RolesError', reload);
  });

  window.CreateRoleSetPanel = {
    open: function () {
      var fields = $('#CreateRoleSetPanelBody').clone().removeAttr('id');
      function value(name) { return fields.find('[name=' + name + ']').val(); }
      Roblox.GenericConfirmation.open({
        titleText: 'Create New Roleset', allowHtmlContentInBody: true, bodyContent: fields, acceptColor: Roblox.GenericConfirmation.green, declineColor: Roblox.GenericConfirmation.gray, acceptText: 'Create', declineText: 'Cancel',
        onAccept: function () {
          send(group('add-role'), { name: value('newRoleSetNameTextBox'), description: value('newRoleSetDescTextBox'), rank: value('newRoleSetRankTextBox') }, '#RolesError', reload);
        }
      });
      return false;
    }
  };
});
