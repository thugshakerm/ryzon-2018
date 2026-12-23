import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cdnFile } from './fetch.mjs';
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
  for (const b of bundles.filter((x) => x.kind === 'js')) {
    const js = await readFile(cdnFile(b.url), 'utf8');
    if (js.includes('angular.module("pageTemplateApp"')) templates.add(b.name);
  }
  return { bundles, templates };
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

async function main() {
  await mkdir(path.join(out, 'pages'), { recursive: true });
  const { bundles, templates } = await pageTemplateBundles();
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
  const shellOut = tokenizeUser(shell.replace(SHELL_LEANBASE.from, SHELL_LEANBASE.to), user);
  const problems = personalDataLeft(shellOut, user).map((p) => `shell: ${p}`);

  const home = pages.home;
  const homeSlots = { ...home.slots };
  const homeOut = tokenizeUser(homeContent(home.content, homeSlots), user);
  homeSlots.friendItem = tokenizeUser(homeSlots.friendItem, user);
  for (const [k, v] of Object.entries(homeSlots)) {
    for (const p of personalDataLeft(String(v), user)) problems.push(`home ${k}: ${p}`);
  }
  for (const p of personalDataLeft(homeOut, user)) problems.push(`home content: ${p}`);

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

  await writeFile(path.join(out, 'shell.html'), shellOut);
  delete homeSlots.returnUrl;
  await writeFile(path.join(out, 'pages', 'home.json'), JSON.stringify({ ...homeSlots, content: homeOut }, null, 2));
  for (const [id, html] of Object.entries(standalone)) await writeFile(path.join(out, `${id}.html`), html);
  console.log(`templates written to ${path.relative(root, out)}: shell.html, pages/home.json, ${STANDALONE.map((s) => `${s}.html`).join(', ')}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
