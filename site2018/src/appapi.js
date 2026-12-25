const HOUR = 3600;
const MAX_ROWS = 100;
export const GAME_PICTURES = 1950000000;
const SORTS = [
  { token: 'popular', name: 'Popular', displayName: 'Popular', sort: 1, context: ['GamesDefaultSorts', 'GamesAllSorts', 'ChatSorts'] },
  { token: 'top-rated', name: 'TopRated', displayName: 'Top Rated', sort: 11, context: ['GamesDefaultSorts', 'GamesAllSorts', 'ChatSorts'] },
  { token: 'top-favorite', name: 'TopFavorite', displayName: 'Top Favorite', sort: 16, context: ['GamesDefaultSorts', 'GamesAllSorts'] },
  { token: 'my-recent', name: 'MyRecent', displayName: 'My Recent', sort: 6, context: ['HomeSorts', 'GamesAllSorts', 'ChatSorts'] },
  { token: 'my-favorite', name: 'MyFavorite', displayName: 'My Favorite', sort: 5, context: ['HomeSorts', 'GamesAllSorts', 'ChatSorts'] },
  { token: 'friend-activity', name: 'FriendActivity', displayName: 'Friend Activity', friends: true, context: ['HomeSorts', 'GamesAllSorts', 'ChatSorts'] },
];

export function createAppApi({ games, social, chat, image, json, csrfOk, readBody }) {
  const fail = (res, status, code, message) => json(res, status, { errors: [{ code, message }] });
  const iso = (ms) => new Date(ms).toISOString();
  const card = (g) => ({
    creatorId: g.groupId || g.creatorId, creatorName: g.creatorName, creatorType: g.groupId ? 'Group' : 'User', totalUpVotes: g.up, totalDownVotes: g.down,
    universeId: g.id, name: g.name, placeId: g.id, playerCount: g.players, imageToken: `T_${g.id}`, isSponsored: false, nativeAdData: '', price: null, analyticsIdentifier: null,
  });
  const detail = (g) => ({
    id: g.id, rootPlaceId: g.id, name: g.name, description: g.description, creator: { id: g.groupId || g.creatorId, name: g.creatorName, type: g.groupId ? 'Group' : 'User' },
    price: null, isExperimental: false, allowedGearGenres: ['All'], allowedGearCategories: [], playing: g.players, visits: g.visits, maxPlayers: g.maxPlayers ?? 30,
    created: iso(g.created), updated: iso(g.updated), studioAccessToApisAllowed: false, universeAvatarType: 'PlayerChoice', genre: 'All',
  });

  function friendGames(userId) {
    const counts = new Map();
    for (const f of social.friends(userId)) {
      const at = games.presence(f.id).placeId;
      if (at) counts.set(at, (counts.get(at) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => games.game(id)).filter(Boolean);
  }

  function sorted(userId, sort, start, count) {
    if (sort.friends) {
      const found = friendGames(userId);
      return { games: found.slice(start, start + count), more: found.length > start + count };
    }
    const found = games.list({ sort: sort.sort, start, count, userId });
    return { games: found.games, more: found.total > found.next };
  }

  function sorts(res, user, context) {
    const wanted = SORTS.filter((s) => s.context.some((c) => c.toLowerCase() === context.toLowerCase())).filter((s) => sorted(user.id, s, 0, 1).games.length > 0);
    return json(res, 200, {
      sorts: wanted.map((s, i) => ({
        token: s.token, name: s.name, displayName: s.displayName, gameSetTypeId: i + 1, gameSetTargetId: null, timeOptionsAvailable: false, genreOptionsAvailable: false,
        numberOfRows: 1, numberOfGames: 0, isDefaultSort: s.context.includes('GamesDefaultSorts'), contextUniverseId: null, contextCountryRegionId: null, tokenExpiryInSeconds: HOUR,
      })),
      timeFilters: [], genreFilters: [], gameFilters: [], pageContext: { pageId: context, isSeeAllPage: false }, gameSortStyle: null,
    });
  }

  function gamesList(res, user, params) {
    const value = (name) => params.get(name) ?? params.get(`model.${name}`) ?? '';
    const start = Math.max(0, Number.parseInt(value('startrows'), 10) || 0);
    const count = Math.min(MAX_ROWS, Math.max(1, Number.parseInt(value('maxrows'), 10) || 40));
    const keyword = value('keyword').slice(0, 100);
    let found;
    if (keyword) {
      const r = games.list({ sort: 1, keyword, start, count, userId: user.id });
      found = { games: r.games, more: r.total > r.next };
    } else {
      const sort = SORTS.find((s) => s.token === value('sorttoken'));
      if (!sort) return fail(res, 400, 6, 'Invalid sort token.');
      found = sorted(user.id, sort, start, count);
    }
    return json(res, 200, { games: found.games.map(card), suggestedKeyword: null, correctedKeyword: null, filteredKeyword: null, hasMoreRows: found.more, nextPageExclusiveStartId: null, featuredSearchUniverseId: null, emphasis: false });
  }

  async function change(req, res, user, g, what) {
    if (!csrfOk(req, res)) return undefined;
    const asked = await readBody(req);
    if (!asked || typeof asked !== 'object') return fail(res, 400, 0, 'BadRequest');
    if (what === 'favorites') {
      if (typeof asked.isFavorited !== 'boolean') return fail(res, 400, 0, 'BadRequest');
      if (games.isFavorite(user.id, g.id) !== asked.isFavorited) games.toggleFavorite(user.id, g.id);
      return json(res, 200, {});
    }
    if (asked.vote !== null && typeof asked.vote !== 'boolean') return fail(res, 400, 0, 'BadRequest');
    if (!games.hasPlayed(user.id, g.id)) return fail(res, 403, 6, 'The user must play the game before they can vote.');
    games.vote(user.id, g.id, asked.vote);
    return json(res, 200, {});
  }

  function gamesHost(req, res, p, params, url, user) {
    const ids = () => [...url.searchParams].filter(([k]) => /^(universe|place)ids(\[\d*\])?$/i.test(k)).flatMap(([, v]) => v.split(',')).slice(0, MAX_ROWS).map(Number);
    const one = /^\/v1\/games\/(\d+)\/(votes|votes\/user|user-votes|favorites|media|social-links\/list)$/.exec(p);
    if (one) {
      const g = games.game(Number(one[1]));
      if (!g) return fail(res, 404, 1, 'The requested universe does not exist.');
      const what = one[2];
      if (req.method === 'POST' && what === 'favorites') return change(req, res, user, g, what);
      if (req.method === 'PATCH' && what === 'user-votes') return change(req, res, user, g, what);
      if (req.method !== 'GET') return false;
      if (what === 'votes') return json(res, 200, { id: g.id, upVotes: g.up, downVotes: g.down });
      if (what === 'votes/user') {
        const canVote = games.hasPlayed(user.id, g.id);
        return json(res, 200, { canVote, userVote: games.userVote(user.id, g.id), reasonForNotVoteable: canVote ? '' : 'PlayGame' });
      }
      if (what === 'favorites') return json(res, 200, { isFavorited: games.isFavorite(user.id, g.id) });
      if (what === 'media') return json(res, 200, { data: [{ id: g.id, assetTypeId: 1, imageId: GAME_PICTURES + g.id, videoHash: null, videoTitle: null, approved: true }] });
      if (what === 'social-links/list') return json(res, 200, { data: [] });
      return false;
    }
    if (req.method !== 'GET') return false;
    if (p === '/v1/games/sorts') return sorts(res, user, params.get('gamesortscontext') ?? 'GamesDefaultSorts');
    if (p === '/v1/games/all-sorts') return sorts(res, user, 'GamesAllSorts');
    if (/^\/v1\/games\/all-(game|genre|time)-filters$/.test(p)) return json(res, 200, []);
    if (p === '/v1/games/list') return gamesList(res, user, params);
    if (p === '/v1/games/game-thumbnails') {
      const side = (name) => Math.min(768, Math.max(16, Number.parseInt(params.get(name), 10) || 150));
      const tokens = url.searchParams.getAll('imageTokens').slice(0, MAX_ROWS).map((t) => Number(/^T_(\d+)$/.exec(t)?.[1]));
      return json(res, 200, tokens.map((id) => games.game(id)).filter(Boolean).map((g) => ({ final: true, url: image(g.id, side('width'), side('height')), retryToken: null, universeId: g.id, placeId: g.id })));
    }
    if (p === '/v1/games') return json(res, 200, { data: ids().map((id) => games.game(id)).filter(Boolean).map(detail) });
    if (p === '/v1/games/multiget-playability-status') return json(res, 200, ids().map((id) => games.game(id)).filter(Boolean).map((g) => ({ playabilityStatus: 'Playable', isPlayable: true, universeId: g.id })));
    if (p === '/v1/games/games-product-info') return json(res, 200, { data: ids().map((id) => games.game(id)).filter(Boolean).map((g) => ({ universeId: g.id, isForSale: false, productId: 0, price: 0, sellerId: 0 })) });
    const similar = /^\/v1\/games\/recommendations\/game\/(\d+)$/.exec(p);
    if (similar) {
      const count = Math.min(MAX_ROWS, Math.max(1, Number.parseInt(params.get('maxrows'), 10) || 6));
      const found = games.list({ sort: 1, count: count + 1, userId: user.id }).games.filter((g) => g.id !== Number(similar[1])).slice(0, count);
      return json(res, 200, { games: found.map(card), nextPaginationKey: null });
    }
    return false;
  }

  return function handle(req, res, sub, url, user) {
    const p = url.pathname.toLowerCase().replace(/^\/+/, '/').replace(/(.)\/$/, '$1');
    const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
    if (!user) return false;
    if (sub === 'games') return gamesHost(req, res, p, params, url, user);
    if (sub === 'chat' && req.method === 'GET' && p === '/v2/chat-settings') return json(res, 200, { chatEnabled: chat.enabled(user.id), isActiveChatUser: true });
    if (sub === 'api' && req.method === 'GET' && p === '/alerts/alert-info') return json(res, 200, { IsVisible: false, Text: '', LinkText: '', LinkUrl: '' });
    if (sub === 'www' && req.method === 'GET' && p === '/sponsoredpage/list-json') return json(res, 200, []);
    const follow = sub === 'followings' && req.method === 'GET' && /^\/v1\/users\/(\d+)\/universes\/(\d+)\/status$/.exec(p);
    if (follow) return json(res, 200, { UniverseId: Number(follow[2]), UserId: user.id, CanFollow: false, IsFollowing: false, FollowingCountByType: 0, FollowingLimitByType: 0 });
    return false;
  };
}
