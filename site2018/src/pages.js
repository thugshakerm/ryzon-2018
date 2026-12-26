import path from 'node:path';
import { escapeHtml, render } from './templates.js';
import { slug } from './games.js';
import { createCreatorPages, createPlaces } from './creator.js';
import { createAdminPages } from './adminpages.js';
import { createForums } from './forums.js';
import { createForumPages } from './forumpages.js';
import { createCreationPages } from './creationpages.js';
import { createCopier } from './copier.js';
import { createRoblox } from './roblox.js';
import { createEconomy } from './economy.js';
import { createGroupFunds } from './groupfunds.js';
import { createMarket } from './market.js';
import { createTrading } from './trading.js';
import { createProductPages, productUrl } from './productpages.js';
import { createRealPages } from './realpages.js';
import { createImageLists } from './imagelists.js';
import { createInfoPages } from './infopages.js';
import { createUpgrades } from './upgrades.js';
import { createReportPages } from './reports.js';
import { createFeed, createFeedView } from './feed.js';
import { createGroupPages } from './grouppages.js';
import { createCollections } from './collection.js';
import { createMessagePages } from './messages.js';
import { createRecovery } from './recovery.js';
import { createSettings, createSettingsPages } from './settings.js';
import { wholeFrom } from './numbers.js';
import { cleaned } from './text.js';

const FORM_LIMIT = 256 * 1024;
const HOME_LIMIT = 9;
const FRIEND_PAGE = 18;
const SHELL_ANGULAR = /<script\b[^>]*618ea8e3b68b72dc96f172717227c3eb[^>]*><\/script>/;
const BUNDLE_STUB = '<script>Roblox.BundleDetector=Roblox.BundleDetector||{};Roblox.BundleDetector.bundleDetected=Roblox.BundleDetector.bundleDetected||function(){};</script>';

const count = (n) => Number(n).toLocaleString('en-US');
const day = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
};

export function short(n) {
  if (n >= 1e9) return `${Math.floor(n / 1e9)}B+`;
  if (n >= 1e6) return `${Math.floor(n / 1e6)}M+`;
  if (n >= 1e4) return `${Math.floor(n / 1e3)}K+`;
  return count(n);
}

export function createPages({ filter, creations, db, roblox = createRoblox({ db }), assets, onSetting = () => {}, transcript = () => '', review, staff, news, reports, products, now, templates, site, config, games, gameServers, social, avatars, thumbnails, shellValues, version, json, html, notFound, redirect, readBody, csrfOk, wardrobe, limiteds = [], prices = {}, messages, token, info, groups, sendFile, mail = null, visitor }) {
  const www = site.origin('www');
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    setStatus: db.prepare('UPDATE users SET status = ? WHERE id = ?'),
  };

  const image = (kind, userId, size) => `${www}/${kind}-thumbnail/image?userId=${userId}&width=${size}&height=${size}&format=png&v=${thumbnails.look(userId)}`;
  const placeImage = (id, width = 160, height = 160) => `${www}/asset-thumbnail/image?assetId=${id}&width=${width}&height=${height}&format=png`;
  const gameUrl = (g) => `${www}/games/${g.id}/${g.slug}`;
  const profileUrl = (id) => `${www}/users/${id}/profile`;

  function shell(req, user, page, content) {
    const values = { ...templates.pages.home, pageCss: '', pageEndpoints: '', pageScripts: '', ...page, headMeta: '', headAppLinks: '' };
    if (values.signedOutTemplates) values.pageTemplates = `${templates.pages.home.pageTemplates}<script>var sharedTemplates=angular.module("pageTemplateApp")._runBlocks;</script>${values.pageTemplates}<script>[].push.apply(angular.module("pageTemplateApp")._runBlocks,sharedTemplates);</script>`;
    values.description = page.description || templates.pages.home.description;
    values.searchOptions = page.searchOptions ?? templates.pages.home.searchOptions;
    const frame = values.angularScript ? templates.shell.replace(SHELL_ANGULAR, values.angularScript) : templates.shell;
    return render(frame, {
      ...shellValues(req, user, values),
      content: `${BUNDLE_STUB}${values.languageScript ?? ''}${content}`,
    });
  }

  function cards(list) {
    return list.map((g, i) => render(templates.pages.home.gameCardItem, {
      placeId: g.id,
      position: i + 1,
      gameThumbnail: placeImage(g.id),
      gameName: g.name,
      playerCount: count(g.players),
      upvotes: g.up,
      downvotes: g.down,
      upvotesText: count(g.up),
      downvotesText: count(g.down),
      creatorPath: g.creatorPath,
      creatorName: g.creatorName,
    })).join('');
  }

  const models = (list) => ({
    Data: {
      GameDisplayModels: list.map((g) => ({
        PlaceId: g.id,
        Name: g.name,
        PlayerCount: g.players,
        TotalUpVotes: g.up,
        TotalDownVotes: g.down,
        CreatorName: g.creatorName,
        CreatorAbsoluteUrl: `${www}/${g.creatorPath}`,
        GameDetailReferralUrl: gameUrl(g),
        Thumbnail: { Final: true, Url: placeImage(g.id), RetryUrl: null },
        UseDataSrc: false,
        HasErrorOcurred: false,
      })),
      ShowSmallGameIcon: false,
      LabelCreatorByJs: 'By {creatorLink}',
      LabelPlayingPhraseJs: '{playerCount} Playing',
    },
  });

  function friendTile(f, kind = 'headshot') {
    const p = games.presence(f.id);
    const item = render(templates.pages.home.friendItem, { friendId: f.id, friendName: f.username, friendHeadshot: escapeHtml(image(kind, f.id, 100)) });
    const status = p.placeId
      ? `<a class="friend-status place-link" href="/games/${p.placeId}/${slug(p.name)}"><span class="avatar-status friend-status icon-game" title="${escapeHtml(p.name)}"></span></a>`
      : p.online ? `<span class="avatar-status friend-status ${p.type === 3 ? 'icon-studio' : 'icon-online'}" title="${p.location}"></span>` : '';
    return item.replace(/<\/div>\s*$/, `${status}</div>`);
  }

  function homeValues(user) {
    const friends = social.friends(user.id);
    const active = new Map();
    for (const f of friends) {
      const p = games.presence(f.id);
      if (p.placeId && !active.has(p.placeId)) active.set(p.placeId, games.game(p.placeId));
    }
    const list = [...active.values()].filter(Boolean).slice(0, 6);
    const others = [...new Set([...friends.map((f) => f.id), ...social.following(user.id).map((f) => f.id)])].filter((id) => !staff.terminated(id));
    const posts = feed.list(user.id, others, groups.of(user.id).map((g) => g.id).filter((id) => groups.can(id, user.id, 'CanViewStatus')));
    return {
      feedItems: feedView(posts, posts.length ? [] : games.all().sort((a, b) => b.players - a.players || b.visits - a.visits).map((g) => ({ name: g.name, url: gameUrl(g), image: placeImage(g.id, 150, 150) }))),
      friendCount: friends.length,
      friendItems: friends.slice(0, HOME_LIMIT).map((f) => friendTile(f)).join(''),
      friendActivityItems: cards(list),
      friendActivityHidden: list.length ? '' : 'hidden',
    };
  }

  function detail(req, user, g) {
    const favorite = games.isFavorite(user.id, g.id);
    const page = templates.pages.gamedetail;
    const values = {
      userId: user.id,
      username: user.username,
      placeId: g.id,
      universeId: g.id,
      gameName: g.name,
      gameSlug: g.slug,
      gameDescription: g.description,
      gameThumbnail: placeImage(g.id, 420, 230),
      creatorPath: g.creatorPath,
      creatorName: g.creatorName,
      carouselItems: `<div class="item active"><span><img class=carousel-thumb src="${escapeHtml(placeImage(g.id, 576, 324))}" alt="${escapeHtml(g.name)}"></span></div>`,
      recommendedItems: cards(games.list({ sort: 16, count: 8 }).games.filter((x) => x.id !== g.id).slice(0, 7)),
      favorites: count(g.favorites),
      favoritesText: short(g.favorites),
      favorited: favorite ? 'favorited' : '',
      favoriteLabel: favorite ? 'Remove from Favorites' : 'Add to Favorites',
      playing: count(g.players),
      visits: count(g.visits),
      visitsText: short(g.visits),
      created: day(g.created),
      updated: day(g.updated),
      maxPlayers: config.maxPlayers ?? 30,
      balance: user.robux,
      gameBadges: productPages.badgeRows(g.id),
      returnUrl: gameUrl(g),
    };
    return shell(req, user, { ...page, title: g.name, description: g.description.slice(0, 200), canonical: gameUrl(g), pageEndpoints: '' }, render(page.content, values));
  }

  function voting(user, g) {
    const mine = games.userVote(user.id, g.id);
    const selected = (v) => (mine === v ? ' selected' : '');
    return `<li id=voting-section class=voting-panel data-target-id=${g.id} data-total-up-votes=${g.up} data-total-down-votes=${g.down} data-vote-modal="" data-user-authenticated=true><div class=loading style=display:none></div><div class=vote-summary><div class=voting-details><div class="users-vote${mine === null ? '' : ' has-voted'}"><div class=upvote><span class="icon-like${selected(true)}"></span></div><div class=vote-details><div class=vote-container><div class="vote-background${g.down ? ' has-votes' : ''}"></div><div class=vote-percentage></div><div class=vote-mask><div class="segment seg-1"></div><div class="segment seg-2"></div><div class="segment seg-3"></div><div class="segment seg-4"></div></div></div><div class=vote-numbers><div class=count-left><span id=vote-up-text title=${g.up} class=vote-text>${short(g.up)}</span></div><div class=count-right><span id=vote-down-text title=${g.down} class=vote-text>${short(g.down)}</span></div></div></div><div class=downvote><span class="icon-dislike${selected(false)}"></span></div></div></div></div><script>Roblox.Voting.Resources=Roblox.Voting.Resources||{playGameTitle:"Play Game",playGameMessage:"You must play the game before you can rate it.",ok:"OK"};Roblox.Voting.Initialize();</script></li>`;
  }

  function servers(userId, placeId, friendsOnly) {
    const job = gameServers.jobs.get(placeId);
    if (!job || job.state !== 'running') return [];
    const ids = games.playersIn(job.id);
    const hasFriend = ids.some((id) => social.isFriend(userId, id));
    if (hasFriend !== friendsOnly) return [];
    return [{
      Capacity: config.maxPlayers ?? 30,
      Ping: null,
      Fps: 60,
      ShowSlowGameMessage: false,
      Guid: job.id,
      PlaceId: placeId,
      CurrentPlayers: ids.map((id) => ({ Id: id, Username: q.user.get(id)?.username ?? '', Thumbnail: { AssetId: 0, Url: image('headshot', id, 48), IsFinal: true } })),
      UserCanJoin: true,
      ShowShutdownButton: false,
      FriendsMouseover: '',
      FriendsDescription: '',
      PlayersCapacity: `${ids.length} of ${config.maxPlayers ?? 30}`,
      JoinScript: `Roblox.GameLauncher.joinGameInstance(${placeId}, "${job.id}")`,
    }];
  }

  function friendsPage(req, user, target) {
    const page = templates.pages.friends;
    return shell(req, user, { ...page, title: 'Friends', canonical: `${www}/users/${target.id}/friends` }, render(page.content, { userId: user.id, username: user.username, profileId: target.id, profileName: target.username }));
  }

  function friendsList(user, params) {
    const id = Number(params.get('userid'));
    const target = q.user.get(Number.isSafeInteger(id) ? id : 0);
    if (!target) return null;
    const type = String(params.get('friendstype') ?? 'AllFriends').toLowerCase();
    let list;
    if (type === 'friendrequests') list = target.id === user.id ? social.requests(user.id) : [];
    else if (type === 'following') list = social.following(target.id);
    else if (type === 'followers') list = social.followers(target.id);
    else list = social.friends(target.id);
    const offset = wholeFrom(params.get('currentpage'), 0);
    const size = wholeFrom(params.get('pagesize'), 1, FRIEND_PAGE, 100);
    return {
      UserId: target.id,
      TotalFriends: list.length,
      CurrentPage: offset,
      PageSize: size,
      TotalPages: Math.ceil(list.length / size),
      FriendsType: type,
      Friends: list.slice(offset, offset + size).map((f) => {
        const p = games.presence(f.id);
        return {
          UserId: f.id,
          AbsoluteURL: profileUrl(f.id),
          Username: f.username,
          AvatarUri: image('headshot', f.id, 150),
          AvatarFinal: true,
          Thumbnail: { Final: true, Url: image('headshot', f.id, 150), RetryUrl: null },
          OnlineStatus: { LocationOrLastSeen: p.location, ImageUrl: '', AlternateText: '' },
          InvitationId: f.id,
          LastLocation: p.location,
          PlaceId: p.placeId,
          AbsolutePlaceURL: p.placeId ? `${www}/games/${p.placeId}/${slug(p.name)}` : null,
          IsOnline: p.online,
          InGame: Boolean(p.placeId),
          InStudio: p.type === 3,
          IsFollowed: social.isFollowing(user.id, f.id),
          FriendshipStatus: social.isFriend(user.id, f.id) ? 3 : 0,
          IsDeleted: staff.terminated(f.id),
        };
      }),
    };
  }

  const lowerParams = (url) => new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
  const toLogin = (res, url) => redirect(res, `/?returnUrl=${encodeURIComponent(url.pathname + url.search)}`);

  async function form(req) {
    const params = new URLSearchParams();
    const type = String(req.headers['content-type'] ?? '');
    if (type.includes('json')) {
      for (const [k, v] of Object.entries((await readBody(req)) ?? {})) params.set(k.toLowerCase(), String(v));
    } else {
      for (const [k, v] of new URLSearchParams(await readBody(req, FORM_LIMIT, true))) params.set(k.toLowerCase(), v);
    }
    return params;
  }

  const extraPage = (req, user, { path: where, ...page }, content) => shell(req, user, { ...page, canonical: `${www}${where}` }, content);
  const common = { page: extraPage, json, html, csrfOk, form, version };
  const settings = createSettings({ db, social, blocked: (a, b) => real.blockedEither(a, b), changed: onSetting });
  const recovery = createRecovery({ ...common, db, now, mail, templates, site, readBody, visitor });
  const economy = createEconomy({ db, now, limiteds, ...config.economy, trading: { allowed: settings.canTrade, quality: (id) => settings.choice(id, 'trade-value') } });
  const groupFunds = createGroupFunds({ db, now, groups, economy, pendingMinutes: config.economy?.pendingMinutes });
  economy.attach(groupFunds);
  const market = createMarket({ db, now, wardrobe, prices, economy });
  avatars.restrict((userId, item) => {
    const known = market.find(item.kind ?? 'asset', item.id);
    if (!known || (!known.limited && !known.price && !known.offSale) || market.owns(userId, known)) return true;
    return known.kind === 'asset' && market.inventory(userId).some((i) => i.items?.includes(known.id));
  });
  const forums = createForums({ db, now, filter });
  const feed = createFeed({ db, now });
  const groupPages = createGroupPages({ ...common, games, funds: groupFunds, economyApi: site.origin('economy'), itemUrl: (i) => `${www}/${i.itemKind === 'pass' ? 'game-pass' : 'catalog'}/${i.itemId}/${slug(i.itemName ?? '')}`, onShout: (userId, g) => feed.add(userId, g.status, g.id), review, groups, templates, redirect, sendFile, www, image, profileUrl, readBody, membershipOf: economy.membershipOf, setting: settings.choice, user: (id) => q.user.get(id) });
  const feedView = createFeedView({ template: templates.pages.home.groupFeedItem, www, headshot: (id) => image('headshot', id, 60), emblem: groupPages.emblem, picture: `${site.cdnOrigin('images')}/dcc8386a64c5e9917a5c0cee9f9f166a.png` });
  const real = createRealPages({ ...common, creations, staff, products, groupPages, settings, db, now, templates, site, games, social, avatars, market, purchase: (...a) => trading.purchase(...a), cards, friendTile, image, count, day, short, info });
  const collections = createCollections({ ...common, products, db, info, market, games, avatars, thumbnails, templates, www, itemFavorites: real.favoritesOf, picture: real.names.picture, profileUrl });
  const shop = {
    find: (id) => real.lookup('asset', id),
    owns: (userId, id) => market.owns(userId, { kind: 'asset', id }),
    buy: (userId, item, price) => market.buy(userId, item, price),
  };
  const productPages = createProductPages({ ...common, groups, economy, review, products, games, templates, count, day, placeImage, gameUrl, profileUrl, www, now });
  const infoPages = createInfoPages({ ...common, templates, redirect, news });
  const trading = createTrading({ ...common, groupOf: groups.get, market, avatars, messages, names: real.names, www, cdn: site.cdnOrigin, image, templates, user: (id) => q.user.get(id) });
  const subject = (kind, id) => {
    if (kind === 'feed') {
      const p = feed.find(id);
      return p && { name: p.group_id ? p.group_name : p.username, url: p.group_id ? `${www}/my/groups.aspx?gid=${p.group_id}` : profileUrl(p.user_id) };
    }
    if (kind === 'userprofile' || kind === 'user' || kind === 'chat') {
      const u = q.user.get(id);
      return u && { name: u.username, url: profileUrl(id) };
    }
    if (kind === 'groupwallpost') {
      const post = groups.wallPost(id);
      return post && { name: post.username, url: profileUrl(post.userId), text: post.body };
    }
    if (kind === 'forumpost') {
      const found = forums.locate(id);
      return found && { name: found.post.username, url: profileUrl(found.post.userId), text: found.post.body };
    }
    if (kind === 'group' || kind === 'groupstatus' || kind === 'grouproleset') {
      const g = groups.get(kind === 'grouproleset' ? groups.groupOfRole(id) : id);
      return g && { name: g.name, url: `${www}/groups/${g.id}`, text: kind === 'groupstatus' ? g.status : '' };
    }
    if (kind !== 'asset') return null;
    const g = games.game(id);
    if (g) return { name: g.name, url: gameUrl(g) };
    const item = products.find(id) ?? market.find('asset', id);
    return item && { name: item.name, url: products.find(id) ? productUrl(www, item) : `${www}/catalog/${id}` };
  };
  const copier = createCopier({
    db, now, roblox, assets, thumbnails, info, market, economy, stockScale: config.economy.stockScale,
    log: (...entry) => staff.log(...entry),
    used: (id) => games.game(id)?.name ?? products.find(id)?.name ?? creations.used(id),
  });
  copier.start();
  creations.attach(market);
  const creationPages = createCreationPages({ ...common, groups, creations, review, membershipOf: economy.membershipOf, templates, www, cdn: site.cdnOrigin, count });
  const extras = [
    trading.handle,
    creationPages.handle,
    createForumPages({ ...common, forums, staff, games, groups, templates, redirect, www, count, image, profileUrl, membershipOf: economy.membershipOf, now }),
    groupPages.handle,
    infoPages.handle,
    createUpgrades({ ...common, templates, economy, count, cdn: site.cdnOrigin, now }),
    createAdminPages({ ...common, forums, creations, recovery, copier, roblox, feed, review, gameDir: config.gameDir, site, db, now, staff, reports, news, games, gameServers, economy, market, groups, products, avatars, social, messages, image }),
    createReportPages({ ...common, reports, template: templates.pages.groupadmin, subject, transcript }),
    createMessagePages({ ...common, db, messages, templates, image, profileUrl, canMessage: settings.canMessage }),
    createSettingsPages({ ...common, db, now, settings, templates, site, token }),
    createCreatorPages({ ...common, redirect, groups, market, membershipOf: economy.membershipOf, review, places: createPlaces({ dir: path.join(config.gameDir, 'places'), games, groups }), games, gameServers, templates, count, placeImage, creations: (u, view, group) => creationPages.rows(u, view, group) ?? productPages.creations(u, view, group) }),
  ];
  const imageLists = createImageLists({
    json,
    resolve: {
      avatar: (id, size) => {
        const u = q.user.get(id);
        return u && { name: u.username, url: profileUrl(id), picture: image('avatar', id, size) };
      },
      item: (id, size) => {
        const item = market.find('asset', id);
        return item && { name: item.name, url: `${www}/catalog/${id}`, picture: `${www}/asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}&format=png` };
      },
      place: (id, size) => {
        const g = games.game(id);
        return g && { name: g.name, url: gameUrl(g), picture: `${www}/asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}&format=png` };
      },
      group: (id) => {
        const g = groups.get(id);
        return g && { name: g.name, url: `${www}/groups/${id}`, picture: `${www}/group-thumbnail/image?groupId=${id}&v=${g.emblem}-${review.state('group', Number(id))}` };
      },
    },
  });
  const MEMBER_PATHS = /^\/(notification-stream$|currency\/line-items\/|forum(?:\/|$)|create$|build\/|library\/|admin(?:\/|$)|blog$|abusereport\/|trade\/|asset\/(?:resellers|toggle-sale|toggle-profile|\d+\/sales-data)$|help$|develop|info\/|badges\.aspx|upgrades\/|premium\/|transactions$|catalog|bundles|badges\/|game-pass\/|products\/|places|games\/(?:shutdown|getgamepassesinnerpartial|getpromotedproductsinnerpartial)|universes\/|groups?(?:\/|$)|groups\.aspx|account\/|authentication\/|messages\/|notifications\/api|outfits\/|my\/(?:groups\.aspx|groupadmin\.aspx|creategroup\.aspx|money\.aspx|account|settings|messages|avatar|character\.aspx|stuff\.aspx)|users\/(?:\d+\/)?(?:inventory|favorites|profile\/|profile$)|search\/|userblock\/|api\/item\.ashx)/;

  async function handle(req, res, url, user) {
    const lower = url.pathname.toLowerCase().replace(/(.)\/+$/, '$1');
    const params = lowerParams(url);
    if (MEMBER_PATHS.test(lower) && lower !== '/users/profile') {
      if (!user) {
        if (req.method !== 'GET') return false;
        if (/^\/(help$|blog$|info\/(terms|privacy|about|jobs|parents|help|blog))/.test(lower)) return infoPages.handle(req, res, lower, null, params);
        toLogin(res, url);
        return true;
      }
      if (await productPages.handle(req, res, lower, user, params)) return true;
      if (await collections.handle(req, res, lower, user, params)) return true;
      if (req.method === 'POST' ? await real.post(req, res, url, lower, params, user) : await real.get(req, res, url, lower, params, user)) return true;
      for (const extra of extras) if (await extra(req, res, lower, user, params)) return true;
      return false;
    }
    if (imageLists(req, res, lower, params)) return true;
    if (lower === '/group-thumbnail/image') return groupPages.sendEmblem(req, res, Number(params.get('groupid')));
    if (req.method === 'GET' || req.method === 'HEAD') {
      const place = /^\/games\/(\d+)(?:\/.*)?$/.exec(lower) ?? (lower === '/games/refer' ? [null, params.get('placeid')] : null);
      const member = /^\/users\/(\d+)\/(friends)$/.exec(lower);
      const page = place || member || ['/games', '/users/friends', '/users/profile', '/profile'].includes(lower);
      if (page && !user) {
        toLogin(res, url);
        return true;
      }
      if (lower === '/games') {
        html(res, 200, shell(req, user, { ...templates.pages.games, canonical: `${www}/games` }, render(templates.pages.games.content, { keyword: params.get('keyword') ?? '' })));
        return true;
      }
      if (place) {
        const g = games.game(Number(place[1]));
        if (!g || (staff.takedown(g.id) && !games.mayManage(g, user.id) && !staff.rank(user.id))) return false;
        if (lower === '/games/refer') redirect(res, `/games/${g.id}/${g.slug}`);
        else {
          await gameServers.verify();
          html(res, 200, detail(req, user, games.game(g.id)));
        }
        return true;
      }
      if (lower === '/users/friends' || lower === '/users/profile' || lower === '/profile') {
        redirect(res, `/users/${user.id}/${lower === '/users/friends' ? 'friends' : 'profile'}`);
        return true;
      }
      if (member) {
        const target = q.user.get(Number(member[1]));
        if (!target) return false;
        html(res, 200, friendsPage(req, user, target));
        return true;
      }
      if (!user) return false;
      if (lower === '/games/moreresultscached' || lower === '/games/moreresultsuncached') {
        const { games: list, next } = games.list({
          sort: Number(params.get('sortfilter')) || 1,
          keyword: params.get('keyword') ?? '',
          start: Math.max(0, Math.floor(Number(params.get('startrows')) || 0)),
          count: Math.floor(Number(params.get('maxrows')) || 40),
          userId: user.id,
        });
        html(res, 200, `${cards(list)}<div id=gamesListResponseModel class=hidden data-next-page-start=${next}></div>`);
        return true;
      }
      const service = /^\/games\/votingservice\/(\d+)$/.exec(lower);
      if (service) {
        const g = games.game(Number(service[1]));
        if (!g) return false;
        html(res, 200, voting(user, g));
        return true;
      }
      if (lower === '/games/getgameinstancesjson' || lower === '/games/getfriendsgameinstances') {
        await gameServers.verify();
        const start = wholeFrom(params.get('startindex'), 0);
        const list = start > 0 ? [] : servers(user.id, Number(params.get('placeid')), lower.endsWith('friendsgameinstances'));
        json(res, 200, { PlaceId: Number(params.get('placeid')), ShowShutdownAllButton: false, Collection: list, TotalCollectionSize: list.length });
        return true;
      }
      if (lower === '/users/friends/list-json') {
        const list = friendsList(user, params);
        json(res, list ? 200 : 404, list ?? {});
        return true;
      }
      if (lower === '/home/recently-visited-places') {
        json(res, 200, models(games.recent(user.id)));
        return true;
      }
      if (lower === '/user/favorites/places') {
        json(res, 200, models(games.favoritesOf(user.id)));
        return true;
      }
      return false;
    }
    if (req.method !== 'POST' || !user) return false;
    const friendActions = {
      '/api/friends/sendfriendrequest': ['targetuserid', social.request],
      '/api/friends/acceptfriendrequest': ['targetuserid', (me, id) => social.accept(me, id)],
      '/api/friends/declinefriendrequest': ['targetuserid', social.decline],
      '/api/friends/removefriend': ['targetuserid', social.unfriend],
      '/user/follow': ['targetuserid', social.follow],
      '/api/user/unfollow': ['targetuserid', social.unfollow],
    };
    if (friendActions[lower]) {
      if (!csrfOk(req, res)) return true;
      const body = await form(req);
      const [name, act] = friendActions[lower];
      const ok = act(user.id, Number(body.get(name)));
      json(res, 200, { success: ok, message: ok ? '' : 'Something went wrong. Please try again later.' });
      return true;
    }
    if (lower === '/api/friends/declineallfriendrequests') {
      if (!csrfOk(req, res)) return true;
      for (const f of social.requests(user.id)) social.decline(user.id, f.id);
      json(res, 200, { success: true });
      return true;
    }
    if (lower === '/favorite/toggle') {
      if (!csrfOk(req, res)) return true;
      const id = Number((await form(req)).get('assetid'));
      const game = games.game(id);
      if (game) games.toggleFavorite(user.id, id);
      const ok = Boolean(game) || real.toggleFavorite(user.id, id);
      json(res, 200, { success: ok, message: ok ? '' : 'The asset you are trying to favorite cannot be found.' });
      return true;
    }
    if (lower === '/voting/vote') {
      if (!csrfOk(req, res)) return true;
      const g = games.game(Number(params.get('assetid')));
      const value = { true: true, false: false, null: null }[params.get('vote')];
      if (!g || value === undefined) json(res, 200, { Success: false, Message: 'Invalid vote', ModalType: '' });
      else if (!games.hasPlayed(user.id, g.id)) json(res, 200, { Success: false, Message: '', ModalType: 'PlayGame' });
      else {
        games.vote(user.id, g.id, value);
        const after = games.game(g.id);
        json(res, 200, { Success: true, Message: '', ModalType: null, Model: { ShowVotes: true, UpVotes: after.up, DownVotes: after.down, CanVote: true, UserVote: value, HasVoted: value !== null, ReasonForNotVoteable: '' } });
      }
      return true;
    }
    if (lower === '/home/updatestatus' || lower === '/user/setstatus') {
      if (!csrfOk(req, res)) return true;
      const text = cleaned(String((await form(req)).get('status') ?? '').replace(/\s+/g, ' '), 254);
      q.setStatus.run(text, user.id);
      feed.add(user.id, text);
      json(res, 200, { success: true, message: text });
      return true;
    }
    return false;
  }

  function followPlace(user, friendId) {
    if (!Number.isSafeInteger(friendId) || friendId === user.id || !settings.canFollowIntoGame(user.id, friendId)) return 0;
    return games.presence(friendId).placeId || 0;
  }

  return { handle, recover: recovery.handle, groupApi: groupPages.api, followPlace, copied: copier.has, item: market.find, items: () => market.all({}), copying: copier.idle, failure: infoPages.failure, homeValues, recommendations: real.recommendations, catalogItems: real.catalogItems, recentItems: collections.recent, shop, economy, settings, blockedEither: real.blockedEither, image, placeImage };
}
