import { MEMBERSHIPS } from './economy.js';
import { createJoinKeys } from './joinkeys.js';
import { answers, clientTicket, createGameServers, loadPlace, placeForEra } from './game.js';
import { createGameServices, placeInfo } from './gameservices.js';
import { createGames } from './games.js';
import { createPages } from './pages.js';
import { createGroups } from './groups.js';
import { GAME_PICTURES, createAppApi } from './appapi.js';
import { createChat, createChatRoutes } from './chat.js';
import { countModel, createMessages } from './messages.js';
import { createNotifications } from './notifications.js';
import { createGate } from './gate.js';
import { landingPage } from './landing.js';
import { createMailer } from './mailer.js';
import { createRcc } from './rcc.js';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { csrfToken, hashPassword, hashToken, newToken, passwordValid, sameToken, usernameValid, verifyPassword } from './auth.js';
import { createRealtime } from './realtime.js';
import { createSockRelay, parseAllow } from './sockrelay.js';
import { loadRelayTls } from './relaytls.js';
import { createProducts } from './products.js';
import { MANNEQUIN_LOOK, MANNEQUIN_USER, createMannequin } from './mannequin.js';
import { createThumbnailRoutes, createThumbnails } from './thumbnails.js';
import { createVoice } from './voice.js';
import { createWebclient, missingClientFiles } from './webclient.js';
import { createAssetCache } from './assets.js';
import { OUTFIT_USER_BASE, createAvatarRoutes, createAvatars, createCatalogInfo } from './avatar.js';
import { createGameReportRoute, createReports } from './reports.js';
import { createPlaceholders } from './placeholders.js';
import { createAssetReview } from './assetreview.js';
import { createCreations } from './creations.js';
import { brandFiles, rename } from './brand.js';
import { contentPolicy, stayHome } from './links.js';
import { createNews } from './news.js';
import { createAppSite, pageFrom } from './appsite.js';
import { createNotApproved } from './notapproved.js';
import { cdnOriginHost, createSite } from './rewrite.js';
import { createStaff } from './staff.js';
import { escapeHtml, loadTemplates, render } from './templates.js';

const JQUERY_FALLBACKS = {
  '/js/jquery/jquery-1.11.1.js': 'ajax/jQuery/jquery-1.11.1.min.js',
  '/js/jquery/jquery-migrate-1.2.1.js': 'ajax/jquery.migrate/jquery-migrate-1.2.1.min.js',
};
const SESSION_COOKIE = '.ROBLOSECURITY';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const reference = (name) => JSON.parse(fs.readFileSync(path.join(HERE, '..', 'reference', `${name}.json`), 'utf8'));
const WARDROBE = reference('wardrobe');
const LIMITEDS = reference('limiteds');
const PRICES = reference('prices');
const TOOLTIP = (body) => `<div class="tooltip {{placement}}" ng-class="{ in: isOpen(), fade: animation() }"><div class="tooltip-arrow"></div><div class="tooltip-inner" ${body}></div></div>`;
const VIEW_TEMPLATES = {
  '/viewapp/common/template/tooltip/tooltip-popup.html': TOOLTIP('ng-bind="content"'),
  '/viewapp/common/template/tooltip/tooltip-html-unsafe-popup.html': TOOLTIP('ng-bind-html="content"'),
  '/viewapp/common/template/modal/backdrop.html': `<div class="modal-backdrop fade" ng-class="{in: animate}" ng-style="{'z-index': 1040 + (index && 1 || 0) + index * 10}"></div>`,
  '/viewapp/common/template/modal/window.html': `<div tabindex="-1" role="dialog" class="modal fade" ng-class="{in: animate}" ng-style="{'z-index': 1050 + index * 10, display: 'block'}" ng-click="close($event)"><div class="modal-dialog" ng-class="{'modal-sm': size == 'sm', 'modal-lg': size == 'lg'}" modal-transclude></div></div>`,
};
const PHONE = /\b(Mobile|iPhone)\b/i;
const GROUP_HOSTS = new Set(['groups', 'economy', 'thumbnails', 'accountsettings', 'captcha', 'games']);
const PAGE_FILES = Object.fromEntries(['admin.css', 'admin.js', 'backdrop.css', 'compose.js', 'extra.css', 'forms.js', 'framed.css', 'framed.js', 'forum.css', 'groupadmin.js', 'groups.js', 'item.js', 'stick.js', 'landing.css', 'landing.js', 'live.js', 'order.js', 'mirror.css', 'mirror.js', 'nav.css', 'phone.css', 'none.js', 'reset.js', 'play.js', 'trade.css', 'trade.js', 'voicesetting.js'].map((f) => [`/pages/${f}`, path.join(HERE, 'pages', f)]));
for (const [weight, name] of [[300, '300'], [400, 'regular'], [600, '600']]) PAGE_FILES[`/pages/source-sans-${weight}.woff2`] = path.join(HERE, '..', 'vendor', 'cdn', 'static.rbxcdn.com', 'fonts', `source-sans-pro-v9-latin-${name}.woff2`);
PAGE_FILES['/pages/chat.css'] = path.join(HERE, '..', 'vendor', 'templates', 'chat.css');
PAGE_FILES['/pages/silence.wav'] = path.join(HERE, '..', 'vendor', 'templates', 'silence.wav');
for (const name of ['backdrop-marks.svg', 'backdrop-wordmark.svg']) PAGE_FILES[`/pages/${name}`] = path.join(HERE, '..', 'vendor', 'brand', name);
const PAGE_VERSION = hashToken(Object.values(PAGE_FILES).filter((f) => !f.endsWith('.woff2') && fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n')).slice(0, 12);
const GUEST_COOKIE = 'rbxcsrf';
const ROBLOX_ADMIN_GROUP = 1200769;
const ADMIN_ROLE = { name: 'Admin', rank: 100 };
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY = 64 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const SIGNUP_MAX_PER_IP = 20;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const EMAIL_REGEX = '^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+(\\.[a-zA-Z0-9-]+)+$';
const ALLOWED_HEADERS = 'Content-Type, X-CSRF-TOKEN, X-Requested-With, RBX-For-Gameauth, Accept';

const TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function sniffType(buf) {
  if (buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'image/x-icon';
  const head = buf.subarray(0, 256).toString('utf8').trimStart();
  if (head.startsWith('<svg') || head.startsWith('<?xml')) return 'image/svg+xml';
  return 'application/octet-stream';
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function parseBirthday(value, today = new Date()) {
  const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]);
  const day = Number(m[1]);
  const year = Number(m[3]);
  if (month < 0) return null;
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCDate() !== day || date.getUTCMonth() !== month) return null;
  if (date > today || year <= today.getUTCFullYear() - 100) return null;
  return date.toISOString().slice(0, 10);
}

export function isUnder13(birthday, today = new Date()) {
  const [y, m, d] = birthday.split('-').map(Number);
  const thirteenth = Date.UTC(y + 13, m - 1, d);
  return today.getTime() < thirteenth;
}

export function robuxText(amount) {
  const n = Number(amount) || 0;
  if (n < 10000) return n.toLocaleString('en-US');
  if (n < 1000000) return `${Math.floor(n / 1000)}K+`;
  if (n < 1000000000) return `${Math.floor(n / 1000000)}M+`;
  return `${Math.floor(n / 1000000000)}B+`;
}

export function visitorAddress(req, trustProxy) {
  const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
  return forwarded || (req.socket.remoteAddress ?? '');
}

export function createApp({ db, config, now = () => Date.now(), roblox, mail = createMailer(config.mail) }) {
  const site = createSite(config);
  const dress = (text) => rename(site.rewrite(stayHome(text, config.domain, config.portSuffix)));
  const policy = contentPolicy(config);
  const backdrop = `<link rel=stylesheet href=/pages/backdrop.css?v=${PAGE_VERSION}>`;
  const templates = loadTemplates(config.vendorDir, dress, backdrop);
  const logos = brandFiles(config.vendorDir);
  const textCache = new Map();
  const realtime = createRealtime({ now, onOpen: opened, onClose: (userId) => games.disconnected(userId) });
  const joinKeys = createJoinKeys(config.keysDir);
  const webclient = createWebclient({
    dir: config.webclientDir,
    publicKeys: joinKeys.publicKeys,
    relayUrl: `${config.scheme === 'https' ? 'wss' : 'ws'}://${site.host('www')}/sock-relay`,
    appSite: config.appSite,
    voiceUrl: config.voiceChat ? `${config.scheme === 'https' ? 'wss' : 'ws'}://${site.host('www')}/voice-relay` : '',
    canUseVoice: (userId) => pages.settings.canUseVoice(userId, now()),
    origins: { realtime: site.origin('realtime'), notifications: site.origin('notifications'), base: site.host('www'), api: site.origin('api'), domain: config.domain },
    accountOf: (user) => ({ under13: isUnder13(user.birthday, new Date(now())), membership: pages.economy.membershipOf(user.id) }),
    placeOf(id) {
      const g = games.game(id);
      return g && { name: g.name, creator: g.creatorName, icon: `/asset-thumbnail/image?assetId=${id}&width=576&height=324&format=png`, leaveUrl: config.appSite ? '/app' : `/games/${id}/${g.slug}` };
    },
  });
  const GAME_SESSION_MS = 6 * 60 * 60 * 1000;
  const mintGameToken = (userId) => {
    const token = newToken();
    stmt.insertSession.run(hashToken(token), userId, now() + GAME_SESSION_MS);
    return token;
  };
  const assets = createAssetCache({ dir: path.join(config.assetCacheDir, '2018'), log: (text) => console.error(text) });
  const staff = createStaff({ db, now });
  const PLACEHOLDER_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGNYvGjpf2TMQLoAACcGLpEKiqLnAAAAAElFTkSuQmCC', 'base64');
  const review = createAssetReview({ db, now, vendorDir: config.vendorDir, placeholder: PLACEHOLDER_PNG });
  const news = createNews({ file: config.newsFile, now });
  function tellFriends(userId, online) {
    for (const f of gameServices.social.friends(userId)) realtime.publish(f.id, 'PresenceNotifications', { Type: online ? 'UserOnline' : 'UserOffline', UserId: userId });
    chat.party.presence(userId);
  }
  function opened(userId) {
    games.touch(userId);
    setTimeout(() => {
      for (const f of gameServices.social.friends(userId)) {
        if (games.justChanged(f.id)) realtime.publish(userId, 'PresenceNotifications', { Type: games.presence(f.id).online ? 'UserOnline' : 'UserOffline', UserId: f.id });
      }
    }, 1000).unref();
  }
  function onFriendship(type, a, b) {
    for (const id of [a, b]) realtime.publish(id, 'FriendshipNotifications', { Type: type, EventArgs: { UserId1: a, UserId2: b } });
    notifications.friendship(type, a, b);
  }
  const games = createGames({ groups: () => groups, db, now, dir: path.join(config.gameDir, 'places'), hidden: (id) => Boolean(staff.takedown(id)), connected: (userId) => realtime.connections(userId) > 0, onPresence: tellFriends });
  const gameServers = createGameServers({
    creatorOf: (id) => placeInfo(path.join(config.gameDir, 'places'), id),
    players: (id) => games.playersIn(id).length,
    onClosed: games.closeJob,
    rcc: createRcc(config.rccUrl),
    baseUrl: config.domain,
    address: config.gameAddress,
    apiKey: 'RCCService',
    ports: config.gamePorts,
    ready: answers,
    log: (m) => console.log(m),
  });
  const voice = createVoice({
    now,
    jobOf: (userId) => games.presence(userId).jobId,
    blocked: (a, b) => pages.blockedEither(a, b),
    allowed: (userId) => !staff.moderation(userId) && pages.settings.canUseVoice(userId, now()),
  });
  const siteHost = (h) => h === config.domain || h.endsWith(`.${config.domain}`);
  const robloxHost = (h) => h === 'roblox.com' || h.endsWith('.roblox.com');
  const localHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  const relayTls = loadRelayTls({ dir: config.keysDir, domain: config.domain, certFile: config.relayCert, keyFile: config.relayKey });
  const sockRelay = createSockRelay({
    terminateTls: { accepts: (host) => siteHost(String(host).toLowerCase()) || robloxHost(String(host).toLowerCase()), context: relayTls.context },
    links: {
      accepts: (host) => siteHost(String(host).toLowerCase()) || robloxHost(String(host).toLowerCase()),
      attach: (port, token) => relayLinks.set(port, token),
      detach: (port) => relayLinks.delete(port),
    },
    rules: parseAllow(config.relayAllow),
    resolveTarget: (host, port) => {
      const h = host.toLowerCase();
      return robloxHost(h) || siteHost(h) ? { host: localHost, port: config.port } : { host, port };
    },
  });

  const stmt = {
    userByName: db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?'),
    insertUser: db.prepare('INSERT INTO users (username, password_hash, birthday, gender, created_at) VALUES (?, ?, ?, ?, ?)'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionUser: db.prepare(
      `SELECT u.id, u.username, u.birthday, u.robux, u.status FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  };
  stmt.deleteExpiredSessions.run(now());

  const loginFailures = new Map();
  const signupsByIp = new Map();

  function windowCount(map, key, windowMs) {
    const entry = map.get(key);
    if (!entry || now() - entry.first > windowMs) return 0;
    return entry.count;
  }

  function windowAdd(map, key, windowMs) {
    const entry = map.get(key);
    if (!entry || now() - entry.first > windowMs) map.set(key, { first: now(), count: 1 });
    else entry.count += 1;
  }

  function cookie(name, value, maxAgeSeconds) {
    const parts = [`${name}=${value}`, `Domain=${config.domain}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
    if (config.scheme === 'https') parts.push('Secure');
    return parts.join('; ');
  }

  function addCookie(res, value) {
    const existing = res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie', existing ? [].concat(existing, value) : [value]);
  }

  const relayLinks = new Map();
  const loopback = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

  function session(req) {
    let token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token && loopback(req.socket?.remoteAddress)) token = relayLinks.get(req.socket.remotePort) ?? null;
    if (!token) return { token: null, user: null };
    return { token, user: stmt.sessionUser.get(hashToken(token), now()) ?? null };
  }

  function startSession(res, userId) {
    const token = newToken();
    stmt.insertSession.run(hashToken(token), userId, now() + SESSION_MS);
    addCookie(res, cookie(SESSION_COOKIE, token, Math.floor(SESSION_MS / 1000)));
  }

  function csrfBinding(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const signedIn = cookies[SESSION_COOKIE] || session(req).token;
    if (signedIn) return `u:${hashToken(signedIn)}`;
    let guest = cookies[GUEST_COOKIE];
    if (!guest) {
      guest = newToken();
      addCookie(res, cookie(GUEST_COOKIE, guest, 24 * 60 * 60));
    }
    return `g:${guest}`;
  }

  function csrfOk(req, res) {
    const expected = csrfToken(config.secret, csrfBinding(req, res));
    if (sameToken(req.headers['x-csrf-token'] ?? '', expected)) return true;
    res.setHeader('X-CSRF-TOKEN', expected);
    json(res, 403, { errors: [{ code: 0, message: 'Token Validation Failed' }] });
    return false;
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin || !site.isSiteOrigin(origin)) return;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Expose-Headers', 'X-CSRF-TOKEN');
    res.setHeader('Vary', 'Origin');
  }

  function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  }

  function html(res, status, body) {
    if (res.inApp && status === 200) return redirect(res, res.inApp);
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': policy,
    });
    res.end(res.framed ? forDevice(body, res.phone, true).replace(FRAME_BUSTER, '').replace(/<body/i, `<link rel=stylesheet href=/pages/framed.css?v=${PAGE_VERSION}><script defer src=/pages/framed.js?v=${PAGE_VERSION}></script><body`) : res.phone ? forDevice(body, true, false) : body);
  }

  function outOfFrame(res, address) {
    html(res, 200, `<!DOCTYPE html><title>Ryzon</title><script>(top.openHere||function(a){top.location.replace(a)})(${JSON.stringify(address).replace(/</g, '\\u003c')})</script>`);
  }

  function pixel(res) {
    res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(PIXEL);
  }

  function friendsModel(user) {
    return countModel('/users/friends#!/friend-requests', gameServices.social.requests(user.id).length);
  }

  function navigationData(user) {
    return {
      FriendUserDataModel: friendsModel(user),
      MessageUserDataModel: countModel('/my/messages/#!/inbox', messages.unread(user.id)),
      CurrencyBalancesDisplay: {
        HasError: false,
        ErrorMessage: '',
        RobuxText: robuxText(user.robux),
        RobuxMessage: `${Number(user.robux).toLocaleString('en-US')} ROBUX`,
      },
      TradeUserDataModel: countModel('/My/Money.aspx#/#TradeItems_tab', pages.economy.inbound(user.id)),
    };
  }

  function notificationStreamData(user, inApp, onPhone) {
    if (inApp) notifications.clear(user.id);
    return {
      CurrentUserId: user.id,
      InApp: inApp,
      IsUserOnPhone: onPhone,
      InAndroidApp: inApp,
      IniOSApp: false,
      InUWPApp: false,
      BannerDismissTimeSpan: 5000,
      SignalRDisconnectionResponseInMilliseconds: 3000,
      IsChatDisabledByPrivacySetting: !chat.enabled(user.id),
      IsI18nEnabled: true,
      NotificationDomain: site.origin('notifications'),
    };
  }

  function redirect(res, location) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
    res.end();
  }

  function errorPage(res, status, title, message) {
    const { req } = res;
    if (req.method !== 'GET' || !/\btext\/html\b/.test(req.headers.accept ?? '') || site.subdomainOf(req.headers.host) !== 'www') return false;
    const { user } = session(req);
    if (!user) return false;
    user.robux = pages.economy.balance(user.id);
    pages.failure(req, res, user, status, title, message);
    return true;
  }

  function notFound(res) {
    if (errorPage(res, 404, 'Something went wrong', 'Page Not found')) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }

  async function body(req, limit = MAX_BODY, raw = false) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 });
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (raw) return text;
    const type = String(req.headers['content-type'] ?? '');
    if (type.includes('application/json')) {
      try {
        const parsed = JSON.parse(text || '{}');
        return parsed !== null && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }
    return Object.fromEntries(new URLSearchParams(text));
  }

  async function rewrittenText(file) {
    if (!textCache.has(file)) textCache.set(file, dress(await readFile(file, 'utf8')));
    return textCache.get(file);
  }

  async function sendFile(res, file, { text = false, type, maxAge }) {
    let data;
    try {
      data = text ? await rewrittenText(file) : await readFile(file);
    } catch {
      return notFound(res);
    }
    const contentType = type ?? TYPES[path.extname(file).toLowerCase()] ?? sniffType(data);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': `public, max-age=${maxAge}${maxAge >= 31536000 ? ', immutable' : ''}`,
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  }

  function cdnType(file) {
    const name = file.replace(/\.gzip$/, '');
    if (/\/css\/[^/]+\.css\/fetch$/.test(file)) return 'text/css; charset=utf-8';
    return TYPES[path.extname(name).toLowerCase()];
  }

  async function cdnHost(req, res, sub, p) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
    const origin = cdnOriginHost(sub);
    const segments = p.split('/').slice(1);
    if (!origin || !segments.length || segments.some((x) => !/^[A-Za-z0-9_.-]+$/.test(x) || x === '.' || x === '..')) return notFound(res);
    if (segments.at(-1) === 'games_11272017.svg') segments[segments.length - 1] = 'games_08302018.svg';
    const logo = logos.get([origin, ...segments].join('/'));
    if (logo) return sendFile(res, logo, { type: cdnType(logo), maxAge: 86400 });
    const part = thumbnails.modelPart(sub, segments);
    if (part) return sendFile(res, part, { type: 'application/octet-stream', maxAge: 31536000 });
    const file = path.join(config.vendorDir, 'cdn', origin, ...segments);
    const type = cdnType(file);
    const text = Boolean(type && (type.startsWith('text/css') || type.startsWith('application/javascript')));
    return sendFile(res, file, { text, type, maxAge: 31536000 });
  }

  function shellValues(req, user, page) {
    const under13 = isUnder13(user.birthday, new Date(now()));
    return {
      title: page.title,
      description: page.description,
      headMeta: page.headMeta,
      headAppLinks: page.headAppLinks,
      pageName: page.pageName,
      canonical: page.canonical,
      baseCss: page.pageCss.includes('/MainCSS___') ? '<style>.container-main{padding-top:52px}</style>' : templates.baseCss,
      pageCss: `<link rel=stylesheet href=${site.cdnOrigin('static')}/css/page___f69ba0989de6faf343f34dfd733e32f8_m.css/fetch>${page.pageCss}<link rel=stylesheet href=/pages/chat.css?v=${PAGE_VERSION}>${backdrop}<link rel=stylesheet href=/pages/nav.css?v=${PAGE_VERSION}><link rel=stylesheet href=/pages/phone.css?v=${PAGE_VERSION}>`,
      pageEndpoints: page.pageEndpoints,
      pageTemplates: page.pageTemplates,
      pageScripts: `${page.pageScripts}<script src=/pages/play.js?v=${PAGE_VERSION}></script><script src=/pages/live.js?v=${PAGE_VERSION}></script>`,
      searchOptions: page.searchOptions,
      returnUrl: `${site.origin('www')}${req.url}`,
      userId: user.id,
      username: user.username,
      isUnder13: under13 ? 'true' : 'false',
      ageBracket: under13 ? '<13' : '13+',
      robux: Number(user.robux).toLocaleString('en-US'),
      staffLink: staff.rank(user.id) ? '<li><a href=/admin id=nav-admin> <span class=icon-nav-charactercustomizer></span><span>Admin</span> </a>' : '',
    };
  }

  function newsItems() {
    const items = news.posts().slice(0, 5).map((n) => `<li class=news><span class="text-overflow news-link"><a href="${escapeHtml(n.url)}" ref=news-article class="text-name text-lead">${escapeHtml(n.title)}</a></span>`);
    return items.join('') || '<li class=news><span class="text-overflow news-link">There is no news yet.</span>';
  }

  function homePage(req, user) {
    const page = templates.pages.home;
    const content = render(page.content, {
      userId: user.id,
      username: user.username,
      headshot: `${site.origin('www')}/headshot-thumbnail/image?userId=${user.id}&width=150&height=150&format=png&v=${thumbnails.look(user.id)}`,
      newsItems: newsItems(),
      newsUrl: '/info/blog',
      status: user.status,
      ...pages.homeValues(user),
    });
    return render(templates.shell, { ...shellValues(req, user, page), content });
  }

  async function signup(req, res) {
    const ip = visitorAddress(req, config.trustProxy);
    if (windowCount(signupsByIp, ip, SIGNUP_WINDOW_MS) >= SIGNUP_MAX_PER_IP) {
      return json(res, 403, { reasons: ['TooManyAttempts'] });
    }
    const form = await body(req);
    const username = String(form.username ?? '');
    const password = String(form.password ?? '');
    const birthday = parseBirthday(form.birthday, new Date(now()));
    const gender = Number(form.gender ?? 1);
    const reasons = [];
    if (!usernameValid(username)) reasons.push('UsernameInvalid');
    else if (stmt.userByName.get(username)) reasons.push('UsernameTaken');
    if (!passwordValid(password, username)) reasons.push('PasswordInvalid');
    if (!birthday) reasons.push('BirthdayInvalid');
    if (![1, 2, 3].includes(gender)) reasons.push('GenderInvalid');
    if (reasons.length) return json(res, 403, { reasons });

    const hash = await hashPassword(password);
    let userId;
    try {
      userId = Number(stmt.insertUser.run(username, hash, birthday, gender, new Date(now()).toISOString()).lastInsertRowid);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) return json(res, 403, { reasons: ['UsernameTaken'] });
      throw err;
    }
    windowAdd(signupsByIp, ip, SIGNUP_WINDOW_MS);
    startSession(res, userId);
    return json(res, 200, { userId, starterPlaceId: 0 });
  }

  async function login(req, res) {
    const input = await body(req);
    const username = String(input.cvalue ?? input.username ?? '');
    const password = String(input.password ?? '');
    const key = username.toLowerCase();
    if (windowCount(loginFailures, key, LOGIN_WINDOW_MS) >= LOGIN_MAX_FAILURES) {
      return json(res, 403, { errors: [{ code: 7, message: 'Too many attempts. Please wait a bit.' }] });
    }
    const credentialType = String(input.ctype ?? 'Username');
    const row = credentialType === 'Username' && username ? stmt.userByName.get(username) : null;
    const ok = await verifyPassword(password, row ? row.password_hash : DUMMY_HASH);
    if (!row || !ok) {
      windowAdd(loginFailures, key, LOGIN_WINDOW_MS);
      return json(res, 403, { errors: [{ code: 1, message: 'Incorrect username or password. Please try again.' }] });
    }
    loginFailures.delete(key);
    startSession(res, row.id);
    return json(res, 200, { user: { id: row.id, name: row.username }, isBanned: false });
  }

  function logout(req, res, current) {
    if (current?.user) games.signedOut(current.user.id);
    if (current.token) stmt.deleteSession.run(hashToken(current.token));
    addCookie(res, cookie(SESSION_COOKIE, '', 0));
    return json(res, 200, {});
  }

  function usernameCheck(url, res) {
    const name = url.searchParams.get('username') ?? '';
    if (!usernameValid(name)) return json(res, 200, { data: 2 });
    return json(res, 200, { data: stmt.userByName.get(name) ? 1 : 0 });
  }

  async function wwwHost(req, res, url, p) {
    const current = session(req);
    const user = current.user;
    if (/^\/login\/./i.test(p) && (await pages.recover(req, res, url))) return;
    if (p.startsWith('/webclient/')) {
      if (await webclient(req, res, url, user, mintGameToken)) return;
      return notFound(res);
    }
    if (req.method === 'GET' && p.toLowerCase() === '/games/start') {
      if (!user) return redirect(res, `/?returnUrl=${encodeURIComponent(url.pathname + url.search)}`);
      const friend = Number(url.searchParams.get('userId') ?? 0);
      const placeId = url.searchParams.has('userId') ? pages.followPlace(user, friend) : Number(url.searchParams.get('placeId'));
      if (!Number.isSafeInteger(placeId) || placeId <= 0) return notFound(res);
      return redirect(res, `/play?placeId=${placeId}`);
    }
    if (req.method === 'GET' && /^\/(play|app)\/?$/i.test(p)) {
      if (!user) return redirect(res, `/?returnUrl=${encodeURIComponent(url.pathname + url.search)}`);
      if (/^\/app/i.test(p) && !config.appSite) return redirect(res, pageFrom(url));
      if (/^\/app/i.test(p)) appSite.back(res);
      if (await webclient(req, res, new URL('/webclient/web/play.html', url), user, mintGameToken)) return;
      return notFound(res);
    }
    if (user) {
      res.inApp = appSite.opens(req, res, url, user);
      games.touch(user.id);
      pages.economy.visit(user.id);
      user.robux = pages.economy.balance(user.id);
    }
    if (chatRoutes.site(req, res, url, p.toLowerCase(), user)) return;
    if (req.method === 'GET' && p.toLowerCase() === '/account/signupredir') return redirect(res, user ? '/home' : '/#signup');
    if (await pages.handle(req, res, url, user)) return;
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (p.startsWith('/images/')) return cdnHost(req, res, 'static', p);
      const lib = JQUERY_FALLBACKS[p];
      if (lib) return sendFile(res, path.join(config.vendorDir, 'cdn', 'ajax.aspnetcdn.com', ...lib.split('/')), { type: TYPES['.js'], maxAge: 31536000 });
      if (p === '/') {
        if (user) return redirect(res, '/home');
        csrfBinding(req, res);
        return html(res, 200, landingPage({ api: site.origin('api'), version: PAGE_VERSION, year: new Date(now()).getUTCFullYear() }));
      }
      if (p.toLowerCase() === '/home') {
        if (!user) return redirect(res, `/?returnUrl=${encodeURIComponent(url.pathname + url.search)}`);
        return html(res, 200, homePage(req, user));
      }
      if (['/newlogin', '/login'].includes(p.toLowerCase())) {
        return redirect(res, user ? '/home' : '/');
      }
      const lower = p.toLowerCase();
      if (VIEW_TEMPLATES[lower]) return html(res, 200, VIEW_TEMPLATES[lower]);
      if (PAGE_FILES[lower]) return sendFile(res, PAGE_FILES[lower], { text: lower === '/pages/chat.css', type: TYPES[path.extname(lower)], maxAge: url.searchParams.get('v') === PAGE_VERSION ? 31536000 : 0 });
      if (lower === '/usercheck/checkifinvalidusernameforsignup') return usernameCheck(url, res);
      if (lower === '/usercheck/show-tos') return json(res, 200, {});
      if (lower === '/regex/email') return json(res, 200, { Regex: EMAIL_REGEX });
      if (lower === '/timg/rbx') return pixel(res);
      if (lower.startsWith('/user-sponsorship/')) return html(res, 200, '<!DOCTYPE html><html><head></head><body></body></html>');
      if (!user) return notFound(res);
      if (lower === '/navigation/userdata') return json(res, 200, navigationData(user));
      if (lower === '/navigation/friendrequestdata') return json(res, 200, friendsModel(user));
      if (lower === '/notification-stream/notification-stream-data') return json(res, 200, notificationStreamData(user, /^https?:\/\/[^/]+\/notification-stream\/?$/i.test(req.headers.referer ?? ''), res.phone));
      return notFound(res);
    }
    if (req.method === 'POST' && p.toLowerCase() === '/authentication/logout') {
      if (!csrfOk(req, res)) return;
      return logout(req, res, current);
    }
    return notFound(res);
  }

  async function apiHost(req, res, p) {
    if (req.method === 'GET' && p === '/v1/countries/phone-prefix-list') return json(res, 200, []);
    if (req.method === 'POST' && p === '/signup/v1') {
      if (!csrfOk(req, res)) return;
      return signup(req, res);
    }
    if (req.method === 'POST' && p === '/v2/login') {
      if (!csrfOk(req, res)) return;
      return login(req, res);
    }
    if (p === '/account/two-step-enabled' && session(req).user) {
      if (req.method === 'GET') return json(res, 200, { IsTwoStepEnabled: false });
      if (!csrfOk(req, res)) return;
      return json(res, 400, { errors: [{ code: 0, message: 'Verify your email before turning this on.' }] });
    }
    return notFound(res);
  }

  async function authHost(req, res, p) {
    if (req.method === 'GET' && session(req).user) {
      if (p === '/v1/account/pin') return json(res, 200, { isEnabled: false, unlockedUntil: null });
      if (p === '/v1/xbox/connection') return json(res, 200, { hasConnectedXboxAccount: false });
      if (p === '/v1/social/connected-providers') return json(res, 200, { providers: [] });
    }
    if (req.method === 'POST' && p === '/v1/login') {
      if (!csrfOk(req, res)) return;
      return login(req, res);
    }
    return notFound(res);
  }

  async function notificationsHost(req, res, p, url, user) {
    if (!user) return json(res, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    if (req.method === 'GET' && p === '/v2/stream-notifications/unread-count') return json(res, 200, { unreadNotifications: notifications.unread(user.id), statusMessage: null });
    if (req.method === 'GET' && p === '/v2/stream-notifications/get-recent') return json(res, 200, notifications.recent(user.id, url.searchParams.get('startIndex'), url.searchParams.get('maxRows')));
    if (req.method === 'GET' && p === '/v2/notifications/get-settings') return json(res, 200, notifications.settings(user.id));
    if (req.method === 'POST' && p.startsWith('/v2/')) {
      if (!csrfOk(req, res)) return;
      if (p === '/v2/stream-notifications/clear-unread') notifications.clear(user.id);
      if (p === '/v2/notifications/update-notification-settings') {
        notifications.change(user.id, settingsSent(await body(req, MAX_BODY, true)));
      }
      if (p === '/v2/stream-notifications/mark-interacted') {
        const asked = await body(req);
        notifications.interacted(user.id, Number(asked.eventId));
      }
      return json(res, 200, {});
    }
    return notFound(res);
  }

  function settingsSent(text) {
    const sent = readJson(text);
    if (sent) return Array.isArray(sent) ? sent : sent.updatedSettings;
    const rows = new Map();
    for (const [name, value] of new URLSearchParams(text)) {
      const [, row, field] = /^updatedSettings\[(\d+)\]\[(\w+)\]$/.exec(name) ?? [];
      if (field) rows.set(row, { ...rows.get(row), [field]: field === 'isEnabled' ? value === 'true' : value });
    }
    return [...rows.values()];
  }

  function readJson(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function friendsHost(req, res, p, user) {
    const asked = req.method === 'GET' && /^\/v1\/(?:users\/(\d+)|my)\/friends(\/count)?\/?$/i.exec(p);
    const id = asked && (asked[1] ? Number(asked[1]) : user?.id);
    if (!id) return notFound(res);
    const friends = gameServices.social.friends(id);
    if (asked[2]) return json(res, 200, { count: friends.length });
    return json(res, 200, { data: friends.map((f) => ({ isOnline: games.presence(f.id).online, isDeleted: staff.terminated(f.id), id: f.id, name: f.username })) });
  }

  async function presenceHost(req, res, p) {
    if (req.method === 'POST' && p === '/v1/presence/users') {
      if (!csrfOk(req, res)) return;
      const asked = await body(req, MAX_BODY, true);
      const ids = String(req.headers['content-type'] ?? '').includes('application/json') ? readJson(asked)?.userIds : new URLSearchParams(asked).getAll('userIds[]');
      const list = (Array.isArray(ids) ? ids : []).slice(0, 200).map(Number).filter(Number.isSafeInteger);
      return json(res, 200, { userPresences: list.map((id) => {
        const at = games.presence(id);
        return { userPresenceType: at.type, lastLocation: at.location, placeId: at.placeId, rootPlaceId: at.placeId, gameId: at.jobId, universeId: at.placeId, userId: id };
      }) });
    }
    return notFound(res);
  }

  function abtestingHost(req, res, p) {
    if (req.method === 'POST' && p === '/v1/enrollments') {
      if (!csrfOk(req, res)) return;
      return json(res, 200, { data: [] });
    }
    return notFound(res);
  }

  function realtimeHost(req, res, url, p) {
    const user = session(req).user;
    if (!user) return json(res, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    const token = url.searchParams.get('connectionToken');
    if (req.method === 'GET' && p === '/notifications/negotiate') return json(res, 200, realtime.negotiate(user));
    if (req.method === 'GET' && p === '/notifications/start') {
      const started = realtime.start(token, user);
      return started ? json(res, 200, started) : json(res, 403, {});
    }
    if (req.method === 'GET' && p === '/notifications/ping') return json(res, 200, { Response: 'pong' });
    if (req.method === 'POST' && p === '/notifications/abort') {
      realtime.abort(token, user);
      return json(res, 200, {});
    }
    return notFound(res);
  }

  function clientSettings(group) {
    const defaults = CLIENT_SETTINGS_DEFAULTS[group.toLowerCase()] ?? {};
    const file = path.join(config.gameDir, 'clientsettings', `${group}.json`);
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? { ...defaults, ...value } : { ...defaults };
    } catch {
      return { ...defaults };
    }
  }

  function versionCompatibility(res, p) {
    const lists = {
      getallowedsecuritykeys: config.securityKeys,
      getallowedmd5hashes: config.md5Hashes,
      getallowedsecurityversions: config.securityVersions,
    };
    const list = lists[p.split('/').filter(Boolean)[0]?.toLowerCase() ?? ''];
    return list ? json(res, 200, { data: list }) : notFound(res);
  }

  function upgrade(req, socket) {
    socket.on('error', () => socket.destroy());
    const url = new URL(`http://localhost${req.url.startsWith('/') ? '' : '/'}${req.url}`);
    const origin = req.headers.origin;
    if (
      site.subdomainOf(req.headers.host) === 'www' &&
      url.pathname === '/sock-relay' &&
      String(req.headers.upgrade ?? '').toLowerCase() === 'websocket'
    ) {
      if (!origin || !site.isSiteOrigin(origin)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      const current = session(req);
      return sockRelay.upgrade(req, socket, current.user, url, current.token);
    }
    if (config.voiceChat && site.subdomainOf(req.headers.host) === 'www' && url.pathname === '/voice-relay' && String(req.headers.upgrade ?? '').toLowerCase() === 'websocket') {
      if (!origin || !site.isSiteOrigin(origin)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      voice.upgrade(req, socket, session(req).user);
      return;
    }
    const valid =
      site.subdomainOf(req.headers.host) === 'realtime' &&
      url.pathname.replace(/^\/+/, '/') === '/notifications/connect' &&
      String(req.headers.upgrade ?? '').toLowerCase() === 'websocket' &&
      origin && site.isSiteOrigin(origin);
    if (!valid) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    realtime.upgrade(req, socket, session(req).user, url);
  }


  async function gameRoute(req, res, url, sub) {
    const lp = url.pathname.toLowerCase();
    if (lp === '/images/webclient/placeholder.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PLACEHOLDER_PNG.length, 'Cache-Control': 'private, max-age=86400' });
      res.end(PLACEHOLDER_PNG);
      return true;
    }
    if (lp === '/asset/' || lp === '/asset' || lp === '/v1/asset/' || lp === '/v1/asset') {
      const query = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
      const id = Number(query.get('id') ?? query.get('assetversionid'));
      if (id > GAME_PICTURES && games.game(id - GAME_PICTURES)) {
        redirect(res, `${site.origin('www')}/asset-thumbnail/image?assetId=${id - GAME_PICTURES}&width=768&height=432&format=png`);
        return true;
      }
      const place = placeForEra(path.join(config.gameDir, 'places'), id);
      if (place) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': place.length, 'Cache-Control': 'no-cache' });
        res.end(place);
        return true;
      }
      const upload = creations.asset(id);
      const found = upload ?? mannequin(id) ?? products.icon(id);
      return (found || upload === null || products.find(id) ? Promise.resolve(found) : assets.get(id)).then((data) => {
        if (!data) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('');
          return true;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'private, max-age=86400' });
        res.end(data);
        return true;
      });
    }
    if (lp === '/game/luawebservice/handlesocialrequest.ashx') {
      const method = String(url.searchParams.get('method') ?? '').toLowerCase();
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      const asked = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), Number(v)]));
      const player = asked.get('playerid') || 0;
      const groupId = asked.get('groupid') || 0;
      const role = groupId === ROBLOX_ADMIN_GROUP && staff.rank(player) ? ADMIN_ROLE : groups.roleOf(groupId, player);
      const answer = (type, value) => res.end(`<Value Type="${type}">${value}</Value>`);
      if (method === 'isingroup') answer('boolean', Boolean(role));
      else if (method === 'isfriendswith' || method === 'isbestfriendswith') answer('boolean', gameServices.social.isFriend(player, asked.get('userid') || 0));
      else if (method === 'getgrouprank') answer('integer', role?.rank ?? 0);
      else if (method === 'getgrouprole') res.end(role?.name ?? 'Guest');
      else res.end('');
      return true;
    }
    const groupInfo = sub === 'api' && req.method === 'GET' ? /^\/(groups|users)\/(\d+)(?:\/(groups|allies|enemies))?\/?$/.exec(lp) : null;
    if (groupInfo) {
      const [, kind, rawId, part] = groupInfo;
      const id = Number(rawId);
      const emblemUrl = (g) => `${site.origin('www')}/group-thumbnail/image?groupId=${g.id}&v=${g.emblem}`;
      if (kind === 'users' && part === 'groups') return json(res, 200, groups.of(id).map((g) => ({ Name: g.name, Id: g.id, EmblemId: g.id, EmblemUrl: emblemUrl(g), Rank: g.rank, Role: g.role, IsInClan: false, IsPrimary: Boolean(g.isPrimary) }))), true;
      const g = kind === 'groups' && part !== 'groups' ? groups.get(id) : null;
      if (g && part) return json(res, 200, { Groups: [], FinalPage: true }), true;
      if (g) {
        const owner = g.owner_id === null ? null : db.prepare('SELECT id, username FROM users WHERE id = ?').get(g.owner_id);
        return json(res, 200, { Name: g.name, Id: g.id, Owner: owner ? { Name: owner.username, Id: owner.id } : null, EmblemUrl: emblemUrl(g), Description: g.description, Roles: groups.roles(g.id).map((r) => ({ Name: r.name, Rank: r.rank })) }), true;
      }
    }
    if (lp === '/game/clientpresence.ashx' && gameServices.fromServer(req)) {
      const query = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
      if (query.get('action') === 'disconnect') games.leave(Number(query.get('userid')), Number(query.get('placeid')));
    }
    if (lp === '/game/joinrate.ashx' || lp === '/game/clientpresence.ashx') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      return true;
    }
    if (sub === 'api' && (lp === '/v1.1/game-start-info/' || lp === '/v1.1/game-start-info')) {
      const asked = placeInfo(path.join(config.gameDir, 'places'), Number(url.searchParams.get('placeId') ?? url.searchParams.get('universeId')));
      json(res, 200, {
        gameAvatarType: asked?.avatarType ?? 'PlayerChoice',
        allowCustomAnimations: 'True',
        universeAvatarCollisionType: 'OuterBox',
        universeAvatarBodyType: 'Standard',
        jointPositioningType: 'ArtistIntent',
        message: '',
        universeAvatarMinScales: { height: 0.9, width: 0.7, head: 0.95, depth: 0.85, proportion: 0, bodyType: 0 },
        universeAvatarMaxScales: { height: 1.05, width: 1, head: 1, depth: 1, proportion: 1, bodyType: 1 },
        universeAvatarAssetOverrides: [],
        moderationStatus: null,
      });
      return true;
    }
    if (sub === 'api' && /^\/game\/players\/\d+\/?$/.test(lp)) {
      json(res, 200, { ChatFilter: 'whitelist' });
      return true;
    }
    if (sub === 'api' && lp.startsWith('/presence/')) {
      if (gameServices.fromServer(req)) {
        const userId = Number(url.searchParams.get('visitorId'));
        const job = gameServers.find(url.searchParams.get('gameId') ?? '');
        if (lp === '/presence/register-game-presence' && job) games.enter(userId, job.placeId, job.id);
        if (lp === '/presence/register-absence') games.leave(userId);
      } else if (req.headers['sec-fetch-site'] !== 'cross-site') {
        const { user } = session(req);
        const studio = [...url.searchParams].some(([k, v]) => k.toLowerCase() === 'locationtype' && v.toLowerCase() === 'studio');
        if (user && lp === '/presence/register-game-presence' && studio) games.studio(user.id, true);
        if (user && lp === '/presence/register-absence') games.studio(user.id, false);
      }
      json(res, 200, {});
      return true;
    }
    if ((sub === 'api' && lp === '/v1.1/avatar-fetch/') || (sub === 'avatar' && /^\/v1\/avatar-fetch(-deprecated)?\/?$/.test(lp))) {
      const query = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
      if (Number(query.get('userid')) === MANNEQUIN_USER) {
        json(res, 200, avatars.forGame(MANNEQUIN_USER, 'PlayerChoice', MANNEQUIN_LOOK));
        return true;
      }
      const outfitId = Number(query.get('userid')) - OUTFIT_USER_BASE;
      const outfit = outfitId > 0 ? avatars.outfitForGame(outfitId) : null;
      if (outfit) {
        json(res, 200, outfit);
        return true;
      }
      const place = placeInfo(path.join(config.gameDir, 'places'), Number(query.get('placeid')));
      json(res, 200, avatars.forGame(Number(query.get('userid')) || 0, place?.avatarType));
      return true;
    }
    if (lp === '/game/placelauncher.ashx') {
      const user = session(req).user;
      const placeId = Number(url.searchParams.get('placeId') ?? url.searchParams.get('placeid'));
      if (!user) {
        json(res, 200, { jobId: null, status: 4, joinScriptUrl: null, authenticationUrl: null, authenticationTicket: null, message: 'You are not signed in.' });
        return true;
      }
      if (staff.takedown(placeId) || !loadPlace(path.join(config.gameDir, 'places'), placeId)) {
        json(res, 200, { jobId: null, status: 4, joinScriptUrl: null, authenticationUrl: null, authenticationTicket: null, message: 'This place is not available.' });
        return true;
      }
      await gameServers.verify();
      const { status, job } = gameServers.request(placeId);
      const joinScriptUrl = job && status === 2 ? `${site.origin('assetgame')}/Game/Join.ashx?placeId=${placeId}&jobId=${job.id}` : null;
      json(res, 200, {
        jobId: job?.id ?? null,
        status,
        joinScriptUrl,
        authenticationUrl: `${site.origin('www')}/Login/Negotiate.ashx`,
        authenticationTicket: joinScriptUrl ? 'session' : null,
        message: status === 4 ? 'This game could not be started.' : null,
      });
      return true;
    }
    if (lp === '/login/negotiate.ashx') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      return true;
    }
    if (lp === '/game/join.ashx') {
      const user = session(req).user;
      const job = gameServers.find(url.searchParams.get('jobId') ?? '');
      if (!user || !job || job.state !== 'running') {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('');
        return true;
      }
      const made = placeInfo(path.join(config.gameDir, 'places'), job.placeId);
      const characterAppearance = `${site.origin('api')}/v1.1/avatar-fetch/?placeId=${job.placeId}&userId=${user.id}`;
      const body = JSON.stringify({
        ClientPort: 0,
        MachineAddress: config.gameAddress,
        ServerPort: job.port,
        PingUrl: '',
        PingInterval: 120,
        UserName: user.username,
        SeleniumTestMode: false,
        UserId: user.id,
        SuperSafeChat: false,
        CharacterAppearance: characterAppearance,
        ClientTicket: clientTicket(joinKeys, { userId: user.id, userName: user.username, characterAppearanceId: user.id, jobId: job.id }),
        GameId: job.id,
        PlaceId: job.placeId,
        MeasurementUrl: '',
        WaitingForCharacterGuid: job.id,
        BaseUrl: `${site.origin('www')}/`,
        ChatStyle: 'ClassicAndBubble',
        VendorId: 0,
        ScreenShotInfo: '',
        VideoInfo: '',
        CreatorId: made?.groupId ?? made?.creatorId ?? 1,
        CreatorTypeEnum: made?.groupId ? 'Group' : 'User',
        MembershipType: MEMBERSHIPS[pages.economy.membershipOf(user.id)].name,
        AccountAge: 365,
        CookieStoreFirstTimePlayKey: 'rbx_evt_ftp',
        CookieStoreFiveMinutePlayKey: 'rbx_evt_fmp',
        CookieStoreEnabled: true,
        IsRobloxPlace: false,
        GenerateTeleportJoin: false,
        IsUnknownOrUnder13: false,
        SessionId: job.id,
        DataCenterId: 0,
        UniverseId: job.placeId,
        BrowserTrackerId: 0,
        UsePortraitMode: false,
        FollowUserId: 0,
        characterAppearanceId: user.id,
        RobloxLocale: 'en_us',
        GameLocale: 'en_us',
        CountryCode: 'US',
      });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(joinKeys.sign(body));
      return true;
    }
    return false;
  }

  const groups = createGroups({ membershipOf: (userId) => pages.economy.membershipOf(userId), db, now, dir: config.emblemDir });
  const creations = createCreations({
    db, now, review, groups, dir: path.join(config.gameDir, 'creations'), origin: site.origin('www'),
    taken: (id) => wardrobeIds.has(id) || pages.copied(id) || Boolean(products.find(id)) || Boolean(pages.economy.item(id)),
  });
  const catalogInfo = createCatalogInfo({ own: creations.info, faces: WARDROBE.assets.filter((a) => a.type === 18), db });
  const avatars = createAvatars({ db, info: catalogInfo });
  const userExists = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const avatarRoutes = createAvatarRoutes({ avatars, info: catalogInfo, recent: (userId, kind) => pages.recentItems(userId, kind), json, readBody: body, session, csrfOk, userExists: (id) => Boolean(userExists.get(id)) });
  const places = path.join(config.gameDir, 'places');
  const mannequin = createMannequin({ dir: path.join(HERE, '..', 'reference', 'mannequin'), origin: site.origin('www') });
  const thumbnails = createThumbnails({
    missing: assets.failures,
    assetFile: async (id) => creations.asset(id) ?? (creations.used(id) ? null : assets.get(id)),
    dir: config.thumbnailDir,
    rcc: config.thumbnailRccUrl ? createRcc(config.thumbnailRccUrl, { timeoutMs: 60000 }) : null,
    avatars,
    domain: config.domain,
    apiOrigin: site.origin('api'),
    wwwOrigin: site.origin('www'),
    placesDir: places,
    log: (text) => console.error(text),
  });
  const wardrobeIds = new Set(WARDROBE.assets.map((a) => a.id));
  const products = createProducts({ ownerOf: (id) => placeInfo(places, id), mayManage: games.mayManage, db, now, dir: path.join(config.gameDir, 'products'), taken: (id) => wardrobeIds.has(id) || pages.copied(id) || Boolean(creations.used(id)), approved: (id) => review.state('product', id) === 'Completed' });
  const thumbnailRoutes = createThumbnailRoutes({
    itemOf: (kind, id) => pages.item(kind, id),
    animationOf: async (id) => pages.item('asset', id) ?? { kind: 'asset', id, type: (await catalogInfo.asset(id))?.type },
    held: (req, res, id, width, height) => review.held(req, res, creations.find(id) ? 'creation' : products.find(id) ? 'product' : 'place', id, width, height),
    picture: (id) => creations.icon(id) ?? products.icon(id),
    uploaded: (id) => Boolean(creations.used(id)),
    productPlace: (id) => products.find(id)?.placeId ?? 0,
    thumbnails,
    origin: site.origin,
    placeholder: createPlaceholders({ vendorDir: config.vendorDir, png: PLACEHOLDER_PNG }),
    json,
    isPlace: (id) => Boolean(placeInfo(places, id)),
    userExists: (id) => Boolean(userExists.get(id)),
  });
  const gameServices = createGameServices({ closed: staff.terminated, mayManage: games.mayManage, products, shop: { buyPass: (userId, pass, price) => pages.economy.buyPass(userId, pass, price, () => products.give(userId, pass.id)), find: (id) => pages.shop.find(id), owns: (userId, id) => pages.shop.owns(userId, id), buy: (userId, item, price) => pages.shop.buy(userId, item, price) }, db, site, config, now, readBody: body, json, session, csrfOk, onFriendship });
  const messages = createMessages({ db, now, onMessage: (userId, senderId, id) => {
    realtime.publish(userId, 'MessageNotifications', { Type: 'Received' });
    notifications.message(userId, senderId, id);
  } });
  const notifications = createNotifications({ db, now, social: gameServices.social, publish: realtime.publish });
  const reports = createReports({ db, now });
  const gameReports = createGameReportRoute({ reports, fromServer: gameServices.fromServer, readBody: body, userExists: (id) => Boolean(userExists.get(id)) });
  const pages = createPages({ filter: gameServices.filter, creations, roblox, assets, review, staff, news, reports, products, groups, sendFile, db, now, templates, site, config, games, gameServers, social: gameServices.social, avatars, thumbnails, shellValues, version: PAGE_VERSION, json, html, notFound, redirect, readBody: body, csrfOk, mail, visitor: (req) => visitorAddress(req, config.trustProxy), wardrobe: WARDROBE, limiteds: LIMITEDS, prices: PRICES, messages, onSetting: (userId, name) => name === 'app-chat-privacy' && chat.privacyChanged(userId), transcript: (userId, id) => chat.transcript(userId, id), token: (req) => session(req).token, info: catalogInfo });
  const chat = createChat({ db, now, social: gameServices.social, settings: pages.settings, blocked: pages.blockedEither, filter: gameServices.filter, games, publish: realtime.publish });
  const appApi = createAppApi({ games, social: gameServices.social, chat, json, csrfOk, readBody: body, image: (id, width, height) => pages.placeImage(id, width, height) });
  const chatRoutes = createChatRoutes({
    chat, games, social: gameServices.social, json, csrfOk, readBody: body, throttle: { sender: 1000, receiver: 5000 },
    isUnder13: (user) => isUnder13(user.birthday, new Date(now())),
    headshot: (id) => pages.image('headshot', id, 100),
    placeImage: (id) => pages.placeImage(id, 100, 100),
  });
  setInterval(() => pages.economy.settle(), 10000).unref();
  const prepare = async () => {
    const items = pages.items();
    const moves = [];
    for (const pack of items.filter((x) => x.type === 'AvatarAnimations')) moves.push(...((await catalogInfo.bundle(pack.id))?.items ?? []).map((x) => ({ kind: 'asset', ...x })));
    await thumbnails.prepare([...items, ...moves]);
  };
  const ahead = () => prepare().catch((err) => console.error(`thumbnails: ${err.message}`));
  setTimeout(ahead, 20000).unref();
  setInterval(ahead, 10 * 60 * 1000).unref();
  setInterval(() => games.sweep(), 5000).unref();
  setInterval(() => gameServers.verify().catch(() => {}), 30000).unref();

  const notApproved = createNotApproved({ staff, templates, html, json, csrfOk, version: PAGE_VERSION, now });

  const appSite = createAppSite({ enabled: config.appSite, ready: () => missingClientFiles(config.webclientDir).length === 0, cookieOf: (req, name) => parseCookies(req.headers.cookie)[name] });

  const gate = createGate({ fromServer: gameServices.fromServer, json, redirect });

  async function route(req, res) {
    const cdn = site.cdnSubdomainOf(req.headers.host);
    const sub = site.subdomainOf(req.headers.host);
    const url = new URL(`http://localhost${req.url.startsWith('/') ? '' : '/'}${req.url}`);
    if (url.pathname.startsWith('//')) url.pathname = url.pathname.replace(/^\/+/, '/');
    const p = url.pathname;
    if (gate.preview(req, res, url.pathname)) return;
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (cdn !== null) return cdnHost(req, res, cdn, url.pathname);
    if (sub === null) return notFound(res);
    if (sub === '') return redirect(res, `${site.origin('www')}${req.url}`);
    if (req.headers.origin && UNSAFE_METHODS.has(req.method) && !site.isSiteOrigin(req.headers.origin)) {
      return json(res, 403, { errors: [{ code: 0, message: 'Forbidden' }] });
    }
    cors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }
    res.phone = PHONE.test(req.headers['user-agent'] ?? '');
    if (config.appSite && sub === 'www' && req.headers['sec-fetch-dest'] === 'iframe') {
      res.framed = true;
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      if (/^\/(play|app)\/?$/i.test(p) || (p === '/' && !session(req).user)) return outOfFrame(res, p + url.search);
    }
    if (gate.signedOut(req, res, sub, p, url.search, session(req).user)) return;
    if ((await appApi(req, res, sub, url, session(req).user)) !== false) return;
    if (sub === 'ecsv2') return pixel(res);
    if (sub === 'games.api' && /^\/v[\d.]+\/refresh\/?$/i.test(p)) return json(res, 200, {});
    if (sub === 'ephemeralcounters.api' || sub === 'ephemeralcounters') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{}');
    }
    if ((sub === 'versioncompatibility.api' || sub === `versioncompatibility.api.${site.domain}`) && req.method === 'GET') return versionCompatibility(res, url.pathname);
    if (/^\/setting\/quietget\/[a-z0-9]+\/?$/i.test(url.pathname) && (sub === 'www' || /^clientsettings(\.api)?$/.test(sub))) {
      return json(res, 200, clientSettings(url.pathname.split('/').filter(Boolean)[2]));
    }
    if (notApproved(req, res, sub, p, session(req).user)) return;
    if (['www', 'assetgame', 'api', 'avatar'].includes(sub) && (await thumbnailRoutes(req, res, url))) return;
    if (sub === 'avatar' && (await avatarRoutes(req, res, url)) !== false) return;
    if (await gameReports(req, res, url.pathname.replace(/\/{2,}/g, '/').toLowerCase())) return;
    if (sub !== 'www' && (await gameServices.handle(req, res, url, sub)) !== false) return;
    if ((sub === 'www' || sub === 'assetgame' || sub === 'api' || sub === 'avatar') && (req.method === 'GET' || req.method === 'POST') && (await gameRoute(req, res, url, sub))) return;
    if (sub === 'www') return wwwHost(req, res, url, p);
    if (sub === 'friends') return friendsHost(req, res, p, session(req).user);
    if (sub === 'chat') return chatRoutes.host(req, res, url, session(req).user);
    if (sub === 'api') return apiHost(req, res, p);
    if (sub === 'search' && req.method === 'GET' && p.toLowerCase() === '/catalog/items') {
      return json(res, 200, pages.catalogItems(new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]))));
    }
    const similar = sub === 'inventory' && /^\/v1\/recommendations\/(\d+)$/i.exec(p);
    if (similar && req.method === 'GET') {
      const wanted = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), Number(v)]));
      return json(res, 200, pages.recommendations(Number(similar[1]), wanted.get('contextassetid') || 0, Math.min(50, Math.max(1, wanted.get('numitems') || 7))));
    }
    if (GROUP_HOSTS.has(sub)) return pages.groupApi(req, res, sub, url, session(req).user);
    if (sub === 'auth') return authHost(req, res, p);
    if (sub === 'notifications') return notificationsHost(req, res, p, url, session(req).user);
    if (sub === 'presence') return presenceHost(req, res, p);
    if (sub === 'abtesting') return abtestingHost(req, res, p);
    if (sub === 'realtime') return realtimeHost(req, res, url, p);
    return notFound(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      if (err.status === 413) return json(res, 413, { errors: [{ code: 0, message: 'Request too large' }] });
      console.error('request failed:', req.method, req.headers.host, req.url, err);
      if (res.headersSent) return;
      try {
        if (errorPage(res, 500, 'Internal Server Error', 'An unexpected error occurred')) return;
      } catch (failed) {
        console.error('error page failed:', failed);
      }
      if (!res.headersSent) json(res, 500, { errors: [{ code: 0, message: 'InternalServerError' }] });
    }
  });
  server.on('upgrade', upgrade);
  server.realtime = realtime;
  server.secureContext = relayTls.context;
  return server;
}

function forDevice(page, phone, inApp) {
  const kind = phone ? 'phone' : 'tablet';
  const now = { 'device-type': kind, 'is-desktop': false, 'is-phone': phone, 'is-tablet': !phone, 'is-in-app': inApp, 'is-android-app': inApp, 'app-type': inApp ? 'android' : 'unknown' };
  return page.replace(/<meta\s+name="?device-meta"?[^>]*>/i, (tag) => tag.replace(/data-([a-z-]+)=("?)[a-z]+\2/g, (whole, name) => (Object.hasOwn(now, name) ? `data-${name}="${now[name]}"` : whole)))
    .replace(/(<div[^>]*\bclass="?)(container-main\b)([^">]*)("?)/i, (whole, start, main, rest) => `${start.replace(/"$/, '')}"${main}${rest}${phone ? ' on-phone' : ''}${inApp ? ' in-app' : ''}"`);
}

const FRAME_BUSTER = '<script>if(top.location!=self.location){top.location=self.location.href;}</script>';
const CLIENT_SETTINGS_DEFAULTS = {
  androidappsettings: {
    FIntLuaHomePageShowFriendAvatarFace150By150V366: '100',
    FFlagTextMeasureTemporaryPatch: 'True',
  },
  rccservicerccservice: {
    DFFlagCLI120342: 'True',
    FFlagRCCKickDuplicatePlayersOnJoin: 'True',
    DFFlagRCCKickDuplicatePlayersOnJoin: 'True',
    FFlagAvatarJointPositionsEnabled: 'True',
    DFFlagAvatarJointPositionsEnabled: 'True',
    FFlagAvatarPartScaleTypeFix: 'True',
    DFFlagAvatarPartScaleTypeFix: 'True',
    FFlagUseAdvancedCharacterScales3: 'True',
    DFFlagUseAdvancedCharacterScales3: 'True',
    FFlagScaleAllAccessories2: 'True',
    DFFlagScaleAllAccessories2: 'True',
    FFlagAlternateScalingForNativePartsV3: 'True',
    DFFlagAlternateScalingForNativePartsV3: 'True',
    FFlagAlternateScalingForAccessories: 'True',
    DFFlagAlternateScalingForAccessories: 'True',
    FFlagEnableReplaceBodyPartR15: 'True',
    DFFlagEnableReplaceBodyPartR15: 'True',
    FFlagAllowCustomAnimations: 'True',
    DFFlagAllowCustomAnimations: 'True',
    FFlagFixHeadScales: 'True',
    DFFlagFixHeadScales: 'True',
    FFlagEnableAutomaticScalingEnabled: 'True',
    DFFlagEnableAutomaticScalingEnabled: 'True',
  },
};

const DUMMY_HASH = await hashPassword(newToken());

