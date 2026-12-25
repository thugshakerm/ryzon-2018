import { elementEnd, replaceOnce } from './html.mjs';

function region(s, opening) {
  const at = s.indexOf(opening);
  if (at < 0) throw new Error(`pattern not found: ${opening}`);
  return [at, elementEnd(s, at)];
}

const CONTAINER = '<div id="item-container" class="page-content menu-shown marketplace-disabled" data-item-id="@@itemId@@" data-item-type="" data-item-name="@@itemName@@" data-asset-type="@@typeName@@" data-product-id="@@itemId@@" data-bc-requirement="0" data-expected-currency="1" data-expected-price="@@price@@" data-seller-name="@@creatorName@@" data-expected-seller-id="@@creatorId@@" data-user-id="@@userId@@" data-userasset-id="" data-is-purchase-enabled="true" data-current-time="@@currentTime@@" data-delete-url="@@deleteUrl@@" data-delete-id="@@itemId@@">';

export function productContent(content) {
  let s = replaceOnce(content, /<div id="item-container"[^>]*>/, CONTAINER, 'item container');
  s = replaceOnce(s, /(<div class="border-bottom item-name-container">\s*<h2>)[^<]*/, '$1@@itemName@@', 'item heading');
  s = replaceOnce(s, /(<span class="text-label">By )<a [^>]*>[^<]*<\/a>/, '$1<a href="@@creatorUrl@@" class="text-name">@@creatorName@@</a>', 'creator link');
  s = replaceOnce(s, /data-url="\/thumbnail\/asset\?[^"]*"/, 'data-url="@@itemImage@@"', 'thumbnail address');
  s = s.replace(/<img\s+class=''\s+src='[^']*'\s*\/>/g, '<img class="" src="@@itemImage@@"/>');
  s = replaceOnce(s, /(<p class="preview-text small">[^<]*<a class="text-name text-overflow" href=)[^>]*>[^<]*/, '$1"@@placeUrl@@">@@placeName@@', 'game link');
  s = replaceOnce(s, /(<div class="asset-thumbnail">\s*<a href=)"[^"]*">\s*<img alt="[^"]*" src="[^"]*"/, '$1"@@placeUrl@@"> <img alt="@@placeName@@" src="@@placeImage@@"', 'game picture');
  if (s.includes('<div class="clearfix price-container">')) {
    const [from, to] = region(s, '<div class="clearfix price-container">');
    s = `${s.slice(0, from)}@@raw:priceBox@@${s.slice(to)}`;
  }
  s = replaceOnce(s, /(<(p|pre) class="description-content">)[\s\S]*?(<\/\2>)/, '$1@@itemDescription@@$3', 'short description');
  s = replaceOnce(s, /(Type<\/div>\s*<span class="field-content">)[^<]*/, '$1@@typeName@@', 'item type');
  s = replaceOnce(s, /(Updated<\/div>\s*<div class="field-content">)[^<]*/, '$1@@updated@@', 'updated');
  s = replaceOnce(s, /(<(?:p|pre) id="item-details-description"[^>]*>)[\s\S]*?(<span class="hidden toggle-content")/, '$1@@itemDescription@@$2', 'description');
  s = replaceOnce(s, /<ul class="item-social-container clearfix[^"]*">[\s\S]*?<\/ul>/, '<ul class="item-social-container clearfix"></ul>', 'social row');
  const [from, to] = region(s, '<div id="item-context-menu">');
  s = `${s.slice(0, from)}@@raw:menu@@${s.slice(to)}`;
  if (s.includes('id="ItemPurchaseAjaxData"')) {
    s = replaceOnce(s, /data-authenticateduser-isnull="True"/, 'data-authenticateduser-isnull="False"', 'signed in');
    s = replaceOnce(s, /data-user-balance-robux="\d+"/, 'data-user-balance-robux="@@balance@@"', 'balance');
    s = replaceOnce(s, /data-continueshopping-url="[^"]*"/, 'data-continueshopping-url="@@itemUrl@@"', 'item address');
    s = replaceOnce(s, /(data-imageurl =)"[^"]*"/, '$1"@@itemImage@@"', 'purchase picture');
  }
  return s;
}
