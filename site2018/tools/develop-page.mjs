import { elementEnd, replaceOnce } from './html.mjs';

function region(s, opening, from = 0) {
  const at = s.indexOf(opening, from);
  if (at < 0) throw new Error(`pattern not found: ${opening}`);
  return [at, elementEnd(s, at)];
}

function cut(s, opening) {
  const [from, to] = region(s, opening);
  return s.slice(0, from) + s.slice(to);
}

export function developContent(content, slots) {
  let s = content;
  for (const gone of ['<div id=TosAgreementInfo', '<div id=GroupCreationsTabLink', '<div id=DevExTabLink', '<div id=GroupCreationsTab ', '<div id=DeveloperExchangeTab', '<div id=AlertMessage', '<div id=AdPreviewModal', '<div class="PlaceSelectorModal']) s = cut(s, gone);
  s = replaceOnce(s, /<input name=__RequestVerificationToken[^>]*>/, '', 'request token');
  s = replaceOnce(s, /<li><a href=[^ >]*RobloxStudioLauncherBeta\.exe[^>]*>Download<\/a>/, '', 'studio download');
  const first = s.indexOf('<table class=item-table');
  const last = s.lastIndexOf('<div class=separator></div>') + '<div class=separator></div>'.length;
  const row = s.slice(first, s.indexOf('<div class=separator></div>', first) + '<div class=separator></div>'.length);
  slots.placeRow = row
    .replace(/data-item-id=\d+/, 'data-item-id=@@placeId@@').replace(/data-type=game/, 'data-type=@@rowType@@').replace(/data-universeid=\d+/, 'data-universeid=@@placeId@@')
    .replace(/href=https:\/\/www\.roblox\.com\/games\/[^ >]+/g, 'href="@@gameUrl@@"').replace(/src=https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/, 'src="@@picture@@"')
    .replace(/alt=(?:"[^"]*"|[^ >]+)/, 'alt="@@placeName@@"').replace(/(class="title notranslate"[^>]*>)[^<]*/, '$1@@placeName@@').replace(/(<span>Updated:<\/span>\s*)[\d/]+/, '$1@@updated@@')
    .replace(/(Total Visitors:\s*<span>)[\d,]+/, '$1@@visits@@').replace(/Last 7 days:(\s*<span>)[\d,]+/, 'Playing:$1@@playing@@').replace(/class="roblox-edit-button ([^"]*)" href=javascript:/, 'class="$1" href=/places/@@placeId@@/update');
  s = `${s.slice(0, first)}@@raw:rows@@${s.slice(last)}`;
  s = replaceOnce(s, /<td class="menu-area divider-right">[\s\S]*?(?=<div id=StudioWidget)/, '<td class="menu-area divider-right">@@raw:menu@@', 'build menu');
  s = replaceOnce(s, /(<h2 class=header-text>)Places/, '$1@@heading@@', 'heading');
  s = replaceOnce(s, /<a [^>]*id=CreatePlace[^>]*>Create New Place<\/a>/, '@@raw:createButton@@', 'create button');
  s = replaceOnce(s, /<div class=creation-context-filters-and-sorts[\s\S]*?<\/select>\s*<\/div>\s*<\/div>/, '', 'context filter');
  s = replaceOnce(s, /<a [^>]*places\/0\/stats[^>]*>Developer Stats<\/a>/, '', 'stats link');
  return cut(s, '<div class=Ads_WideSkyscraper');
}
