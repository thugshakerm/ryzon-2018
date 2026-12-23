import path from 'node:path';
import { escapeHtml, render } from './templates.js';
import { slug } from './games.js';
import { createCreatorPages, createPlaces } from './creator.js';
import { createMarket, createMarketPages } from './market.js';
import { createMemberPages } from './member.js';

const HOME_LIMIT = 9;
const FRIEND_PAGE = 18;
const SEARCH_PAGE = 24;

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

export function createPages({ db, now, templates, site, config, games, gameServers, social, avatars, thumbnails, shellValues, version, json, html, notFound, redirect, readBody, csrfOk, wardrobe, messages, token }) {
  const www = site.origin('www');
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    search: db.prepare("SELECT id, username, status, created_at FROM users WHERE username LIKE ? ESCAPE '\\' ORDER BY LENGTH(username), username COLLATE NOCASE LIMIT ? OFFSET ?"),
    setStatus: db.prepare('UPDATE users SET status = ? WHERE id = ?'),
  };

  const image = (kind, userId, size) => `${www}/${kind}-thumbnail/image?userId=${userId}&width=${size}&height=${size}&format=png&v=${thumbnails.look(userId)}`;
  const placeImage = (id, width = 160, height = 160) => `${www}/asset-thumbnail/image?assetId=${id}&width=${width}&height=${height}&format=png`;
  const gameUrl = (g) => `${www}/games/${g.id}/${g.slug}`;
  const profileUrl = (id) => `${www}/users/${id}/profile`;

  function shell(req, user, page, content) {
    const values = { ...templates.pages.home, pageCss: '', pageEndpoints: '', pageTemplates: '', pageScripts: '', ...page, headMeta: '', headAppLinks: '' };
    values.description = page.description || templates.pages.home.description;
    values.searchOptions = page.searchOptions ?? templates.pages.home.searchOptions;
    return render(templates.shell, {
      ...shellValues(req, user, values),
      content: `${content}<script src=/pages/play.js?v=${version}></script>`,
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
      creatorId: g.creatorId,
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
        CreatorAbsoluteUrl: profileUrl(g.creatorId),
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

  function friendTile(f, kind = 'avatar') {
    const p = games.presence(f.id);
    const item = render(templates.pages.home.friendItem, { friendId: f.id, friendName: f.username, friendHeadshot: escapeHtml(image(kind, f.id, 100)) });
    const status = p.placeId
      ? `<a class="friend-status place-link" href="/games/${p.placeId}/${slug(p.name)}"><span class="avatar-status friend-status icon-game" title="${escapeHtml(p.name)}"></span></a>`
      : p.online ? '<span class="avatar-status friend-status icon-online" title=Website></span>' : '';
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
    return {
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
      creatorId: g.creatorId,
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
    const offset = Math.max(0, Number(params.get('currentpage')) || 0);
    const size = Math.min(100, Math.max(1, Number(params.get('pagesize')) || FRIEND_PAGE));
    return {
      UserId: target.id,
      TotalFriends: list.length,
      CurrentPage: offset,
      PageSize: size,
      TotalPages: Math.ceil(list.length / size),
      FriendsType: type,
      Friends: list.slice(offset * size, offset * size + size).map((f) => {
        const p = games.presence(f.id);
        return {
          UserId: f.id,
          AbsoluteURL: profileUrl(f.id),
          Username: f.username,
          AvatarUri: image('avatar', f.id, 150),
          AvatarFinal: true,
          Thumbnail: { Final: true, Url: image('avatar', f.id, 150), RetryUrl: null },
          OnlineStatus: { LocationOrLastSeen: p.placeId ? p.name : p.online ? 'Website' : 'Offline', ImageUrl: '', AlternateText: '' },
          InvitationId: f.id,
          LastLocation: p.placeId ? p.name : p.online ? 'Website' : 'Offline',
          PlaceId: p.placeId,
          AbsolutePlaceURL: p.placeId ? `${www}/games/${p.placeId}/${slug(p.name)}` : null,
          IsOnline: p.online,
          InGame: Boolean(p.placeId),
          InStudio: false,
          IsFollowed: social.isFollowing(user.id, f.id),
          FriendshipStatus: social.isFriend(user.id, f.id) ? 3 : 0,
          IsDeleted: false,
        };
      }),
    };
  }

  function relationButtons(user, target) {
    if (user.id === target.id) return '';
    const button = (action, label, look = 'btn-control-md', extra = '') => `<li class=btn-friends><button type=button class="${look}" data-action="${action}"${extra}>${label}</button></li>`;
    const out = [];
    if (social.isFriend(user.id, target.id)) out.push(button('unfriend', 'Unfriend', 'btn-alert-md'));
    else if (social.requests(user.id).some((f) => f.id === target.id)) out.push(button('accept', 'Accept'));
    else if (social.sent(user.id).some((f) => f.id === target.id)) out.push(button('pending', 'Pending', 'btn-control-md disabled', ' disabled'));
    else out.push(button('add', 'Add Friend'));
    out.push(social.isFollowing(user.id, target.id) ? button('unfollow', 'Unfollow') : button('follow', 'Follow'));
    const p = games.presence(target.id);
    if (p.placeId) out.push(`<li class=btn-join-game><button type=button class="btn-primary-md" data-action=join data-place="${p.placeId}">Join Game</button></li>`);
    return out.join('');
  }

  function profile(req, user, target) {
    const p = games.presence(target.id);
    const friends = social.friends(target.id);
    const worn = avatars.get(target.id).assets;
    const created = games.createdBy(target.id);
    const favorites = games.favoritesOf(target.id);
    const veteran = now() - Date.parse(target.created_at) > 365 * 24 * 60 * 60 * 1000;
    const badges = [friends.length >= 20 && ['Friendship', 'icon-friendship'], veteran && ['Veteran', 'icon-veteran'], created.some((g) => g.visits >= 100) && ['Homestead', 'icon-homestead']].filter(Boolean);
    const status = p.placeId ? ['icon-game', p.name] : p.online ? ['icon-online', 'Website'] : null;
    const content = render(templates.pages.profile, {
      version,
      profileId: target.id,
      profileName: target.username,
      headshot: image('headshot', target.id, 150),
      avatarImage: image('avatar', target.id, 352),
      presence: status ? `<span class="avatar-status profile-avatar-status ${status[0]}" title="${escapeHtml(status[1])}"></span>` : '',
      friendCount: count(friends.length),
      followerCount: count(social.followers(target.id).length),
      followingCount: count(social.following(target.id).length),
      actions: relationButtons(user, target),
      status: target.status ? `"${target.status}"` : '',
      about: target.about || (target.id === user.id ? 'You have not written anything here yet.' : `${target.username} has not written anything yet.`),
      wearing: worn.map((a) => `<li class=accoutrement-item><img title="${escapeHtml(a.name)}" alt="${escapeHtml(a.name)}" class=accoutrement-image src="${www}/asset-thumbnail/image?assetId=${a.id}&amp;width=100&amp;height=100&amp;format=png"></li>`).join('') || '<li class=text-label>Nothing</li>',
      friendItems: friends.slice(0, HOME_LIMIT).map((f) => friendTile(f)).join(''),
      friendsHidden: friends.length ? '' : 'hidden',
      favoriteItems: cards(favorites),
      favoritesHidden: favorites.length ? '' : 'hidden',
      badgeItems: badges.map(([name, icon]) => `<li class="list-item badge-item asset-item"><span class=badge-link title="${name}"><span class="border asset-thumb-container ${icon}" title="${name}"></span><span class="font-header-2 text-overflow item-name">${name}</span></span></li>`).join(''),
      badgesHidden: badges.length ? '' : 'hidden',
      joined: day(Date.parse(target.created_at)),
      placeVisits: count(created.reduce((n, g) => n + g.visits, 0)),
      creationItems: created.length ? `<ul class="hlist game-cards">${cards(created)}</ul>` : `<div class="section-content-off section-content">${escapeHtml(target.username)} has no creations.</div>`,
    });
    return shell(req, user, { title: `${target.username} - Profile`, pageName: 'Profile', canonical: profileUrl(target.id), pageCss: templates.profileCss }, content);
  }

  function userSearch(req, user, params) {
    const keyword = String(params.get('keyword') ?? '').trim().slice(0, 50);
    const page = Math.max(1, Math.floor(Number(params.get('page')) || 1));
    const rows = keyword ? q.search.all(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`, SEARCH_PAGE + 1, (page - 1) * SEARCH_PAGE) : [];
    const list = rows.slice(0, SEARCH_PAGE);
    const link = (n) => `/search/users?keyword=${encodeURIComponent(keyword)}&amp;page=${n}`;
    const tiles = list.map((u) => {
      const p = games.presence(u.id);
      return `<li class="list-item avatar-card"><div class=avatar-card-container><div class=avatar-card-content><div class="avatar avatar-card-fullbody"><a href="${profileUrl(u.id)}" class=avatar-card-link><img class=avatar-card-image alt="${escapeHtml(u.username)}" src="${escapeHtml(image('avatar', u.id, 150))}"></a>${p.online ? `<span class="avatar-status ${p.placeId ? 'icon-game' : 'icon-online'}"></span>` : ''}</div><div class=avatar-card-caption><div class=text-overflow><a class="avatar-name text-overflow" href="${profileUrl(u.id)}">${escapeHtml(u.username)}</a></div><div class="avatar-card-label text-overflow">${escapeHtml(p.placeId ? p.name : p.online ? 'Website' : 'Offline')}</div></div></div></div></li>`;
    }).join('');
    const pager = page > 1 || rows.length > SEARCH_PAGE ? `<div class=pager-holder><ul class=pager><li class="pager-prev${page > 1 ? '' : ' disabled'}"><a${page > 1 ? ` href="${link(page - 1)}"` : ''}><span class=icon-left></span></a></li><li class=pager-cur><span>${page}</span></li><li class="pager-next${rows.length > SEARCH_PAGE ? '' : ' disabled'}"><a${rows.length > SEARCH_PAGE ? ` href="${link(page + 1)}"` : ''}><span class=icon-right></span></a></li></ul></div>` : '';
    const content = `<div class="row page-content"><div class=container-header><h1>${keyword ? `Player Results for ${escapeHtml(keyword)}` : 'Search Players'}</h1></div><div class=section>${list.length ? `<ul class="hlist avatar-cards">${tiles}</ul>` : `<div class="section-content-off section-content">${keyword ? 'No players found.' : 'Type a username in the search bar.'}</div>`}</div>${pager}</div>`;
    return shell(req, user, { title: 'Player Search', pageName: 'PlayerSearch', canonical: `${www}/search/users`, pageCss: templates.pages.friends.pageCss }, content);
  }

  const lowerParams = (url) => new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
  const toLogin = (res, url) => redirect(res, `/newlogin?returnUrl=${encodeURIComponent(url.pathname + url.search)}`);

  async function form(req) {
    const params = new URLSearchParams();
    const type = String(req.headers['content-type'] ?? '');
    if (type.includes('json')) {
      for (const [k, v] of Object.entries((await readBody(req)) ?? {})) params.set(k.toLowerCase(), String(v));
    } else {
      for (const [k, v] of new URLSearchParams(await readBody(req, 64 * 1024, true))) params.set(k.toLowerCase(), v);
    }
    return params;
  }

  const extraPage = (req, user, { path: where, ...page }, content) => shell(req, user, { ...page, canonical: `${www}${where}` }, content);
  const common = { page: extraPage, json, html, csrfOk, form, version };
  const extras = [
    createMemberPages({ ...common, db, now, messages, css: templates.settingsCss, token, image }),
    createCreatorPages({ ...common, places: createPlaces({ dir: path.join(config.gameDir, 'places'), games }), games, gameServers, css: templates.developCss, placeImage }),
    createMarketPages({ ...common, market: createMarket({ db, now, wardrobe }), css: templates.developCss, www, avatarOrigin: site.origin('avatar'), userById: (id) => q.user.get(id) }),
  ];
  const MEMBER_PATHS = /^\/(develop|catalog|bundles|places|my\/account|my\/messages|users\/\d+\/inventory)(\/|$)/;

  async function handle(req, res, url, user) {
    const lower = url.pathname.toLowerCase().replace(/(.)\/+$/, '$1');
    const params = lowerParams(url);
    if (MEMBER_PATHS.test(lower)) {
      if (!user) {
        if (req.method !== 'GET') return false;
        toLogin(res, url);
        return true;
      }
      for (const extra of extras) if (await extra(req, res, lower, user, params)) return true;
      return false;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const place = /^\/games\/(\d+)(?:\/.*)?$/.exec(lower) ?? (lower === '/games/refer' ? [null, params.get('placeid')] : null);
      const member = /^\/users\/(\d+)\/(profile|friends)$/.exec(lower);
      const page = place || member || ['/games', '/users/friends', '/users/profile', '/search/users', '/profile'].includes(lower);
      if (page && !user) {
        toLogin(res, url);
        return true;
      }
      if (lower === '/games') {
        html(res, 200, shell(req, user, { ...templates.pages.games, canonical: `${www}/games` }, `<script>Roblox.BundleDetector.bundleDetected=Roblox.BundleDetector.bundleDetected||function(){};</script>${render(templates.pages.games.content, { keyword: params.get('keyword') ?? '' })}`));
        return true;
      }
      if (place) {
        const g = games.game(Number(place[1]));
        if (!g) return false;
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
        html(res, 200, member[2] === 'friends' ? friendsPage(req, user, target) : profile(req, user, target));
        return true;
      }
      if (lower === '/search/users') {
        html(res, 200, userSearch(req, user, params));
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
        const start = Number(params.get('startindex')) || 0;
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
      const ok = Boolean(games.game(id));
      if (ok) games.toggleFavorite(user.id, id);
      json(res, 200, { success: ok, message: ok ? '' : 'This game is not available.' });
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
      const text = String((await form(req)).get('status') ?? '').replace(/\s+/g, ' ').trim().slice(0, 254);
      q.setStatus.run(text, user.id);
      json(res, 200, { success: true, message: text });
      return true;
    }
    return false;
  }

  return { handle, homeValues };
}
