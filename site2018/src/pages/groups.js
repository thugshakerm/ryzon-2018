$(function () {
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
});
