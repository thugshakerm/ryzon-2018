import { elementEnd, replaceOnce } from './html.mjs';

function region(s, opening) {
  const at = s.indexOf(opening);
  if (at < 0) throw new Error(`pattern not found: ${opening}`);
  return [at, elementEnd(s, at)];
}

function cut(s, opening) {
  const [from, to] = region(s, opening);
  return s.slice(0, from) + s.slice(to);
}

export function moneyContent(content) {
  let s = cut(cut(content, '<div id="Promotion_tab"'), '<div id="AdContainer"');
  s = replaceOnce(s, /<li class="SquareTabGray" contentid="Promotion_tab">[\s\S]*?<\/li>/, '', 'promotion tab');
  s = replaceOnce(s, /(<li class="SquareTabGray )selected(" contentid="MyTransactions_tab">)/, '$1selected$2', 'transactions tab');
  return `<div id="Body" class="body-width">${s}</div>`;
}

export function robuxContent(content) {
  let s = content.replace(/<a href="[^"]*PaymentMethods\?ap=(\d+)[^"]*" class="([^"]*robux-buy)">[^<]*<\/a>/g, '<a href="/upgrades/paymentmethods?ap=$1" class="$2">Free</a>');
  if (/\$\d/.test(s)) throw new Error('robux buttons still show a price');
  for (const picture of [/<div class=logo-tagline>[\s\S]*?<\/div>/, /<img src=\S*img_richman\.png[^>]*>/]) s = replaceOnce(s, picture, '', 'missing robux picture');
  return s;
}

export function membershipContent(content) {
  let s = content.replace(/(<a data-pid=\d+[^>]*class="btn-medium btn-primary product-button">)[^<]*/g, '$1Free');
  s = replaceOnce(s, /(<div id=UserDataInfo data-auth=)false data-active-bc=false/, '$1true data-active-bc=@@active@@', 'viewer');
  s = replaceOnce(s, /(<tbody class=product-grid><tr><td colspan=2 class="product-cell divider-left">)/, '$1@@raw:cancel@@', 'free column');
  s = cut(s, '<div class=right-column>');
  return `<div id="Body" class="body-width">${s}</div>`;
}

export function paymentContent(content) {
  let s = cut(content.replace(/<script[\s\S]*?<\/script>/g, ''), '<div id=certifications>');
  s = replaceOnce(s, /(<div id=payment-header><h1>)[^<]*/, '$1@@heading@@', 'heading');
  s = cut(s, '<div id=payment-progress-container>');
  s = cut(s, '<div id=selectedBcProduct');
  s = replaceOnce(s, /(<div id=selectedProduct[\s\S]*?)<img src=[^ >]+ alt=[^ >]+>([\s\S]*?<h2 class=product-name>)[^<]*<\/h2>/, '$1<img src="@@picture@@" alt="">$2@@product@@</h2>@@raw:duration@@', 'product');
  s = replaceOnce(s, /<div id=supercharge>/, '@@raw:supercharge@@<div id=supercharge>', 'add-on');
  const [from, to] = region(s, '<div id=supercharge>');
  s = s.slice(0, from) + s.slice(to);
  s = replaceOnce(s, /(<div id=selected-product[^>]*><span class=name>)[^<]*(<\/span>\s*<span class=price>)[^<]*/, '$1@@product@@$2Free', 'cart');
  s = replaceOnce(s, /(<span id=summary-total-value class=price>)[^<]*/, '$1Free', 'total');
  const [start, end] = region(s, '<div id=payment-method>');
  s = `${s.slice(0, start)}<div id=payment-method>@@raw:order@@</div>${s.slice(end)}`;
  if (/creditCard|\$\d|RequestVerification/.test(s)) throw new Error('the payment form was not removed');
  return `<div id="Body" class="body-width">${s}</div>`;
}

export function badgesContent(content) {
  return content;
}

export function documentContent(content, slots, heading) {
  const container = /<div class="(tos-container|document-container)">/.exec(content)[0];
  return `${container}<div class="section-content small"><h1${heading ? ' class="text-section"' : ''}>@@heading@@</h1><div class="small">@@raw:body@@</div></div></div>`;
}

export function errorContent(content) {
  let s = replaceOnce(content, /(<h3 class="error-title">)[^<]*/, '$1@@errorTitle@@', 'error title');
  s = replaceOnce(s, /(<h4 class="error-message">)\d+(\s*<span>\|<\/span>)[^<]*/, '$1@@errorCode@@$2@@errorMessage@@', 'error message');
  return replaceOnce(s, /<p class="contact-message[\s\S]*?<\/p>/, '', 'support address');
}
