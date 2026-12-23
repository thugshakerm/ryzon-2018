(function () {
  'use strict';

  var root = document.querySelector('.TradeWindowContainer');
  var exit = document.querySelector('.ExitText');
  exit.addEventListener('click', function () { window.close(); });
  if (!root.dataset.partner) return;

  var MAX = 4;
  var PER_PAGE = 14;
  var FEE = 0.3;
  var session = Number(root.dataset.session);
  var error = root.querySelector('.status-error');
  var template = document.querySelector('#InventoryItemTemplate .InventoryItemContainerOuter');
  var sides = [].map.call(root.querySelectorAll('.OfferList'), function (el, i) {
    return { el: el, owner: Number(el.dataset.agent), items: [], page: 1, shelf: root.querySelectorAll('.InventoryContainer')[i], stock: [] };
  });

  function fail(text) {
    error.textContent = text || '';
    error.hidden = !text;
  }

  function post(fields, token) {
    return fetch('/Trade/TradeHandler.ashx', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-TOKEN': token || '' }, body: new URLSearchParams(fields) }).then(function (res) {
      var next = res.headers.get('X-CSRF-TOKEN');
      if (res.status === 403 && next && !token) return post(fields, next);
      return res.json();
    });
  }

  function card(item, size, label, act) {
    var el = template.cloneNode(true);
    var put = function (name, value) { el.querySelector(name).textContent = value; };
    el.querySelector('[fieldname=InventoryItemSize]').classList.add(size);
    put('.InventoryItemName', item.Name);
    put('.InventoryItemAveragePrice', item.AveragePrice);
    put('.InventoryItemOriginalPrice', item.OriginalPrice);
    put('.InventoryItemSerial', item.SerialNumber);
    put('.SerialNumberTotal', item.SerialNumberTotal);
    el.querySelector('.InventoryItemLink').href = item.ItemLink;
    el.querySelector('.ItemImg').src = item.ImageLink;
    el.querySelector('.BuildersClubOverlay').src = item.MembershipLevel;
    var box = document.createElement('div');
    var button = document.createElement('a');
    box.className = 'TradeItemSilverButtonContainer';
    button.className = act ? 'TradeItemSilverButton' : 'TradeItemSilverButtonDisabled';
    button.textContent = label;
    if (act) button.addEventListener('click', act);
    box.appendChild(button);
    el.querySelector('.FooterButtonPlaceHolder').replaceWith(box);
    return el;
  }

  function robuxOf(side) {
    var n = Number(side.el.querySelector('.AddRobuxBox').value.replace(/,/g, ''));
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }

  function total(side) {
    var robux = robuxOf(side);
    var value = side.items.reduce(function (n, i) { return n + (Number(i.AveragePrice) || 0); }, 0);
    side.el.querySelector('.OfferValue').textContent = (value + robux - (side === sides[0] ? 0 : Math.ceil(robux * FEE))).toLocaleString('en-US');
  }

  function drawOffer(side) {
    var box = side.el.querySelector('.OfferItems');
    box.textContent = '';
    side.items.forEach(function (item) {
      box.appendChild(card(item, 'SmallInventoryItem', 'Remove', function () {
        side.items = side.items.filter(function (i) { return i !== item; });
        drawOffer(side);
        drawShelf(side);
      }));
    });
    for (var i = side.items.length; i < MAX; i++) {
      var blank = document.createElement('div');
      blank.className = 'BlankItem';
      box.appendChild(blank);
    }
    total(side);
  }

  function drawShelf(side) {
    var row = side.shelf.querySelector('.InventoryRowContainer');
    row.textContent = '';
    row.classList.toggle('empty', !side.stock.length);
    if (!side.stock.length) row.textContent = 'No tradable items.';
    side.stock.forEach(function (item) {
      var used = side.items.some(function (i) { return i.UserAssetID === item.UserAssetID; });
      row.appendChild(card(item, 'LargeInventoryItem', side === sides[0] ? 'Add to Offer' : 'Request', used ? null : function () {
        if (side.items.length >= MAX) return fail('You can only add ' + MAX + ' items to each side of a trade.');
        fail('');
        side.items.push(item);
        drawOffer(side);
        drawShelf(side);
      }));
    });
  }

  function load(side) {
    var asked = side.asked = {};
    var q = new URLSearchParams({ filter: side.shelf.querySelector('select').value, userid: side.owner, page: side.page, itemsPerPage: PER_PAGE });
    fetch('/Trade/InventoryHandler.ashx?' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (answer) {
      if (side.asked !== asked) return;
      if (!answer.success) return fail(answer.msg);
      var data = JSON.parse(answer.data);
      var pages = Math.max(1, Math.ceil(data.totalNumber / PER_PAGE));
      side.stock = data.InventoryItems;
      side.pages = pages;
      side.shelf.querySelector('.paging_pagenums_container').textContent = side.page;
      side.shelf.querySelector('.paging_total').textContent = pages;
      side.shelf.querySelector('.paging_previous').classList.toggle('disabled', side.page <= 1);
      side.shelf.querySelector('.paging_next').classList.toggle('disabled', side.page >= pages);
      drawShelf(side);
    }).catch(function () { fail('Sorry, something went wrong. Please try again.'); });
  }

  function turn(side, by) {
    var to = side.page + by;
    if (to < 1 || to > side.pages) return;
    side.page = to;
    load(side);
  }

  sides.forEach(function (side) {
    side.shelf.querySelector('select').addEventListener('change', function () {
      side.page = 1;
      load(side);
    });
    side.shelf.querySelector('.paging_previous').addEventListener('click', function () { turn(side, -1); });
    side.shelf.querySelector('.paging_next').addEventListener('click', function () { turn(side, 1); });
    side.el.querySelector('.AddRobuxBox').addEventListener('input', function () {
      this.value = this.value.replace(/\D/g, '');
      total(side);
    });
    drawOffer(side);
    load(side);
  });

  if (session) {
    post({ cmd: 'pull', TradeID: session }).then(function (answer) {
      if (!answer.success) return fail(answer.msg);
      JSON.parse(answer.data).AgentOfferList.forEach(function (offer) {
        var side = sides[offer.AgentID === sides[0].owner ? 0 : 1];
        side.items = offer.OfferList.filter(function (i) { return i.UserAssetID; });
        if (offer.OfferRobux) side.el.querySelector('.AddRobuxBox').value = offer.OfferRobux;
        drawOffer(side);
        drawShelf(side);
      });
    });
  }

  var sendButton = root.querySelector('.SendTrade');
  sendButton.addEventListener('click', function () {
    if (!sides[0].items.length || !sides[1].items.length) return fail('Both sides of the trade must include at least one item.');
    fail('');
    sendButton.classList.add('sending');
    post({
      cmd: session ? 'counter' : 'send', TradeID: session, PartnerID: root.dataset.partner,
      TradeJSON: JSON.stringify({ AgentOfferList: sides.map(function (s) {
        return { AgentID: s.owner, OfferList: s.items.map(function (i) { return { UserAssetID: i.UserAssetID }; }), OfferRobux: robuxOf(s) };
      }), IsActive: false, TradeStatus: 'Open' }),
    }).then(function (answer) {
      sendButton.classList.remove('sending');
      if (!answer.success) return fail(answer.msg);
      try {
        var updater = window.opener && window.opener.document.querySelector('[TradeUpdater]');
        if (updater) updater.click();
      } catch (e) {
        fail('');
      }
      root.innerHTML = '<div class="TradeHeader"><span class="ExitText">Close</span></div><div class="status-confirm">Your trade request has been sent.</div>';
      root.querySelector('.ExitText').addEventListener('click', function () { window.close(); });
    }).catch(function () {
      sendButton.classList.remove('sending');
      fail('Sorry, something went wrong. Please try again.');
    });
  });
}());
