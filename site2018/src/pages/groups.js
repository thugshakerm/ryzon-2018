function $get(id) {
  return document.getElementById(id);
}

function WebForm_FireDefaultButton(event, id) {
  if ((event.keyCode || event.which) !== 13) return true;
  event.preventDefault();
  $('#' + id).click();
  return false;
}

function groupError(message) {
  Roblox.GenericConfirmation.open({ titleText: 'Error', bodyContent: message || 'Sorry, an error occurred.', acceptText: 'OK', declineColor: Roblox.GenericConfirmation.none });
}

function groupView(name, value) {
  var match = /[?&]gid=(\d+)/i.exec(window.location.search);
  var query = $.extend({}, window.groupQuery);
  query[name] = value;
  window.location.href = window.location.pathname + '?' + $.param($.extend(match ? { gid: match[1] } : {}, query));
}

function groupAction(target, argument, data) {
  var form = $('.groups-form');
  return $.post('/groups/' + form.data('group-id') + '/postback', $.extend({ target: target, argument: argument || '' }, data)).done(function (result) {
    if (!result.success) groupError(result.message);
    else window.location.reload();
  });
}

function __doPostBack(target, argument) {
  if (/dlRolesetList$/.test(target)) {
    window.groupQuery = $.extend({}, window.groupQuery, { members: 1 });
    groupView('roleset', $('.MembersDropDownList').val());
  } else if (/GroupWallPager/.test(target)) groupView('wall', argument);
  else if (/rbxGroupRoleSetMembersPane/.test(target)) groupView('members', argument);
  else if (/LinkButton3$/.test(target)) groupAction('ctl01');
}

function confirmMakePrimaryGroup() {
  Roblox.GenericConfirmation.open({ titleText: 'Make Primary Group', bodyContent: 'Are you sure you want to make this your primary group?', onAccept: function () { $('.make-primary').click(); } });
}

function confirmLeaveGroup() {
  Roblox.GenericConfirmation.open({ titleText: 'Leave Group', bodyContent: 'Are you sure you want to leave this group?', onAccept: function () { $('.leave-group').click(); } });
}

$(function () {
  window.groupQuery = {};
  $.each(['roleset', 'members', 'wall'], function (i, name) {
    var match = new RegExp('[?&]' + name + '=(\\d+)').exec(window.location.search);
    if (match) window.groupQuery[name] = match[1];
  });
  var form = $('.groups-form');
  form.on('submit', function (event) {
    event.preventDefault();
  });
  form.on('click', 'input[type=submit]', function (event) {
    if (event.isDefaultPrevented()) return;
    event.preventDefault();
    var name = this.name;
    if (/SearchButton$/.test(name)) {
      window.location.href = '/search/groups?keyword=' + encodeURIComponent($get(SearchKeywordText).value);
      return;
    }
    var shout = $('[name$="$StatusTextBox"]');
    groupAction(name, '', { post: $.trim($('.GroupWallPostText').val()), shout: shout.hasClass('default') ? '' : shout.val() });
  });
  form.on('keydown', '#ctl00_cphRoblox_GroupSearchBar_SearchKeyword', function (event) {
    if (event.which === 13) $('.group-search-button').click();
  });
  form.on('keydown', '.paging_input', function (event) {
    if (event.which !== 13) return;
    event.preventDefault();
    var wanted = Math.max(1, Math.min(parseInt(this.value, 10) || 1, $(this).data('pages')));
    __doPostBack(this.name, wanted);
  });
  form.on('click', '[data-delete-post]', function () {
    groupAction('DeletePost', $(this).data('delete-post'));
  });
  form.on('click', '[data-exile-user]', function () {
    Roblox.ExileModal.Show($(this).data('exile-user'));
  });

  $('#create-group').on('submit', function (event) {
    event.preventDefault();
    var fields = this;
    var error = $('.status-error', fields).hide();
    var button = $('button', fields).prop('disabled', true);
    $.ajax({
      type: 'POST', processData: false, contentType: 'image/png', data: fields.emblem.files[0],
      url: '/groups/create?' + $.param({ name: fields.name.value, description: fields.description.value, approval: $('[name=approval]:checked', fields).val() }),
    }).done(function (result) {
      if (result.success) window.location.href = result.url;
      else error.text(result.message).show();
    }).fail(function () {
      error.text('The emblem could not be uploaded. It must be a PNG picture of up to 4 MB.').show();
    }).always(function () {
      button.prop('disabled', false);
    });
  });

  var admin = $('#group-admin');
  if (!admin.length) return;
  var base = '/groups/' + admin.data('group-id') + '/';
  var memberPage = 1;
  function report(result) {
    $('#AdminError').toggle(!result.success).text(result.message || '');
    return result.success;
  }
  function send(action, data) {
    return $.post(base + action, data);
  }
  function save(action, data) {
    send(action, data).done(function (result) {
      if (report(result)) window.location.reload();
    });
  }
  function loadMembers() {
    $.get(base + 'groupmembers-html', { page: memberPage, roleset: $('#RoleSetSearchId').val(), keyword: $('#MemberSearchText').val() }, function (rows) { $('#MembersList').html(rows); });
  }
  function loadRequests() {
    $.get(base + 'joinrequests-html', { keyword: $('#JoinRequestSearchText').val() }, function (rows) { $('#JoinRequestsList').html(rows); });
  }
  admin.on('click', '.verticaltab', function () {
    $('.verticaltab', admin).removeClass('selected');
    $(this).addClass('selected');
    $('.GroupAdminContent', admin).hide();
    $('#' + this.id.replace(/Tab$/, '')).show();
  });
  if (/^#nav-\w+$/.test(window.location.hash)) $('#' + window.location.hash.slice(5) + 'Tab').click();
  admin.on('click', '#MemberSearchButton', function () { memberPage = 1; loadMembers(); });
  admin.on('click', '#MemberSearchReset', function () { memberPage = 1; $('#MemberSearchText, #RoleSetSearchId').val(''); loadMembers(); });
  admin.on('click', '#JoinRequestSearchButton', loadRequests);
  admin.on('click', '#JoinRequestSearchReset', function () { $('#JoinRequestSearchText').val(''); loadRequests(); });
  admin.on('click', '[data-member-page]', function () { memberPage = $(this).data('member-page'); loadMembers(); });
  admin.on('click', '.gear', function () { $(this).next('.dropdown-list').toggle(); });
  admin.on('change', '[data-change-role]', function () {
    send('change-role', { userId: $(this).data('change-role'), roleId: this.value }).done(function (result) {
      $('.ChangeRoleSetSuccess').toggle(result.success);
      $('.ChangeRoleSetFailure').toggle(!result.success);
      loadMembers();
    });
  });
  admin.on('click', '[data-kick-user]', function () {
    var id = $(this).data('kick-user');
    Roblox.GenericConfirmation.open({
      titleText: 'Warning!', bodyContent: 'Are you sure you want to exile this user?', acceptText: 'Exile', declineText: 'Cancel', acceptColor: Roblox.GenericConfirmation.green, allowHtmlContentInFooter: true, fieldValidationRequired: true,
      footerText: "<input type='checkbox' id='kick-delete-posts'/> Also delete all posts by this user.",
      onAccept: function () {
        $.post('/groups/exile', { selectedGroupId: admin.data('group-id'), userId: id, deleteAllPostsOption: $('#kick-delete-posts').is(':checked') }).done(function (result) { if (report(result)) loadMembers(); });
      },
    });
  });
  admin.on('click', '[data-answer-request]', function () {
    send('answer-request', { userId: $(this).data('answer-request'), accept: $(this).data('accept') }).done(function (result) {
      report(result);
      loadRequests();
      loadMembers();
    });
  });
  admin.on('click', '#SaveGroupInfo', function () {
    var file = $('#UpdateEmblem')[0].files[0];
    var description = { description: $('#GroupDescription').val() };
    if (!file) return save('configure', description);
    $.ajax({ type: 'POST', url: base + 'emblem', processData: false, contentType: 'image/png', data: file }).done(function (result) {
      if (report(result)) save('configure', description);
    }).fail(function () { report({ success: false, message: 'The emblem must be a PNG picture of up to 4 MB.' }); });
  });
  admin.on('click', '#GroupSettingsUpdateButton', function () { save('configure', { approval: $('[name=ApprovalRequired]:checked').val() }); });
  admin.on('click', '#ChangeOwnerButton', function () {
    var username = $('#ChangeOwnerTextBox').val();
    Roblox.GenericConfirmation.open({
      titleText: 'Change Group Owner', bodyContent: 'Make ' + username + ' the owner of this group?', acceptText: 'Make Owner', declineText: 'Cancel', acceptColor: Roblox.GenericConfirmation.green,
      onAccept: function () {
        send('owner', { username: username }).done(function (result) {
          if (result.success) window.location.href = '/my/groups.aspx?gid=' + admin.data('group-id');
          else $('#ChangeOwnerErrorText').show();
        });
      },
    });
  });
  admin.on('click', '#ViewAllPerms', function () { $('.RolesDescriptions').hide(); $('.RolesAllPermissions').show(); });
  admin.on('click', '#ViewDesc', function () { $('.RolesAllPermissions').hide(); $('.RolesDescriptions').show(); });
  admin.on('click', '[data-remove-role]', function () { save('remove-role', { roleId: $(this).data('remove-role') }); });
  admin.on('click', '#SaveRoles', function () {
    var roles = $('#rolesetTable tbody tr').map(function () {
      var row = $(this);
      var field = function (name) { return row.find('[data-field=' + name + ']').val(); };
      return { id: row.data('role'), name: field('name'), description: field('description'), rank: field('rank'), permissions: row.find('[data-permission]:checked').map(function () { return $(this).data('permission'); }).get() };
    }).get();
    save('roles', { roles: JSON.stringify(roles) });
  });
  admin.on('click', '#CreateNewRolesetButton', function () {
    var body = "<table style='width:100%'><tr><td class='form-label' align='right'>Name:</td><td><input type='text' id='new-role-name' maxlength='100'></td></tr><tr><td class='form-label' align='right'>Description:</td><td><input type='text' id='new-role-description' maxlength='999'></td></tr><tr><td class='form-label' align='right'>Rank (1-254):</td><td><input type='text' id='new-role-rank' maxlength='3'></td></tr></table>";
    Roblox.GenericConfirmation.open({
      titleText: 'Create New Roleset', allowHtmlContentInBody: true, fieldValidationRequired: true, bodyContent: body, acceptText: 'Create', declineText: 'Cancel', acceptColor: Roblox.GenericConfirmation.green,
      onAccept: function () { save('add-role', { name: $('#new-role-name').val(), description: $('#new-role-description').val(), rank: $('#new-role-rank').val() }); },
    });
  });
});
