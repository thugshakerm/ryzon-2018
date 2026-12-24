import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cdnFile } from './fetch.mjs';
import { APP_PAGE_IDS, appPages, withoutAds } from './app-pages.mjs';
import { contentRange, firstDifference, replaceOnce } from './html.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(root, 'vendor');
const out = path.join(vendor, 'templates');
const SIGNED_IN = ['home', 'friends', 'gamedetail'];
const SHELL_LEANBASE = { from: /leanbase___[0-9a-f]{32}_m\.css/, to: 'leanbase___49aad29dafc0d6c6966d24e041dc3b82_m.css' };
const STANDALONE = ['landing', 'login'];

const THIRD_PARTY_HOSTS = [
  'imasdk\\.googleapis\\.com',
  'oss\\.maxcdn\\.com',
  'roblox-api\\.funcaptcha\\.com',
  'www\\.google\\.com/recaptcha',
  'cdns\\.gigya\\.com',
  'ssl\\.google-analytics\\.com',
  'www\\.google-analytics\\.com',
  'sb\\.scorecardresearch\\.com',
  'h\\.online-metrix\\.net',
  'www\\.googletagservices\\.com',
  'chatsite\\.roblox\\.com',
];

function sanitize(html) {
  const hosts = THIRD_PARTY_HOSTS.join('|');
  return html
    .replace(new RegExp(`<script\\b[^>]*\\bsrc=["']?(?:https?:)?//(?:${hosts})[^>]*>\\s*</script>`, 'gi'), '')
    .replace(new RegExp(`<link\\b[^>]*\\bhref=["']?(?:https?:)?//(?:${hosts})[^>]*>`, 'gi'), '')
    .replace(/<script>(?:(?!<\/script>)[\s\S])*?(?:_gaq|_comscore)[\s\S]*?<\/script>/g, '')
    .replace(/<script>\$\(function\(\)\{var name='[^']*';var hashRegex='[^']*';var devType='[^']*';if\(Roblox&&Roblox\.Hashcash\)\{Roblox\.Home\.doProofOfWork\(name,hashRegex,devType\);\}\}\);<\/script>/g, '')
    .replace(/<noscript>\s*<img[^>]*scorecardresearch[^>]*>\s*<\/noscript>/gi, '')
    .replace(/videoPreRollDFP\.showVideoPreRoll=true/g, 'videoPreRollDFP.showVideoPreRoll=false')
    .replace(/customTargeting\.(userAge|userAgeOrSegment|userGender|gameGenres)="[^"]*"/g, 'customTargeting.$1=""')
    .replace(/ data-machine-id=["']?[A-Za-z0-9-]+["']?/g, '');
}

function captureUser(html) {
  const m = /<meta name=["']?user-data["']? data-userid=["']?(\d+)["']? data-name=["']?([A-Za-z0-9_]+)["']?/.exec(html);
  return m ? { id: m[1], name: m[2] } : null;
}

async function pageTemplateBundles() {
  const bundles = JSON.parse(await readFile(path.join(root, 'reference', 'bundles.json'), 'utf8'));
  const templates = new Set();
  const angular = new Set();
  const strings = new Map();
  const pageBundles = new Set();
  for (const b of bundles.filter((x) => x.kind === 'js')) {
    const js = await readFile(cdnFile(b.url), 'utf8');
    if (js.includes('angular.module("pageTemplateApp"')) templates.add(b.name);
    if (/^[^\n]*[bB]undle: page(?:_splitApps)?___/.test(js)) pageBundles.add(b.name);
    const language = js.split(/\n?;\/\/ (?=[~\w])/).filter((part) => /^~\/Generated\/js\/Roblox_TranslationResources_\S+\s/.test(part)).map((part) => part.slice(part.indexOf('\n') + 1).trim());
    if (language.length && js.includes('leancore/BootstrapNamespacing.js')) strings.set(b.name, language.join('\n'));
    if (js.slice(0, 2000).includes('angular/angular.min.js')) angular.add(b.name);
  }
  return { bundles, templates, angular, strings, pageBundles };
}

function slotHead(pre, slots) {
  let s = pre;
  s = s.replace(/<title>([\s\S]*?)<\/title>/, (m, t) => {
    slots.title = t.trim().replace(/ - Roblox$/, '');
    return '<title>@@title@@ - Roblox</title>';
  });
  s = replaceOnce(s, /<meta name=description content="([^"]*)">/, (m, d) => {
    slots.description = d;
    return '<meta name=description content="@@description@@">';
  }, 'description');
  s = replaceOnce(s, /(<\/script>)([\s\S]*?)(<meta name=user-data )/, (m, a, block, b) => {
    slots.headMeta = block;
    return `${a}@@raw:headMeta@@${b}`;
  }, 'head meta block');
  s = replaceOnce(s, /((?:<meta property=al:[^>]*>)*)(<!--\[if lt IE 9\]>)/, (m, block, b) => {
    slots.headAppLinks = block;
    return `@@raw:headAppLinks@@${b}`;
  }, 'app link block');
  s = replaceOnce(s, /(<ul data-toggle=dropdown-menu class=dropdown-menu role=menu>)([\s\S]*?)(<\/ul>)/, (m, a, items, b) => {
    slots.searchOptions = items;
    return `${a}@@raw:searchOptions@@${b}`;
  }, 'search options');
  s = s.replace(/data-internal-page-name=([A-Za-z]+)/g, (m, n) => {
    slots.pageName = n;
    return 'data-internal-page-name=@@pageName@@';
  });
  s = replaceOnce(s, /<link rel=canonical href=([^ >]+)>/, (m, href) => {
    slots.canonical = href;
    return '<link rel=canonical href=@@canonical@@>';
  }, 'canonical');
  s = replaceOnce(s, /((?:<link rel=stylesheet href=https:\/\/static\.rbxcdn\.com\/css\/page___[0-9a-f]{32}_m\.css\/fetch>)+)/, (m, css) => {
    slots.pageCss = css;
    return '@@raw:pageCss@@';
  }, 'page css');
  const marker = 'Roblox.Endpoints.Urls=Roblox.Endpoints.Urls||{};';
  const at = s.lastIndexOf(marker);
  const end = s.indexOf('</script>', at);
  slots.pageEndpoints = s.slice(at + marker.length, end);
  s = `${s.slice(0, at + marker.length)}@@raw:pageEndpoints@@${s.slice(end)}`;
  return s;
}

function slotTail(post, slots, shellBundles, templateBundles) {
  let s = post.replace(/returnUrl=([^"&]+)/g, (m, v) => {
    slots.returnUrl = decodeURIComponent(v);
    return 'returnUrl=@@returnUrl@@';
  });
  const tag = /<script\b[^>]*src=https:\/\/js\.rbxcdn\.com\/([0-9a-f]{32})\.js\.gzip><\/script>/g;
  const groups = [];
  let m;
  while ((m = tag.exec(s))) {
    if (shellBundles.has(m[1])) continue;
    const last = groups[groups.length - 1];
    if (last && last.end === m.index) {
      last.end = m.index + m[0].length;
      last.hashes.push(m[1]);
    } else groups.push({ start: m.index, end: m.index + m[0].length, hashes: [m[1]] });
  }
  for (const g of groups.reverse()) {
    const name = g.hashes.some((h) => templateBundles.has(h)) ? 'pageTemplates' : 'pageScripts';
    if (slots[name] !== undefined) throw new Error(`two ${name} groups`);
    slots[name] = s.slice(g.start, g.end);
    s = `${s.slice(0, g.start)}@@raw:${name}@@${s.slice(g.end)}`;
  }
  slots.pageTemplates ??= '';
  slots.pageScripts ??= '';
  return s;
}

function fill(template, values) {
  return template.replace(/@@(raw:)?([A-Za-z]+)@@/g, (m, raw, name) => {
    if (!(name in values)) throw new Error(`no value for ${name}`);
    return name === 'returnUrl' ? encodeURIComponent(values[name]) : values[name];
  });
}

function tokenizeUser(text, user) {
  return text
    .replace(new RegExp(`\\b${user.id}\\b`, 'g'), '@@userId@@')
    .replace(new RegExp(`\\b${user.name}\\b`, 'g'), '@@username@@')
    .replace(/data-isunder13=(true|false)/g, 'data-isunder13=@@isUnder13@@')
    .replace(/(age-bracket-label-username>@@username@@: <\/span>)[^<]*/g, '$1@@ageBracket@@')
    .replace(/(id=nav-robux-amount>)[^<]*/g, '$1@@robux@@');
}

function personalDataLeft(text, user) {
  const found = [];
  if (user && text.includes(user.name)) found.push(`username ${user.name}`);
  if (user && new RegExp(`\\b${user.id}\\b`).test(text)) found.push(`user id ${user.id}`);
  for (const m of text.matchAll(/\/users\/(\d+)\//g)) found.push(`user link ${m[0]}`);
  for (const m of text.matchAll(/https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/g)) found.push(`thumbnail ${m[0]}`);
  return [...new Set(found)];
}

function homeContent(content, slots) {
  let s = content;
  const list = /(<ul class="hlist friend-list">)([\s\S]*?)(<\/ul>)/.exec(s);
  if (!list) throw new Error('home friends list not found');
  const first = /<li id=friend_[\s\S]*?(?=<li id=friend_|$)/.exec(list[2]);
  slots.friendItem = first[0]
    .replace(/friend_(\d+)/g, 'friend_@@friendId@@')
    .replace(/\/users\/\d+\/profile/g, '/users/@@friendId@@/profile')
    .replace(/userId=\d+/g, 'userId=@@friendId@@')
    .replace(/(title|alt)=[A-Za-z0-9_]+/g, '$1=@@friendName@@')
    .replace(/(<span class="text-overflow friend-name">)[^<]*/, '$1@@friendName@@')
    .replace(/src=https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/g, 'src=@@friendHeadshot@@')
    .replace(/<a class="friend-status place-link"[\s\S]*?<\/a>/g, '');
  s = s.replace(list[0], `${list[1]}@@raw:friendItems@@${list[3]}`);
  s = replaceOnce(s, /<h3>Friends \(\d+\)<\/h3>/, '<h3>Friends (@@friendCount@@)</h3>', 'friend count');

  const activity = /(<div id=friend-activity[\s\S]*?<ul class="hlist game-cards">)([\s\S]*?)(<\/ul>)/.exec(s);
  if (!activity) throw new Error('friend activity not found');
  const cards = activity[2].split(/(?=<li class="list-item game-card">)/).filter(Boolean);
  slots.gameCardItem = cards[0]
    .replace(/PlaceId=\d+/, 'PlaceId=@@placeId@@')
    .replace(/Position=\d+/, 'Position=@@position@@')
    .replace(/https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/g, '@@gameThumbnail@@')
    .replace(/alt="[^"]*"/, 'alt="@@gameName@@"')
    .replace(/title="[^"]*" ng-non-bindable>[^<]*</, 'title="@@gameName@@" ng-non-bindable>@@gameName@@<')
    .replace(/(<div class=game-card-name-secondary>)[\d,]+ Playing/, '$1@@playerCount@@ Playing')
    .replace(/data-upvotes=\d+ data-downvotes=\d+/, 'data-upvotes=@@upvotes@@ data-downvotes=@@downvotes@@')
    .replace(/(class=vote-down-count>)[\d,]+/, '$1@@downvotesText@@')
    .replace(/(class=vote-up-count>)[\d,]+/, '$1@@upvotesText@@')
    .replace(/\/users\/\d+\/profile ng-non-bindable>[^<]*/, '/users/@@creatorId@@/profile ng-non-bindable>@@creatorName@@');
  s = s.replace(activity[0], `${activity[1]}@@raw:friendActivityItems@@${activity[3]}`);

  s = replaceOnce(s, /<div id=friend-activity class="?([^">]*)"?>/, '<div id=friend-activity class="$1 @@friendActivityHidden@@">', 'friend activity section');

  const feed = /(<ul class="vlist feeds">)([\s\S]*?)(<\/ul>)/.exec(s);
  if (!feed) throw new Error('feed not found');
  const post = feed[2].split(/(?=<li class=list-item>)/).find((x) => x.includes('/My/Groups.aspx?gid='));
  slots.groupFeedItem = post
    .replace(/(My\/Groups\.aspx\?gid=|my\/groups\.aspx\?gid=)\d+/gi, '$1@@groupId@@')
    .replace(/https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/g, '@@groupThumbnail@@')
    .replace(/(gid=@@groupId@@">)[^<]*/, '$1@@groupName@@')
    .replace(/(<p class="feedtext linkify">)[\s\S]*?(<\/p>)/, '$1"@@postText@@"$2')
    .replace(/\/users\/\d+\/profile class=text-name>[^<]*/, '/users/@@posterId@@/profile class=text-name>@@posterName@@')
    .replace(/(<span class="xsmall text-date-hint">)[^<]*/, '$1@@postedAt@@')
    .replace(/Feed\?id=\d+&amp;redirectUrl=[^"]*/, 'Feed?id=@@postId@@&amp;redirectUrl=@@reportReturnUrl@@');
  s = s.replace(feed[0], `${feed[1]}@@raw:feedItems@@${feed[3]}`);

  s = replaceOnce(s, /(<ul class=blog-news>)[\s\S]*?(<\/ul>)/, '$1@@raw:newsItems@@$2', 'blog news');
  s = replaceOnce(s, /(<h3>Blog News<\/h3><a href=)[^ >]+/, '$1@@newsUrl@@', 'blog link');
  s = replaceOnce(s, /(id=txtStatusMessage maxlength=254 placeholder="What are you up to\?" value=")[^"]*/, '$1@@status@@', 'status');
  s = replaceOnce(s, /(class="avatar avatar-headshot-lg"> <img alt=avatar src=)https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/, '$1@@headshot@@', 'headshot');
  return s;
}

const AD_FRAME = /<iframe\b[^>]*user-sponsorship[^>]*><\/iframe>/g;

function replaceAll(s, pattern, value, what) {
  if (!s.includes(pattern)) throw new Error(`${what} not found`);
  return s.split(pattern).join(value);
}

function cutBetween(s, from, to, value, what) {
  const start = s.indexOf(from);
  const end = s.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`${what} not found`);
  return s.slice(0, start) + value + s.slice(end);
}

function gameDetailContent(content) {
  let s = content.replace(AD_FRAME, '');
  s = cutBetween(s, '<div class="item active">', '<a class="left carousel-control"', '@@raw:carouselItems@@</div>', 'carousel');
  s = cutBetween(s, '<div id=rbx-vip-servers', '<div id=my-recommended-games', '@@raw:gameBadges@@', 'about tab servers');
  s = cutBetween(s, '<ul class="hlist game-cards game-cards-sm">', '</ul>', '<ul class="hlist game-cards game-cards-sm">@@raw:recommendedItems@@', 'recommended games');
  s = cutBetween(s, '<li id=tab-leaderboards', '<li id=tab-game-instances', '', 'leaderboards tab');
  s = cutBetween(s, '<div class=tab-pane id=leaderboards>', '<div class="tab-pane game-instances"', '', 'leaderboards');
  s = cutBetween(s, '<div id=rbx-vip-servers', '<div id=rbx-friends-running-games', '', 'servers tab private servers');
  s = replaceOnce(s, /(<div class=game-creator><span class=text-label>By<\/span>\s*<a class=text-name href=)"[^"]*">[^<]*/, '$1"https://web.roblox.com/users/@@creatorId@@/profile">@@creatorName@@', 'creator');
  s = replaceOnce(s, /<span title=[\d,]+ class="text-favorite favoriteCount [\d,]+" id=result>[^<]*/, '<span title=@@favorites@@ class="text-favorite favoriteCount @@favorites@@" id=result>@@favoritesText@@', 'favorites');
  s = replaceOnce(s, /id=favorite-icon class=icon-favorite>/, 'id=favorite-icon class="icon-favorite @@favorited@@">', 'favorite icon');
  s = replaceOnce(s, /data-original-title="Add to Favorites"/, 'data-original-title="@@favoriteLabel@@"', 'favorite label');
  s = replaceOnce(s, /(<pre class="game-description linkify">)[\s\S]*?(<\/pre>)/, '$1@@gameDescription@@$2', 'description');
  const stat = (label, value) => {
    s = replaceOnce(s, new RegExp(`(<p class=text-label>${label}<p class=text-lead)(?: title=[\\d,]+)?>[^<]*`), `$1${value}`, label);
  };
  stat('Playing', '>@@playing@@');
  stat('Visits', ' title=@@visits@@>@@visitsText@@');
  stat('Created', '>@@created@@');
  stat('Updated', '>@@updated@@');
  stat('Max Players', '>@@maxPlayers@@');
  s = replaceOnce(s, /<a class=text-name href="https:\/\/web\.roblox\.com\/games\?GenreFilter=13">Adventure<\/a>/, 'All', 'genre');
  s = replaceOnce(s, /(<input name=__RequestVerificationToken type=hidden value=)[^>]*/, '$1""', 'token');
  s = replaceOnce(s, /data-user-balance-robux=\d+/, 'data-user-balance-robux=@@balance@@', 'balance');
  s = replaceOnce(s, /data-imageurl=https:\/\/t\d\.rbxcdn\.com\/[0-9a-f]{32}/, 'data-imageurl="@@gameThumbnail@@"', 'purchase image');
  s = replaceAll(s, '1438054158', '@@placeId@@', 'place id');
  s = replaceAll(s, 'One-Piece-Bizarre-Adventures', '@@gameSlug@@', 'slug');
  s = replaceAll(s, 'One Piece Bizarre Adventures', '@@gameName@@', 'name');
  return s;
}

function friendsContent(content) {
  let s = content.replace(/<script\b[^>]*recaptcha[^>]*><\/script>/g, '');
  s = replaceOnce(s, /data-userid=\d+ data-loggedinuserid=\d+/, 'data-userid=@@profileId@@ data-loggedinuserid=@@userId@@', 'friends ids');
  s = replaceOnce(s, /(data-unfriendurl=\S+ data-username=)[A-Za-z0-9_]+/, '$1@@profileName@@', 'friends name');
  const captcha = s.indexOf('<script>var Roblox=Roblox||{};$(function(){var captcha=Roblox.Captcha;');
  if (captcha < 0) throw new Error('captcha setup not found');
  return s.slice(0, captcha) + s.slice(s.indexOf('</script>', captcha) + 9);
}

async function gamesPage() {
  const html = sanitize(await readFile(path.join(vendor, 'captures', 'games.html'), 'utf8'));
  const r = contentRange(html);
  let s = html.slice(r.innerStart, r.innerEnd).replace(AD_FRAME, '');
  s = replaceOnce(s, /data-isuserloggedin=false/, 'data-isuserloggedin=true', 'games login state');
  s = replaceOnce(s, /GamesPageContainerBehavior\.IsUserLoggedIn=false/, 'GamesPageContainerBehavior.IsUserLoggedIn=true', 'games script login state');
  s = replaceOnce(s, /data-incomingsearchquery=""/, 'data-incomingsearchquery="@@keyword@@"', 'games search');
  const css = html.match(/<link\b[^>]*href=https:\/\/static\.rbxcdn\.com\/css\/page___[0-9a-f]{32}_m\.css\/fetch>/g);
  const scripts = html.match(/<script\b[^>]*src=https:\/\/js\.rbxcdn\.com\/b2f3eb65c6[0-9a-f]{22}\.js\.gzip><\/script>/g);
  if (css?.length !== 1 || scripts?.length !== 1) throw new Error('games page bundles not found');
  return { title: 'Games', pageName: 'Games', pageCss: css[0], pageScripts: scripts[0], pageEndpoints: '', content: s };
}

async function itemMenu() {
  const bundle = await readFile(path.join(vendor, 'cdn', 'js.rbxcdn.com', '2484d1243d25e102f322f68b099faa5f.js.gzip'), 'utf8');
  const start = bundle.indexOf('var Roblox', bundle.indexOf(';// Item/ContextMenu.js'));
  const end = bundle.indexOf('\n;// ', start);
  if (start < 0 || end < start) throw new Error('the item menu script was not found');
  return `<script>${bundle.slice(start, end).trim()}</script>`;
}

const CHAT_SHEET = 'https://images.rbxcdn.com/f4d8925211682759829e2662560c7639-chat_02142018.svg';
const SILENCE = '/pages/silence.wav';
const CHAT_ROWS = { 'group-create': 0, 'cancel-gray': 2, 'party-label': 3, 'party-avatar': 3, setting: 5, close: 7, 'arrow-left': 8, 'report-person': 16, friends: 28, remove: 2, placeholder: 28 };
const CHAT_PLAIN = new Set(['close', 'arrow-left', 'report-person', 'friends', 'placeholder']);

async function chatStyles() {
  const css = await readFile(path.join(vendor, 'cdn', 'static.rbxcdn.com', 'css', 'page___2300bb5e77d5a582807589699c6213cc_m.css', 'fetch'), 'utf8');
  const start = css.indexOf('/* ~/CSS/Pages/Chat/Chat.css */');
  const end = css.indexOf('/* ~/CSS/', start + 10);
  if (start < 0 || end < start) throw new Error('the chat stylesheet was not found');
  const placed = css.slice(css.indexOf('*/', start) + 2, end).replace(/([^{}]*\.icon-chat-([a-z-]+))((?::hover)?)\{([^{}]*)\}/g, (rule, selector, icon, hover, body) => {
    const at = /background-position:(-?\d+)(?:px)? (-?\d+)(?:px)?/.exec(body);
    if (!at || !(icon in CHAT_ROWS) || selector.includes('.inApp')) return rule;
    const unit = Number(/background-size:(\d+)px/.exec(body)?.[1] ?? 40) / 2;
    const small = icon === 'cancel-gray' && selector.includes('.group-select-container');
    const row = small ? 7 : CHAT_ROWS[icon];
    const x = small ? -unit : CHAT_PLAIN.has(icon) ? 0 : Number(at[1]);
    return `${selector}${hover}{${body.replace(at[0], `background-position:${x}px ${-row * unit}px`)}}`;
  });
  return placed
    .replace(/url\(\/images\/Chat\/(?:chat|partychrome_06222016)\.svg\)/g, `url(${CHAT_SHEET})`)
    .replace(/url\(\/images\//g, 'url(https://static.rbxcdn.com/images/')
    .trim();
}

function silence(samples = 4000) {
  const wav = Buffer.alloc(44 + samples, 0x80);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples, 40);
  return wav;
}

async function chatBox() {
  const html = sanitize(await readFile(path.join(vendor, 'captures', 'chat.html'), 'utf8'));
  const start = html.indexOf('<div id="chat-container"');
  const end = html.indexOf('<script type="text/javascript">function urchinTracker', start);
  if (start < 0 || end < start) throw new Error('the chat box was not found');
  const owner = /data-userid="(\d+)"/.exec(html.slice(start, end));
  const box = html.slice(start, end).trim().replace(owner[0], 'data-userid="@@userId@@"').replace(/\/\/ Because of placeLauncher[^\n]*\n/, '\n');
  const sound = 'https://static.rbxcdn.com/Chat/sound/chatsound.mp3';
  const hasSound = await readFile(cdnFile(sound)).then(() => true, () => false);
  return `<script>Roblox.Chat={SoundFile:"${hasSound ? sound : SILENCE}"};Roblox.Party=Roblox.Party||{};</script>${box}`;
}

async function main() {
  await mkdir(path.join(out, 'pages'), { recursive: true });
  const { bundles, templates, angular, strings, pageBundles } = await pageTemplateBundles();
  const shellBundles = new Set(
    bundles.filter((b) => b.kind === 'js' && SIGNED_IN.every((p) => b.pages.includes(p))).map((b) => b.name),
  );

  let shell = null;
  let user = null;
  const pages = {};
  for (const id of SIGNED_IN) {
    const html = sanitize(await readFile(path.join(vendor, 'captures', `${id}.html`), 'utf8'));
    const r = contentRange(html);
    const slots = {};
    const pre = slotHead(html.slice(0, r.innerStart), slots);
    const post = slotTail(html.slice(r.innerEnd), slots, shellBundles, templates);
    const candidate = `${pre}@@raw:content@@${post}`;
    if (fill(candidate, { ...slots, content: html.slice(r.innerStart, r.innerEnd) }) !== html) {
      throw new Error(`${id}: shell does not reproduce the capture`);
    }
    if (shell === null) {
      shell = candidate;
      user = captureUser(html);
    } else if (candidate !== shell) {
      const at = firstDifference(shell, candidate);
      throw new Error(`${id}: shell differs from home at ${at}: ${JSON.stringify(shell.slice(at - 60, at + 80))} vs ${JSON.stringify(candidate.slice(at - 60, at + 80))}`);
    }
    pages[id] = { slots, content: html.slice(r.innerStart, r.innerEnd) };
  }

  const leanbaseLinks = shell.match(new RegExp(SHELL_LEANBASE.from, 'g')) ?? [];
  if (leanbaseLinks.length !== 1) throw new Error(`expected one leanbase stylesheet in the shell, found ${leanbaseLinks.length}`);
  let baseCss = '';
  const undated = replaceOnce(shell, /<li class="font-bold small">Events(?:<li class=rbx-nav-sponsor[^>]*>\s*<a [^>]*>\s*<img [^>]*>\s*<\/a>)+/, '', 'sidebar events');
  const shellOut = tokenizeUser(replaceOnce(undated, /<link rel=stylesheet href=[^>]*leanbase___[0-9a-f]{32}_m\.css[^>]*>/, (link) => {
    baseCss = link.replace(SHELL_LEANBASE.from, SHELL_LEANBASE.to);
    return '@@raw:baseCss@@';
  }, 'base stylesheet'), user);
  const problems = personalDataLeft(shellOut, user).map((p) => `shell: ${p}`);
  const boxed = replaceOnce(shellOut, /<div id=chat-container class="chat chat-container" chat-base><\/div>/, await chatBox(), 'chat box');
  const templated = replaceOnce(boxed, /(<div ng-modules=baseTemplateApp>)(<script[^>]*cbd9a121217c4887264ffe32686ecd52[^>]*><\/script>)(<\/div>)/, (m, open, own, close) => `${open}<script src=https://js.rbxcdn.com/fd191b5f0291d5c25d152dc56c2b10e9.js.gzip></script><script>var chatTemplates=angular.module("baseTemplateApp")._runBlocks;</script>${own}<script>[].unshift.apply(angular.module("baseTemplateApp")._runBlocks,chatTemplates);</script>${close}<script src=https://js.rbxcdn.com/a0839d10a4c4b72e1a708201e1e1de01.js.gzip></script>`, 'chat templates');
  problems.push(...personalDataLeft(templated, captureUser(await readFile(path.join(vendor, 'captures', 'chat.html'), 'utf8'))).map((p) => `chat: ${p}`));

  const home = pages.home;
  const homeSlots = { ...home.slots };
  const homeOut = withoutAds(tokenizeUser(homeContent(home.content, homeSlots), user));
  homeSlots.friendItem = tokenizeUser(homeSlots.friendItem, user);
  for (const [k, v] of Object.entries(homeSlots)) {
    for (const p of personalDataLeft(String(v), user)) problems.push(`home ${k}: ${p}`);
  }
  for (const p of personalDataLeft(homeOut, user)) problems.push(`home content: ${p}`);

  const others = {
    gamedetail: { ...pages.gamedetail.slots, title: '', description: '', headMeta: '', headAppLinks: '', canonical: '', returnUrl: '', content: tokenizeUser(gameDetailContent(pages.gamedetail.content), user) },
    friends: { ...pages.friends.slots, headMeta: '', headAppLinks: '', canonical: '', returnUrl: '', content: tokenizeUser(friendsContent(pages.friends.content), user) },
    games: await gamesPage(),
  };
  for (const page of Object.values(others)) page.content = withoutAds(page.content);
  for (const [id, page] of Object.entries(others)) {
    page.pageEndpoints = tokenizeUser(page.pageEndpoints, user);
    for (const [k, v] of Object.entries(page)) {
      for (const p of personalDataLeft(String(v), user)) problems.push(`${id} ${k}: ${p}`);
    }
  }

  const apps = {};
  for (const id of APP_PAGE_IDS) apps[id] = sanitize(await readFile(path.join(vendor, 'captures', `${id}.html`), 'utf8'));
  const viewer = captureUser(apps.avatar);
  for (const [id, page] of Object.entries(appPages(apps, templates, angular, strings, pageBundles))) {
    page.content = tokenizeUser(page.content, viewer);
    others[id] = page;
    for (const p of personalDataLeft(JSON.stringify(page), viewer)) problems.push(`${id}: ${p}`);
  }

  const standalone = {};
  for (const id of STANDALONE) {
    const html = sanitize(await readFile(path.join(vendor, 'captures', `${id}.html`), 'utf8'));
    for (const p of personalDataLeft(html, captureUser(html))) problems.push(`${id}: ${p}`);
    standalone[id] = html;
  }

  if (problems.length) {
    console.error(`personal data left in templates:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }

  await writeFile(path.join(out, 'shell.html'), templated);
  await writeFile(path.join(out, 'chat.css'), await chatStyles());
  await writeFile(path.join(out, 'silence.wav'), silence());
  await writeFile(path.join(out, 'base-css.html'), baseCss);
  await writeFile(path.join(out, 'item-menu.html'), await itemMenu());
  delete homeSlots.returnUrl;
  await writeFile(path.join(out, 'pages', 'home.json'), JSON.stringify({ ...homeSlots, content: homeOut }, null, 2));
  for (const [id, page] of Object.entries(others)) await writeFile(path.join(out, 'pages', `${id}.json`), JSON.stringify(page, null, 2));
  for (const [id, html] of Object.entries(standalone)) await writeFile(path.join(out, `${id}.html`), html);
  console.log(`templates written to ${path.relative(root, out)}: shell.html, ${['home', ...Object.keys(others)].map((p) => `pages/${p}.json`).join(', ')}, ${STANDALONE.map((s) => `${s}.html`).join(', ')}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
