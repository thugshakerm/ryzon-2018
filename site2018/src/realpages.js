import { escapeHtml, render } from './templates.js';
import { ASSET_TYPES, PACKAGE_BASE as BUNDLE_PRODUCT } from './avatar.js';
import { slug } from './games.js';
import { TYPE_NAMES } from './market.js';

const PER_PAGE = 8;
const RESULTS = 42;
const MAX_KEYWORD = 50;
const PEOPLE = 12;

const CATEGORY = {
  0: null, 1: null, 2: [], 3: [2, 11, 12], 4: [17, 18, 'BodyParts'], 5: [19], 11: [8, 41, 42, 43, 44, 45, 46, 47], 12: ['AvatarAnimations'],
};
const SUBCATEGORY = {
  9: [8], 10: [18], 11: ['BodyParts'], 12: [11], 13: [2], 14: [12], 15: [17], 19: CATEGORY[11], 20: [41], 21: [42], 22: [43], 23: [44], 24: [45], 25: [46], 26: [47], 27: ['AvatarAnimations'],
};
const MENU = [
  [1, 'All Categories', []],
  [0, 'Featured', [[19, 'Featured Accessories'], [27, 'Featured Animations'], [10, 'Featured Faces'], [11, 'Featured Packages']]],
  [2, 'Collectibles', []],
  [3, 'Clothing', [[12, 'Shirts'], [13, 'T-Shirts'], [14, 'Pants']]],
  [4, 'Body Parts', [[15, 'Heads'], [10, 'Faces'], [11, 'Packages']]],
  [5, 'Gear', [[5, 'All Gear']]],
  [11, 'Accessories', [[9, 'Hats'], [20, 'Hair'], [21, 'Face'], [22, 'Neck'], [23, 'Shoulder'], [24, 'Front'], [25, 'Back'], [26, 'Waist']]],
  [12, 'Avatar Animations', []],
];
const SORTS = [[0, 'Relevance', false], [1, 'Most Favorited', false], [2, 'Bestselling', false], [3, 'Recently Updated', false], [4, 'Price (Low to High)', true], [5, 'Price (High to Low)', true]];
const BADGES = { 2: ['Friendship', 'friendship'], 6: ['Homestead', 'homestead'], 12: ['Veteran', 'veteran'] };
const YEAR = 365 * 24 * 60 * 60 * 1000;

const bool = (v) => (v ? 'true' : 'false');
const ids = (url, name) => {
  const out = [];
  for (const [k, v] of url.searchParams) if (k.toLowerCase().replace('[]', '') === name) out.push(...v.split(',').map(Number));
  return [...new Set(out)].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
};

export function createRealPages({ db, now, templates, site, games, social, avatars, market, settings, page, cards, friendTile, image, json, html, csrfOk, form, version, count, day, short, info }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS item_favorites (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, item_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS user_blocks (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (user_id, blocked_id)) WITHOUT ROWID;
  `);
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    people: db.prepare("SELECT id, username FROM users WHERE username LIKE ? ESCAPE '\\' ORDER BY LENGTH(username), username COLLATE NOCASE LIMIT ? OFFSET ?"),
    peopleCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\'"),
    favorite: db.prepare('INSERT OR IGNORE INTO item_favorites (user_id, item_id, created_at) VALUES (?, ?, ?)'),
    unfavorite: db.prepare('DELETE FROM item_favorites WHERE user_id = ? AND item_id = ?'),
    favorited: db.prepare('SELECT 1 FROM item_favorites WHERE user_id = ? AND item_id = ?'),
    favorites: db.prepare('SELECT COUNT(*) AS n FROM item_favorites WHERE item_id = ?'),
    block: db.prepare('INSERT OR IGNORE INTO user_blocks (user_id, blocked_id) VALUES (?, ?)'),
    unblock: db.prepare('DELETE FROM user_blocks WHERE user_id = ? AND blocked_id = ?'),
    favoritesOf: db.prepare('SELECT item_id AS id FROM item_favorites WHERE user_id = ? ORDER BY created_at DESC, item_id'),
    blocked: db.prepare('SELECT 1 FROM user_blocks WHERE user_id = ? AND blocked_id = ?'),
  };
  const www = site.origin('www');
  const picture = (i, size) => `${www}/${i.kind === 'bundle' ? 'bundle-thumbnail/image?bundleId' : 'asset-thumbnail/image?assetId'}=${i.id}&width=${size}&height=${size}&format=png`;
  const link = (i) => `${www}/${i.kind === 'bundle' ? 'bundles' : 'catalog'}/${i.id}/${slug(i.name)}`;
  const productId = (i) => (i.kind === 'bundle' ? BUNDLE_PRODUCT + i.id : i.id);
  const byProduct = (id) => (id > BUNDLE_PRODUCT ? market.find('bundle', id - BUNDLE_PRODUCT) : market.find('asset', id));
  const profileUrl = (id) => `${www}/users/${id}/profile`;
  const pattern = (word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`;
  const blockedEither = (a, b) => Boolean(q.blocked.get(a, b) || q.blocked.get(b, a));

  function profile(req, user, target) {
    const t = templates.pages.profile;
    const own = user.id === target.id;
    const friends = social.friends(target.id);
    const friend = social.isFriend(user.id, target.id);
    const incoming = social.requests(user.id).some((f) => f.id === target.id);
    const sent = social.sent(user.id).some((f) => f.id === target.id);
    const playing = games.presence(target.id).placeId;
    const worn = avatars.get(target.id).assets;
    const created = games.createdBy(target.id);
    const favorites = games.favoritesOf(target.id);
    const earned = [friends.length >= 20 && 2, created.some((g) => g.visits >= 100) && 6, now() - Date.parse(target.created_at) > YEAR && 12].filter(Boolean);
    const pages = [];
    for (let i = 0; i < Math.max(1, worn.length); i += PER_PAGE) {
      pages.push(`<ul class=accoutrement-items-container>${worn.slice(i, i + PER_PAGE).map((a) => render(t.wornItem, { itemUrl: link({ kind: 'asset', ...a }), itemName: a.name, itemImage: picture({ kind: 'asset', id: a.id }, 100) })).join('')}</ul>`);
    }
    const slides = created.map((g, i) => render(t.slideItem, {
      index: i, position: i + 1, active: i ? '' : ' active', placeId: g.id, gameImage: `${www}/asset-thumbnail/image?assetId=${g.id}&width=420&height=420&format=png`,
      gameName: g.name, gameDescription: g.description, playing: count(g.players), visits: short(g.visits),
    })).join('');
    const grid = created.map((g, i) => `<div class=game-container data-index=${i} ng-class="{'shown': ${i} < visibleItems}">${cards([g])}</div>`).join('');
    const section = friends.length
      ? `<div class="section home-friends"><div class=container-header><h3>Friends (${count(friends.length)})</h3><a href=${www}/users/${target.id}/friends class="btn-secondary-xs btn-fixed-width btn-more">See All</a></div><div class=section-content><ul class="hlist friend-list">${friends.slice(0, 9).map((f) => friendTile(f)).join('')}</ul></div></div>` : '';
    const liked = favorites.length
      ? `<div class="container-list favorite-games-container"><div class=container-header><h3>Favorite Games</h3><a href="${www}/users/${target.id}/favorites#!/places" class="btn-secondary-xs btn-fixed-width btn-more">See All</a></div><ul class="hlist game-cards">${cards(favorites.slice(0, 6))}</ul></div>` : '';
    const content = render(t.content, {
      profileId: target.id, profileName: target.username, pastNames: '', pastNamesJson: '""',
      friendCount: friends.length, followerCount: social.followers(target.id).length, followingCount: social.following(target.id).length,
      requestId: incoming ? target.id : 0, areFriends: bool(friend), requestIncoming: bool(incoming), requestSent: bool(sent),
      mayInvite: bool(!own && !friend && !incoming && !sent), mayFollow: bool(!own), isFollowing: bool(social.isFollowing(user.id, target.id)),
      canMessage: bool(!own && settings.canMessage(user.id, target.id)), canJoin: bool(!own && playing), mayBlock: bool(!own), showMore: 'true', isBlocked: bool(q.blocked.get(user.id, target.id)),
      isOwn: bool(own), statusUrl: '/home/updatestatus', statusText: target.status ?? '', playingPlaceId: playing || 0,
      headshot: image('headshot', target.id, 150), avatarImage: image('avatar', target.id, 352),
      about: target.about ?? '', wornCount: worn.length, wornPages: pages.join(''), friends: section + liked,
      badges: earned.length ? render(t.badges, { badgeItems: earned.map((id) => render(t.badgeItem, { badgeId: id, badgeName: BADGES[id][0], badgeIcon: BADGES[id][1] })).join('') }) : '',
      joined: day(Date.parse(target.created_at)), placeVisits: count(created.reduce((n, g) => n + g.visits, 0)),
      creations: created.length ? render(t.creations, { gridItems: grid, gameCount: created.length, slides }) : `<div class="section-content-off">${escapeHtml(target.username)} has no creations.</div>`,
    });
    return page(req, user, { ...t, title: `${target.username} - Profile`, path: `/users/${target.id}/profile` }, content);
  }

  function priceBox(owned, offSale) {
    if (offSale && !owned) return '<div class="clearfix price-container"><div class="price-container-text"><div class="item-first-line">This item is not currently for sale.</div><div class="price-info"></div></div><div class="action-button"><button type="button" class="btn-fixed-width-lg btn-primary-lg" disabled>Buy</button></div></div>';
    if (!owned) return '<div class="clearfix price-container"><div class="price-container-text"><div class="text-label field-label price-label">Price</div><div class="price-info"><span class="text-robux-lg">Free</span></div></div><div class="action-button"><button type="button" class="btn-fixed-width-lg btn-primary-lg PurchaseButton" data-button-type="main" data-button-action="get">Get</button></div></div>';
    return '<div class="clearfix price-container"><div class="price-container-text"><div class="item-first-line">Item Owned</div></div><div class="action-button"><a href="/my/avatar" class="btn-fixed-width-lg btn-control-lg">Edit Avatar</a></div></div>';
  }

  async function lookup(kind, id) {
    const known = market.find(kind, id);
    if (known || kind === 'bundle') return known;
    const found = await info.asset(id);
    return found && ASSET_TYPES[found.type] ? { kind, id, name: found.name, type: found.type, typeName: TYPE_NAMES[found.type] ?? ASSET_TYPES[found.type].replace(/([a-z])([A-Z])/g, '$1 $2'), offSale: true } : null;
  }

  async function detail(req, user, item) {
    const bundle = item.kind === 'bundle';
    const t = templates.pages[bundle ? 'bundle' : 'item'];
    const owned = market.owns(user.id, item);
    const wearing = new Set(avatars.get(user.id).assets.map((a) => a.id));
    const parts = bundle ? ((await info.bundle(item.id))?.items ?? []).map((a) => ({ kind: 'asset', ...a, typeName: TYPE_NAMES[a.type] ?? ASSET_TYPES[a.type] })) : [];
    const total = q.favorites.get(item.id).n;
    const avatar = site.origin('avatar');
    const menu = owned
      ? `<div class=item-context-menu><a class=rbx-menu-item data-toggle=popover data-bind=item-context-menu data-original-title="" title="" data-viewport=.top-section><span class=icon-more></span></a><div class=rbx-popover-content data-toggle=item-context-menu><ul class=dropdown-menu role=menu><li><a href=# class=delete-item data-delete-url="/${bundle ? 'bundles' : 'catalog'}/${item.id}/delete"><div>Delete from Inventory</div></a></li></ul></div></div><script src=/pages/item.js?v=${version} defer></script>` : '';
    const content = render(t.content, {
      itemId: item.id, itemName: item.name, assetType: bundle ? 'Bundle' : item.typeName, assetTypeId: item.type, productId: productId(item), price: 0,
      creatorName: 'ROBLOX', creatorId: 1, creatorUrl: profileUrl(1), userId: user.id, currentTime: new Date(now()).toISOString(), signedOut: 'False', balance: user.robux,
      wearUrl: `${avatar}/v1/avatar/${bundle ? 'bundles' : 'assets'}/${item.id}/wear`, removeUrl: `${avatar}/v1/avatar/assets/${item.id}/remove`,
      itemUrl: link(item), itemImage: picture(item, 420), thumbnailUrl: picture(item, 420), threeDeeUrl: '', menuShown: owned ? ' menu-shown' : '', menu,
      equipped: (bundle ? parts.length > 0 && parts.every((p) => wearing.has(p.id)) : wearing.has(item.id)) ? ' equipped' : '',
      priceBox: priceBox(owned, item.offSale), itemDescription: item.description ?? '', typeName: item.typeName, favorites: total, favoritesText: short(total),
      favorited: q.favorited.get(user.id, item.id) ? 'favorited' : '',
      parts: parts.map((p) => render(templates.pages.bundle.part, { itemUrl: link(p), itemImage: picture(p, 110), itemName: p.name, typeName: p.typeName })).join(''),
    });
    return page(req, user, { ...t, title: item.name, path: link(item).slice(www.length) }, content);
  }

  const listed = (item) => ({
    Name: item.name, AbsoluteUrl: link(item), Thumbnail: { Final: true, Url: picture(item, 150), RetryUrl: null }, Price: 0, BestPrice: null, NoPriceText: 'Free', HasSecondaryInfo: false, Remaining: null,
    Creator: { Name: 'ROBLOX', CreatorProfileLink: profileUrl(1) }, AssetStatusIcon: null, AssetRestrictionIcon: null, IsFree: true,
  });

  function catalogItems(params) {
    const category = Number(params.get('category')) || 0;
    const subcategory = Number(params.get('subcategory')) || 0;
    const wanted = SUBCATEGORY[subcategory] ?? (category in CATEGORY ? CATEGORY[category] : null);
    const keyword = String(params.get('keyword') ?? '').trim().slice(0, MAX_KEYWORD);
    const current = Math.max(1, Math.floor(Number(params.get('pagenumber')) || 1));
    const creator = String(params.get('creatorname') ?? '').trim();
    const creatorId = Number(params.get('creatorid')) || 0;
    const mine = !(creator || creatorId) || creator.toLowerCase() === 'roblox' || creatorId === 1;
    let list = mine ? market.all({ keyword, filter: wanted }) : [];
    if (Number(params.get('sorttype')) === 1) {
      const n = new Map(list.map((i) => [i, i.kind === 'asset' ? q.favorites.get(i.id).n : 0]));
      list = [...list].sort((a, b) => n.get(b) - n.get(a));
    }
    if (Number(params.get('pxmin')) > 0) list = [];
    return {
      Items: list.slice((current - 1) * RESULTS, current * RESULTS).map(listed), TotalResults: list.length, ResultsPerPage: RESULTS, PageNumber: current, PageHash: '', Keyword: keyword,
      IsAlternateResult: false, IsCreatorAGroup: false, IsValidCreatorName: true, CreatorName: creator,
    };
  }

  const searchOptions = {
    RobloxUserId: 1, RobloxUserName: 'ROBLOX', DefaultCurrencyId: 0, FreeFilterId: 5, CustomRobuxFilterId: 3, RobuxFilterId: 1, DefaultCategoryId: 0, AllCategoriesId: 1, DefaultCreatorId: 0,
    GearCategoryId: 5, DefaultGearSubcategoryId: 5, DefaultSortTypeId: 0, DefaultSortAggregationId: 3, CategoriesWithCreatorFilters: '1,3,4,5,11', AddGearImageUrl: '',
    PriceFilters: [{ Data: '0', Description: 'Any Price', ExcludePriceSorts: false }, { Data: '5', Description: 'Free', ExcludePriceSorts: true }],
    Categories: MENU.map(([Data, Description, subs]) => ({ Category: { Data: String(Data), Description, SecondarySortOrder: 0 }, Subcategories: subs.length ? subs.map(([id, name]) => ({ Data: String(id), Description: name })) : null })),
    CreatorFilters: [{ Data: '0', Description: 'All Creators', IsSelected: true }, { Data: '1', Description: 'ROBLOX', IsSelected: false }],
    Genres: null,
    SortMenus: [{ Sorts: SORTS.map(([Data, Description, IsPriceRelated]) => ({ Data: String(Data), Description, IsPriceRelated, HasSubMenu: false })) }, { Sorts: [] }],
  };

  function relationships(user, list) {
    const names = (id) => (social.isFriend(user.id, id) ? 'Friends' : social.requests(user.id).some((f) => f.id === id) ? 'PendingOnCurrentUser' : social.sent(user.id).some((f) => f.id === id) ? 'PendingOnOtherUser' : 'NoFriendship');
    return {
      PlayerPresences: list.map((id) => {
        const p = games.presence(id);
        return { UserId: id, IsOnline: Boolean(p.online), InGame: Boolean(p.placeId), InStudio: false, LastLocation: p.placeId ? p.name : p.online ? 'Website' : 'Offline', AbsolutePlaceUrl: p.placeId ? `${www}/games/${p.placeId}/${slug(p.name)}` : null, AllowedToFollowInGame: Boolean(p.placeId), FollowToGameScript: p.placeId ? `Roblox.GameLauncher.followPlayerIntoGame(${id})` : '' };
      }),
      PlayerRelationships: list.map((id) => ({ UserId: id, FriendshipStatus: names(id), IsFollowed: social.isFollowing(user.id, id) })),
    };
  }

  const peopleMeta = (user, keyword) => ({
    Keyword: keyword, KeywordMinLength: 3, MaxRows: PEOPLE, CurrentUserId: user.id, InApp: false, InAndroidApp: false, IniOSApp: false, IsPhone: false, IsTablet: false, IsGuest: false, IsChatDisabledByPrivacySetting: false,
    FriendshipStatusValues: ['NoFriendship', 'PendingOnOtherUser', 'PendingOnCurrentUser', 'Friends'],
    Links: { Search: '/search/users/results', RelationAndPresence: '/search/users/relationships', Presence: '/search/users/presence', Friendship: '/search/users/relationships', Avatars: '/search/users/avatar', AddFriend: '/api/friends/sendfriendrequest', AcceptFriendRequest: '/api/friends/acceptfriendrequest' },
  });

  function people(params) {
    const keyword = String(params.get('keyword') ?? '').trim().slice(0, MAX_KEYWORD);
    const start = Math.max(0, Math.floor(Number(params.get('startindex')) || 0));
    const rows = Math.min(100, Math.max(1, Math.floor(Number(params.get('maxrows')) || PEOPLE)));
    const like = pattern(keyword);
    const found = keyword.length >= 3;
    return {
      Keyword: keyword, StartIndex: start, MaxRows: rows, TotalResults: found ? q.peopleCount.get(like).n : 0,
      UserSearchResults: found ? q.people.all(like, rows, start).map((u) => ({ UserId: u.id, Name: u.username, UserProfilePageUrl: profileUrl(u.id), PreviousUserNamesCsv: '', PrimaryGroup: '', PrimaryGroupUrl: '', IsOnline: Boolean(games.presence(u.id).online), LastLocation: '' })) : [],
    };
  }

  const card = (i) => ({ AssetSeoUrl: link(i), Name: i.name, Thumbnail: { Final: true, Url: picture(i, 110), RetryUrl: null }, AssetRestrictionIcon: null });

  async function get(req, res, url, lower, params, user) {
    const member = /^\/users\/(\d+)\/profile$/.exec(lower);
    if (member) {
      const target = q.user.get(Number(member[1]));
      return target ? (html(res, 200, profile(req, user, target)), true) : false;
    }
    const item = /^\/(catalog|bundles)\/(\d+)(?:\/.*)?$/.exec(lower);
    if (item) {
      const found = await lookup(item[1] === 'bundles' ? 'bundle' : 'asset', Number(item[2]));
      return found ? (html(res, 200, await detail(req, user, found)), true) : false;
    }
    if (lower === '/catalog' || lower === '/catalog/browse.aspx') {
      const t = templates.pages.catalog;
      html(res, 200, page(req, user, { ...t, title: 'Catalog', path: '/catalog' }, render(t.content, { splash: 'False' })));
      return true;
    }
    if (lower === '/search/users' || lower === '/search/groups') {
      const t = templates.pages[lower === '/search/users' ? 'usersearch' : 'groupsearch'];
      html(res, 200, page(req, user, { ...t, title: lower === '/search/users' ? 'Search Players' : 'Group Search', path: lower }, render(t.content, {})));
      return true;
    }
    const answers = {
      '/catalog/meta-data': () => ({ BuyRobuxUrl: `${www}/upgrades/robux`, CatalogUrl: `${www}/catalog/`, NumberOfSplashResultsToDisplay: 5, IsPhone: false }),
      '/catalog/search-options': () => searchOptions,
      '/catalog/items': () => catalogItems(params),
      '/search/users/metadata': () => peopleMeta(user, String(params.get('keyword') ?? '').slice(0, MAX_KEYWORD)),
      '/search/users/results': () => people(params),
      '/search/users/relationships': () => relationships(user, ids(url, 'userids')),
      '/search/users/presence': () => ({ PlayerPresences: relationships(user, ids(url, 'userids')).PlayerPresences }),
      '/search/users/avatar': () => ({ PlayerAvatars: ids(url, 'userids').filter((id) => q.user.get(id)).map((id) => ({ UserId: id, Thumbnail: { Final: true, Url: image(params.get('isheadshot') === 'true' ? 'headshot' : 'avatar', id, 150), RetryUrl: null } })) }),
      '/search/groups/list-json': () => {
        const keyword = String(params.get('keyword') ?? '').trim().slice(0, MAX_KEYWORD);
        return { Keyword: keyword, TotalResults: 0, IsResultEmpty: true, IsKeywordTooShort: keyword.length < 2, SearchKeywordMinLength: 2, GroupSearchResults: [] };
      },
      '/users/profile/playerassets-json': () => {
        const type = Number(params.get('assettypeid'));
        const id = Number(params.get('userid'));
        const list = market.inventory(id).filter((i) => i.type === type);
        return { Title: { 10: 'Models', 11: 'Clothing', 21: 'Player Badges' }[type] ?? 'Items', Assets: list.slice(0, 6).map(card), AssetTypeInventoryUrl: `${www}/users/${id}/inventory`, IsSeeAllHeaderButtonVisible: list.length > 6 };
      },
      '/users/profile/playergroups-json': () => ({ Groups: [] }),
      '/users/profile/robloxcollections-json': () => ({ CollectionsItems: market.inventory(Number(params.get('userid'))).slice(0, 6).map(card) }),
      '/users/profile/profileheader-json': () => ({ CanMessage: Number(params.get('userid')) !== user.id }),
    };
    if (!answers[lower]) return false;
    json(res, 200, answers[lower]());
    return true;
  }

  async function post(req, res, url, lower, params, user) {
    const remove = /^\/(catalog|bundles)\/(\d+)\/delete$/.exec(lower);
    if (remove) {
      const item = market.find(remove[1] === 'bundles' ? 'bundle' : 'asset', Number(remove[2]));
      if (!item) return false;
      if (!csrfOk(req, res)) return true;
      market.remove(user.id, item);
      json(res, 200, { success: true });
      return true;
    }
    if (lower === '/api/item.ashx' && params.get('rqtype') === 'purchase') {
      if (!csrfOk(req, res)) return true;
      const item = byProduct(Number(params.get('productid')));
      const failed = (title, errorMsg) => json(res, 200, { statusCode: 500, showDivID: 'TransactionFailureView', title, errorMsg });
      if (!item) failed('Error', 'This item is not available.');
      else if (Number(params.get('expectedprice')) !== 0) json(res, 200, { statusCode: 500, showDivID: 'PriceChangedView', title: 'Item Price Has Changed', expectedPrice: Number(params.get('expectedprice')), currentPrice: 0, currentCurrency: 1, balanceAfterSale: user.robux });
      else if (market.owns(user.id, item)) failed('Item Owned', 'You already own this item.');
      else {
        market.add(user.id, item);
        json(res, 200, { statusCode: 200, Price: 0, AssetID: item.id, AssetName: item.name, AssetType: item.typeName, AssetIsWearable: true, SellerName: 'ROBLOX', TransactionVerb: 'bought', IsMultiPrivateSale: false });
      }
      return true;
    }
    if (lower === '/userblock/blockuser' || lower === '/userblock/unblockuser') {
      if (!csrfOk(req, res)) return true;
      const id = Number((await form(req)).get('blockeeid'));
      const ok = Number.isSafeInteger(id) && id !== user.id && Boolean(q.user.get(id));
      if (ok) {
        if (lower.endsWith('/unblockuser')) q.unblock.run(user.id, id);
        else {
          q.block.run(user.id, id);
          social.unfriend(user.id, id);
        }
      }
      json(res, 200, { success: ok });
      return true;
    }
    return false;
  }

  return {
    get,
    post,
    blockedEither,
    catalogItems,
    favoritesOf: (userId) => q.favoritesOf.all(userId).map((r) => r.id),
    toggleFavorite(userId, id) {
      if (!market.find('asset', id)) return false;
      if (!q.unfavorite.run(userId, id).changes) q.favorite.run(userId, id, now());
      return true;
    },
    recommendations(assetTypeId, contextId, n) {
      const list = market.all({ filter: [assetTypeId] }).filter((i) => i.id !== contextId);
      const from = list.length ? contextId % list.length : 0;
      return { data: [...list.slice(from), ...list.slice(0, from)].slice(0, n).map((i) => ({ Item: { Name: i.name, AbsoluteUrl: link(i), Price: 0 }, Creator: { Name: 'ROBLOX', CreatorProfileLink: profileUrl(1) }, Product: { NoPriceText: 'Free', IsFree: true }, Thumbnail: { Final: true, Url: picture(i, 150), RetryUrl: null }, AssetRestrictionIcon: null })) };
    },
    names: { link, picture, profileUrl },
  };
}
