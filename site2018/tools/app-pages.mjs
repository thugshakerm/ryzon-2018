import { developContent } from './develop-page.mjs';
import { createContent } from './create-page.mjs';
import { productContent } from './product-page.mjs';
import { badgesContent, documentContent, errorContent, membershipContent, moneyContent, paymentContent, robuxContent } from './info-pages.mjs';
import { contentRange, elementEnd, replaceOnce } from './html.mjs';

const AD_BLOCK = /<div (?:class="?[\w -]*"? )?id="?(?:Leaderboard-Abp|Skyscraper-Abp-(?:Left|Right)|GamePageAdDiv)"?[ >]/;
const RECAPTCHA = /<script\b[^>]*recaptcha[^>]*>\s*<\/script>/g;
const BUNDLE = /<script\b[^>]*src=["']?https:\/\/js\.rbxcdn\.com\/([0-9a-f]{64}|[0-9a-f]{32})\.js(\.gzip)?["']?[^>]*>\s*<\/script>/g;
const PAGE_CSS = /https:\/\/static\.rbxcdn\.com\/css\/(?:(?:page|MainCSS)___[0-9a-f]{32}_m|[0-9a-f]{64})\.css\/fetch/g;

export function withoutAds(html) {
  let s = html;
  for (let m = AD_BLOCK.exec(s); m; m = AD_BLOCK.exec(s)) s = s.slice(0, m.index) + s.slice(elementEnd(s, m.index));
  return s;
}

function assetsExplorer(s) {
  let r = replaceOnce(s, /(<h1>)\s*My (?:Inventory|Favorites)\s*(<\/h1>)/, '$1@@heading@@$2', 'explorer heading');
  r = replaceOnce(r, /"userId":\d+/, '"userId":@@ownerId@@', 'explorer owner');
  return replaceOnce(r, /"isOwnPage":true/, '"isOwnPage":@@isOwn@@', 'explorer own page');
}

function fill(s, opening, token) {
  const at = s.indexOf(opening);
  if (at < 0) throw new Error(`pattern not found: ${opening}`);
  const start = at + opening.length;
  return `${s.slice(0, start)}@@raw:${token}@@${s.slice(s.indexOf('</ul>', start))}`;
}

function drop(s, opening, label) {
  const at = s.indexOf(opening);
  if (at < 0) throw new Error(`pattern not found: ${label}`);
  return s.slice(0, at) + s.slice(elementEnd(s, at));
}

function between(s, opening, closing, token) {
  const at = s.indexOf(opening);
  const end = s.indexOf(closing, at + opening.length);
  if (at < 0 || end < 0) throw new Error(`pattern not found: ${opening}`);
  return `${s.slice(0, at + opening.length)}@@${token}@@${s.slice(end)}`;
}

const THUMBNAIL = / thumbnail="\{[^"]*\}" image-retry/g;

function profileContent(content, slots) {
  let s = content;
  const set = {
    profileuserid: 'profileId', friendscount: 'friendCount', followerscount: 'followerCount', followingscount: 'followingCount', incomingfriendrequestid: 'requestId', arefriends: 'areFriends',
    incomingfriendrequestpending: 'requestIncoming', maysendfriendinvitation: 'mayInvite', friendrequestpending: 'requestSent', mayfollow: 'mayFollow', isfollowing: 'isFollowing',
    canmessage: 'canMessage', cantrade: 'canTrade', canbefollowed: 'canJoin', isblockbuttonvisible: 'mayBlock', ismorebtnvisible: 'showMore', isvieweeblocked: 'isBlocked', mayupdatestatus: 'isOwn',
    updatestatusurl: 'statusUrl', statustext: 'statusText',
  };
  for (const [name, token] of Object.entries(set)) s = replaceOnce(s, new RegExp(`(data-${name}=)("[^"]*"|\\S+)`), `$1"@@${token}@@"`, name);
  s = replaceOnce(s, /"previoususernames":""/, '"previoususernames":@@raw:pastNamesJson@@', 'previous names');
  s = replaceOnce(s, /(<img alt=\S+ class="avatar-card-image profile-avatar-thumb") ng-src=[\s\S]*? image-retry>/, '$1 src="@@headshot@@">', 'headshot');
  s = replaceOnce(s, /(<h2 ng-non-bindable>\w+<\/h2>)\s*<span class=icon-\w+><\/span>/, '$1@@raw:pastNames@@', 'membership');
  s = replaceOnce(s, /play_placeId=0/, 'play_placeId=@@playingPlaceId@@', 'join place');
  s = replaceOnce(s, /return false;\}\);\}\);<\/script>/, 'Roblox.GameLauncher.followPlayerIntoGame(@@profileId@@);return false;});});</script>', 'join action');
  s = replaceOnce(s, /(<div class="avatar avatar-headshot-lg card-plain profile-avatar-image">[\s\S]*?<\/script>)(<\/div>)/, '$1@@raw:presence@@$2', 'profile status');
  s = replaceOnce(s, /data-ischatdisabledbyprivacysetting=false/, 'data-ischatdisabledbyprivacysetting=@@chatDisabled@@', 'profile chat setting');
  s = between(s, 'profile-about-content-text linkify" ng-non-bindable>', '</span>', 'about');
  s = replaceOnce(s, /(<img alt=)\w+ src=https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}>(<\/span>)\s*<img class="user-avatar-overlay-image[^>]*>/, '$1"@@profileName@@" src="@@avatarImage@@">$2', 'avatar picture');
  s = replaceOnce(s, /data-numberofaccoutrements=\d+/, 'data-numberofaccoutrements=@@wornCount@@', 'worn count');
  slots.wornItem = '<li class=accoutrement-item ng-non-bindable><a href="@@itemUrl@@"> <img title="@@itemName@@" alt="@@itemName@@" class=accoutrement-image src="@@itemImage@@"> </a>';
  if (!s.includes('<li class=accoutrement-item ng-non-bindable><a href=')) throw new Error('worn item markup changed');
  const slider = s.indexOf('<div id=accoutrements-slider');
  s = `${s.slice(0, s.indexOf('<ul', slider))}@@raw:wornPages@@${s.slice(elementEnd(s, slider) - '</div>'.length)}`;
  s = replaceOnce(s, /(<div class="section-content remove-panel"><ul class="hlist badge-list" truncate[^>]*>)[\s\S]*?(<\/ul>)/, '$1@@raw:badgeItems@@$2', 'badge list');
  slots.badgeItem = '<li class="list-item badge-item asset-item" ng-non-bindable><a href="/info/roblox-badges#Badge@@badgeId@@" class=badge-link title="@@badgeName@@"> <span class="asset-thumb-container icon-@@badgeIcon@@" title="@@badgeName@@"></span> <span class="text-overflow item-name">@@badgeName@@</span> </a>';
  const badges = s.lastIndexOf('<div class=section ng-controller=profileUtilitiesController>', s.indexOf('Roblox Badges'));
  slots.badges = s.slice(badges, elementEnd(s, badges));
  s = `${s.slice(0, badges)}@@raw:badges@@${s.slice(elementEnd(s, badges))}`;
  s = replaceOnce(s, /(Join Date<p class=text-lead>)[^<]*/, '$1@@joined@@', 'join date');
  s = replaceOnce(s, /(Place Visits<p class=text-lead>)[^<]*/, '$1@@placeVisits@@', 'visits');
  const collections = s.indexOf('<div class="section profile-collections"');
  s = `${s.slice(0, collections)}@@raw:friends@@${s.slice(collections)}`;
  const created = s.indexOf('<div class=profile-game ng-controller=profileGridController');
  let games = s.slice(created, elementEnd(s, created));
  s = `${s.slice(0, created)}@@raw:creations@@${s.slice(elementEnd(s, created))}`;
  const slides = games.indexOf('<ul class="slide-items-container switcher-items hlist">');
  let slide = /<li class="switcher-item slide-item-container active"[\s\S]*?(?=<li class="switcher-item)/.exec(games)[0].replace(THUMBNAIL, '');
  const [, placeId] = /data-emblem-id=(\d+)/.exec(slide);
  slide = slide.replace(/currPage == 0/, 'currPage == @@index@@').replace('data-index=0', 'data-index=@@index@@').replace('slide-item-container active"', 'slide-item-container@@active@@"');
  slide = slide.replaceAll(placeId, '@@placeId@@').replace('Position=1', 'Position=@@position@@');
  slide = replaceOnce(slide, /src=\S+ data-src=\S+/, 'src="@@gameImage@@" data-src="@@gameImage@@"', 'slide image');
  slide = replaceOnce(slide, /(slide-item-name games" ng-non-bindable>)[^<]*/, '$1@@gameName@@', 'slide name');
  slide = replaceOnce(slide, /(slide-item-description games" ng-non-bindable>)[\s\S]*?(<\/div>)/, '$1@@gameDescription@@$2', 'slide description');
  slide = replaceOnce(slide, /(slide-item-members-count">)[^<]*/, '$1@@playing@@', 'slide players');
  slots.slideItem = replaceOnce(slide, /(slide-item-my-rank games">)[^<]*/, '$1@@visits@@', 'slide visits');
  games = `${games.slice(0, slides)}<ul class="slide-items-container switcher-items hlist">@@raw:slides@@</ul>${games.slice(games.indexOf('<a class="carousel-control left"'))}`;
  games = replaceOnce(games, /(<ul class="hlist game-cards"[^>]*>)[\s\S]*?(<\/ul><a ng-click=loadMore\(\))/, '$1@@raw:gridItems@@$2', 'creation grid');
  slots.creations = replaceOnce(games, /ng-show="\d+ > 6/, 'ng-show="@@gameCount@@ > 6', 'creation count');
  s = drop(s, '<div class=profile-ads-container>', 'profile ads');
  s = s.replaceAll('/users/1/', '/users/@@profileId@@/').replaceAll('userId=1&', 'userId=@@profileId@@&').replaceAll('userId=1"', 'userId=@@profileId@@"').replaceAll('recipientId=1"', 'recipientId=@@profileId@@"').replaceAll('data-target-user-id=1 ', 'data-target-user-id=@@profileId@@ ').replaceAll('data-friend-request-id=0', 'data-friend-request-id=@@requestId@@').replaceAll('UserProfile?id=1&', 'UserProfile?id=@@profileId@@&').replaceAll('users%2F1%2F', 'users%2F@@profileId@@%2F');
  return s.replaceAll('"profileusername":"ROBLOX"', '"profileusername":"@@profileName@@"').replaceAll('alt=ROBLOX', 'alt="@@profileName@@"').replaceAll('>ROBLOX<', '>@@profileName@@<').replaceAll('>ROBLOX has no', '>@@profileName@@ has no');
}

function itemContent(content, slots) {
  let s = content;
  const set = {
    'item-id': 'itemId', 'item-name': 'itemName', 'asset-type': 'assetType', 'product-id': 'productId', 'expected-price': 'price', 'seller-name': 'creatorName', 'expected-seller-id': 'creatorId',
    'user-id': 'userId', 'current-time': 'currentTime', 'avatar-wear-url': 'wearUrl', 'avatar-remove-url': 'removeUrl', 'authenticateduser-isnull': 'signedOut', 'user-balance-robux': 'balance', 'continueshopping-url': 'itemUrl',
  };
  for (const [name, token] of Object.entries(set)) s = replaceOnce(s, new RegExp(`(\\sdata-${name}=)"[^"]*"`), `$1"@@${token}@@"`, name);
  s = replaceOnce(s, /(data-imageurl =)"[^"]*"/, '$1"@@itemImage@@"', 'purchase picture');
  s = replaceOnce(s, /(<div class="border-bottom item-name-container">\s*<h2>)[^<]*/, '$1@@itemName@@', 'item heading');
  s = replaceOnce(s, /(<div id="item-container"\s+class="page-content[^"]*)"/, '$1@@menuShown@@"', 'item menu space');
  s = replaceOnce(s, /<a href='[^']*\/users\/1\/profile\/' class='text-name'>ROBLOX<\/a>/, '<a href="@@creatorUrl@@" class="text-name">@@creatorName@@</a>', 'creator link');
  s = replaceOnce(s, /data-url="\/thumbnail\/asset\?assetId=\d+&amp;/, 'data-url="@@thumbnailUrl@@&amp;', 'thumbnail address');
  s = s.replace(/data-3d-url="[^"]*"/g, 'data-3d-url="@@threeDeeUrl@@"').replace(/<img\s+class=''\s+src='[^']*'\s*\/>/g, '<img class="" src="@@itemImage@@"/>');
  s = replaceOnce(s, /<div class="equipped-marker"><\/div>/, '<div class="equipped-marker@@equipped@@"></div>', 'equipped marker');
  const box = s.indexOf('<div class="clearfix price-container">');
  s = `${s.slice(0, box)}@@raw:priceBox@@${s.slice(elementEnd(s, box))}`;
  s = between(s, '<pre class="description-content">', '</pre>', 'itemDescription');
  s = replaceOnce(s, /(Type<\/div>\s*<span class="field-content">)[^<]*/, '$1@@typeName@@', 'item type');
  s = replaceOnce(s, /(<pre id="item-details-description"[^>]*>)[\s\S]*?(<span class="hidden toggle-content")/, '$1@@itemDescription@@$2', 'item description');
  if (s.includes('id="toggle-favorite"')) {
    s = replaceOnce(s, /data-assetid="\d+"/, 'data-assetid="@@itemId@@"', 'favorite id');
    s = replaceOnce(s, /data-isguest="True"/, 'data-isguest="False"', 'favorite guest');
    s = replaceOnce(s, /data-signin-url="[^"]*"/, 'data-signin-url="/newlogin"', 'favorite sign in');
    s = replaceOnce(s, /<span title="[^"]*" class="text-favorite favoriteCount [^"]*" id="result">[^<]*/, '<span title="@@favorites@@" class="text-favorite favoriteCount @@favorites@@" id="result">@@favoritesText@@', 'favorite count');
    s = replaceOnce(s, /id="favorite-icon" class="icon-favorite "/, 'id="favorite-icon" class="icon-favorite @@favorited@@"', 'favorite state');
    s = replaceOnce(s, /initializeWithModelValues\(\d+, \d+, 7\)/, 'initializeWithModelValues(@@itemId@@, @@assetTypeId@@, 7)', 'recommendations');
  }
  const top = s.indexOf('<div class="section-content top-section');
  if (top < 0) throw new Error('pattern not found: item menu');
  const bottom = elementEnd(s, top) - '</div>'.length;
  s = `${s.slice(0, bottom)}@@raw:menu@@${s.slice(bottom)}`;
  const parts = s.indexOf('<div class="bundle-items">');
  if (parts >= 0) {
    slots.part = '<li class="list-item item-card"> <div class="item-card-container"> <a href="@@itemUrl@@" class="item-card-link"> <div class="item-card-thumb-container"> <img src="@@itemImage@@" alt="@@itemName@@" class="item-card-thumb"/> </div> <div class="text-overflow item-card-name">@@itemName@@</div> </a> <div class="text-overflow item-card-creator"> <span class="xsmall text-label">@@typeName@@</span> </div> </div> </li>';
    const list = s.indexOf('<ul class="hlist item-cards">', parts);
    s = `${s.slice(0, list)}<ul class="hlist item-cards">@@raw:parts@@${s.slice(s.indexOf('</ul>', list))}`;
  }
  return s;
}

function limitedContent(content, slots) {
  let s = itemContent(content, slots);
  s = replaceOnce(s, /(data-is-limited-unique=)"true"/, '$1"@@isUnique@@"', 'limited kind');
  s = replaceOnce(s, /(data-lowest-private-sale-userasset-id=)"\d+"/, '$1"@@bestAssetId@@"', 'lowest sale');
  s = replaceOnce(s, /(data-user-bc=)"0"/, '$1"@@membership@@"', 'membership');
  s = replaceOnce(s, /(data-original-title=)"Serialized limited release, resellable\."/, '$1"@@restriction@@"', 'limited tooltip');
  s = replaceOnce(s, /icon-limited-unique-label/, 'icon-@@restrictionTag@@-label', 'limited label');
  const attributes = s.indexOf('<div class="text-label field-label">Attributes</div>');
  const row = s.lastIndexOf('<div class="clearfix item-field-container">', attributes);
  s = `${s.slice(0, row)}${s.slice(elementEnd(s, row))}`;
  s = replaceOnce(s, /<a class="text-name item-genre" href="[^"]*">[^<]*<\/a>/, '<a class="text-name item-genre" href="https://www.roblox.com/all-catalog"> All </a>', 'genre');
  const tabs = s.indexOf('<div class="rbx-tabs-horizontal resale-pricechart-tabs">');
  if (tabs < 0) throw new Error('pattern not found: price chart');
  return s;
}

function groupDetails(content, slots, html) {
  const urls = /Roblox\.EnvironmentUrls = (\{\s*abuseAppSite[\s\S]*?\})/.exec(html);
  const from = content.indexOf('<div id="group-container"');
  if (!urls || from < 0) throw new Error('pattern not found: group page');
  return `<script>$.extend(Roblox.EnvironmentUrls, ${urls[1].replace(/\s+/g, ' ')});</script>${content.slice(from, elementEnd(content, from))}`;
}

const APP_PAGES = {
  itemgear: { content: limitedContent },
  profile: { content: profileContent },
  item: { content: itemContent },
  bundle: { content: itemContent },
  badge: { content: productContent },
  gamepass: { content: productContent },
  catalog: { content: (s) => replaceOnce(s, /init\('False', 'True'\)/, "init('@@splash@@', 'True')", 'catalog init') },
  inventory: { older: true, content: assetsExplorer },
  favorites: { older: true, content: assetsExplorer },
  messages: {
    older: true,
    content: (s) => replaceOnce(
      replaceOnce(s.replace('https://www.roblox.com/users/1/profile/', '@@robloxProfile@@'), /totalAnnouncements\s*:\s*"\d+"/, 'totalAnnouncements : 0', 'announcements'),
      /robloxUserThumbnail:\s*"[^"]*"/, 'robloxUserThumbnail: "@@robloxThumbnail@@"', 'default sender picture'),
  },
  avatar: { older: true, content: (s) => replaceOnce(s, /(<img alt=\S+ src=)https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/, '$1"@@avatarImage@@"', 'avatar picture') },
  settings: {
    older: true,
    content: (s) => replaceOnce(s.replace(/<script\b[^>]*gigya[^>]*>\s*<\/script>/, ''), /(__RequestVerificationToken" type="hidden" value=")[^"]*/, '$1', 'settings token')
      .replace('data-is-new-account-country-setting-enabled="true"', 'data-is-new-account-country-setting-enabled="false"'),
  },
  groups: { older: true, root: '<div id="Body"', content: () => '', css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___97752159f1f172672c0c59de45cda89c'] },
  groupadmin: { older: true, signedOut: true, root: '<div id="Body"', content: () => '', css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___6f9dc4f34325ddb673c278ef403da7a8'] },
  groupdetails: { content: groupDetails, scripts: 5 },
  develop: { older: true, root: '<div id=Body', content: developContent, css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___1e859b9dae24c5746abf8d028ea42a65'] },
  money: { older: true, root: '<div id="Body"', content: moneyContent, css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___98fa5ae5259022e09d023eb90253ac78'] },
  robux2019: { older: true, signedOut: true, content: robuxContent, css: ['page___21f89fd3c43e32fe2ca2ea29528ca1d2'] },
  membership: { older: true, signedOut: true, root: '<div id=Body class', content: membershipContent, css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___8f2916e7f643ac364bd6a08bff1f2551'] },
  payment: { older: true, signedOut: true, root: '<div id=Body class', content: paymentContent, css: ['MainCSS___6676c181142ede0d5bf49897d1cd5279', 'page___daf0585ef0579f575e50fe38ab26b46d'] },
  robloxbadges: { older: true, signedOut: true, content: badgesContent },
  terms: { older: true, signedOut: true, content: documentContent },
  privacy: { older: true, signedOut: true, content: documentContent },
  requesterror: { older: true, signedOut: true, content: errorContent },
  create: { older: true, signedOut: true, content: createContent, css: ['page___17b9302780b8ca4bba67cde5ab53ea7d'] },
  usersearch: { content: (s) => s },
  groupsearch: { content: (s) => s },
};

export const APP_PAGE_IDS = Object.keys(APP_PAGES);

export function appPages(captures, templateBundles, angularBundles, languageStrings, pageBundles) {
  const scripts = Object.fromEntries(Object.entries(captures).map(([id, html]) => [id, [...html.matchAll(BUNDLE)].map((m) => m[1])]));
  const ext = new Map(Object.values(captures).flatMap((html) => [...html.matchAll(BUNDLE)].map((m) => [m[1], `.js${m[2] ?? ''}`])));
  const tag = (h) => `<script src=https://js.rbxcdn.com/${h}${ext.get(h)}></script>`;
  return Object.fromEntries(Object.entries(captures).map(([id, html]) => {
    const all = scripts[id].filter((h) => !APP_PAGES[id].older || pageBundles.has(h));
    const apps = all.filter((h) => !templateBundles.has(h));
    const r = contentRange(html, APP_PAGES[id].root);
    const slots = {};
    const content = APP_PAGES[id].content(withoutAds(html.slice(r.innerStart, r.innerEnd)).replace(RECAPTCHA, ''), slots, html);
    const title = /<title>([\s\S]*?)<\/title>/.exec(html)[1].trim().replace(/ - Roblox$/i, '');
    const css = (APP_PAGES[id].css?.map((name) => `https://static.rbxcdn.com/css/${name}_m.css/fetch`) ?? [...new Set(html.match(PAGE_CSS))]).map((u) => `<link rel=stylesheet href=${u}>`).join('');
    const pageName = /data-internal-page-name=["']?([A-Za-z]*)/.exec(html)[1] || (id === 'groupsearch' ? 'GroupSearch' : 'Page');
    return [id, {
      title, pageName, signedOutTemplates: !APP_PAGES[id].older || Boolean(APP_PAGES[id].signedOut), languageScript: APP_PAGES[id].older ? '' : `<script>${languageStrings.get(scripts[id].find((h) => languageStrings.has(h)))}</script>`, angularScript: APP_PAGES[id].older ? '' : tag(scripts[id].find((h) => angularBundles.has(h))), pageCss: css, pageEndpoints: '', content, ...slots,
      pageTemplates: all.filter((h) => templateBundles.has(h)).map(tag).join(''),
      pageScripts: (APP_PAGES[id].older ? apps : apps.slice(-(APP_PAGES[id].scripts ?? 1))).map(tag).join(''),
    }];
  }));
}
