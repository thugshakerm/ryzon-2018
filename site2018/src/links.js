const S = String.raw`(?:\\?\/)`;
const REST = String.raw`(?:[\w\-./?=&;#%+]|\\\/)*`;
const outside = (host) => new RegExp(String.raw`https?:${S}${S}${host}(?![\w-])${REST}`, 'gi');

const MOVED = [
  [new RegExp(String.raw`https?:${S}${S}www\.roblox\.com${S}all-catalog`, 'gi'), '/catalog/'],
  [outside(String.raw`blog\.roblox\.com`), '/info/blog'],
  [new RegExp(String.raw`https?:${S}${S}corp\.roblox\.com${S}careers${S}?`, 'gi'), '/info/jobs'],
  [new RegExp(String.raw`https?:${S}${S}corp\.roblox\.com${S}parents`, 'gi'), '/info/parents'],
  [outside(String.raw`corp\.roblox\.com`), '/info/about'],
  [outside(String.raw`devforum\.roblox\.com`), '/Forum/Default.aspx'],
  [outside(String.raw`(?:en\.help|help|wiki|developer)\.roblox\.com`), '/info/help'],
  [outside(String.raw`(?:www\.)?(?:amazon\.com${S}roblox|amzn\.com)`), '/catalog'],
  [outside(String.raw`(?:itunes\.apple\.com${S}us${S}app${S}roblox-mobile|play\.google\.com${S}store${S}apps${S}details\?id=com\.roblox\.client|www\.microsoft\.com${S}en-us${S}(?:p|store${S}games)${S}roblox)`), '/'],
  [outside(String.raw`(?:www\.facebook\.com${S}roblox|twitter\.com${S}roblox|www\.linkedin\.com${S}company${S}147977|www\.instagram\.com${S}roblox|www\.youtube\.com${S}user${S}roblox|plus\.google\.com${S}\+?roblox|www\.twitch\.tv${S}roblox)`), '/'],
];

const CUT = [
  [/"sameAs"\s*:\s*\[[^\]]*\]/g, '"sameAs" : []'],
  [/<ul id="AppStoreContainer"[\s\S]*?<\/ul>/g, ''],
  [/<script type="text\/javascript" src="https:\/\/cdns\.gigya\.com[^>]*>[\s\S]*?<\/script>/g, ''],
  [/(IsFacebookSignInEnabled&quot;:)true/g, '$1false'],
  [/<li><a id=nav-shop class=roblox-shop-interstitial>[\s\S]*?<\/a>(?=<li)/g, ''],
  [/<meta name="twitter:(?:app|site|creator)[^>]*>/g, ''],
  [/<a href=mailto:info@roblox\.com([^>]*)>info@roblox\.com<\/a>/g, '<a href=/info/help$1>Help</a>'],
  [/ roblox-interstitial\b/g, ''],
  [/You can access Roblox on PC, Mac, iOS, Android, Amazon Devices, and Xbox One\. Roblox adventures are accessible from any device, so players can imagine/g, 'You can play Roblox right in your browser, with nothing to install, so players can imagine'],
  [/With the largest user-generated online gaming platform, and over 15 million games created by users, Roblox is the #1 gaming site for kids and teens \(comScore\)\.\s*/g, ''],
];

const TRACKERS = /www\.googletagservices\.com\/tag\/js\/gpt\.js|(?:https?:)?\/\/www\.youtube\.com\/iframe_api|\('https:' == document\.location\.protocol \? 'https:\/\/ssl' : 'http:\/\/www'\) \+ '\.google-analytics\.com\/ga\.js'/g;

export function stayHome(text, domain, portSuffix = '') {
  const empty = `www.${domain}${portSuffix}/pages/none.js`;
  let out = text
    .replace(TRACKERS, (m) => (m.startsWith('www.') ? empty : m.startsWith('(') ? `'//${empty}'` : `//${empty}`))
    .replace(/(data-regex="[^"]*?\*)\(\(\(m\|de\|www[\s\S]*?(?=\(\?!\\\/\[A-Za-z0-9-\+)/g, (m, start) => `${start}((${domain.replace(/\./g, '\\.')}))`);
  for (const [pattern, to] of CUT) out = out.replace(pattern, to);
  for (const [pattern, to] of MOVED) out = out.replace(pattern, to);
  return out;
}

export function contentPolicy({ scheme, domain, portSuffix }) {
  const own = `'self' ${scheme}://*.${domain}${portSuffix}`;
  const socket = `${scheme === 'https' ? 'wss' : 'ws'}://*.${domain}${portSuffix}`;
  return [
    `default-src ${own}`,
    `script-src ${own} 'unsafe-inline' 'unsafe-eval'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} blob:`,
    `connect-src ${own} ${socket}`,
    `form-action ${own}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}
