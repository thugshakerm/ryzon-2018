$(function () {
  $(document).on('submit', '#compose-message', function (event) {
    event.preventDefault();
    var form = $(this);
    var button = form.find('button').prop('disabled', true);
    $('#compose-error').text('');
    $.post('/messages/api/send-message', { subject: $('#subject').val(), body: $('#body').val(), recipientId: form.data('recipient-id') })
      .done(function (result) {
        if (result.success) window.location.href = '/my/messages/#!/sent';
        else $('#compose-error').text(result.message);
      })
      .fail(function () {
        $('#compose-error').text('An error occurred. Please try again later.');
      })
      .always(function () {
        button.prop('disabled', false);
      });
  });
});
