(function () {
  'use strict';

  var order = document.getElementById('order');
  var boxes = Array.prototype.slice.call(document.querySelectorAll('#supercharge input'));
  if (!boxes.length) return;

  function set(selector, text) {
    order.querySelector(selector).textContent = text;
  }

  boxes.forEach(function (box) {
    box.addEventListener('change', function () {
      boxes.forEach(function (other) {
        if (other !== box) other.checked = false;
      });
      var amount = order.getAttribute(box.checked ? 'data-member-robux' : 'data-robux');
      set('.product-name', amount);
      set('#selected-product .name', amount);
      order.querySelector('#selected-product').classList.toggle('addon-hidden', !box.checked);
      set('.supercharge-name', box.checked ? box.getAttribute('data-name') : '');
      set('.supercharge-price', box.checked ? 'Free' : '');
    });
  });
})();
