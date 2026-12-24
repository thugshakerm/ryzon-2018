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

const NOTICE = 'Purchases with real money are not available on this site.';

export function moneyContent(content) {
  let s = cut(cut(content, '<div id="Promotion_tab"'), '<div id="AdContainer"');
  s = replaceOnce(s, /<li class="SquareTabGray" contentid="Promotion_tab">[\s\S]*?<\/li>/, '', 'promotion tab');
  s = replaceOnce(s, /(<li class="SquareTabGray )selected(" contentid="MyTransactions_tab">)/, '$1selected$2', 'transactions tab');
  return `<div id="Body" class="body-width">${s}</div>`;
}

export function robuxContent(content) {
  let s = content.replace(/<a [^>]*class="([^"]*robux-buy)"[^>]*>([\s\S]*?)<\/a>/g, (m, classes, label) => `<button type=button class="${classes}" disabled>${label}</button>`);
  if (/PaymentMethods|<a [^>]*robux-buy/i.test(s)) throw new Error('robux buttons were not all switched off');
  for (const picture of [/<div class=logo-tagline>[\s\S]*?<\/div>/, /<img src=\S*img_richman\.png[^>]*>/]) s = replaceOnce(s, picture, '', 'missing robux picture');
  return replaceOnce(s, /<div class=robux-containter-updated>/, `<div class="section-content">${NOTICE}</div><div class=robux-containter-updated>`, 'robux list');
}

export function membershipContent(content) {
  let s = content.replace(/<a data-pid=\d+[^>]*class="btn-medium btn-primary product-button">([^<]*)<\/a>/g, '<span class="btn-medium btn-disabled-primary">$1</span>');
  if (s.includes('data-pid')) throw new Error('membership buttons were not all switched off');
  s = cut(s, '<div class=right-column>');
  s = replaceOnce(s, /<div class=left-column>/, `<div class=status-confirm>${NOTICE}</div><div class=left-column>`, 'membership table');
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
