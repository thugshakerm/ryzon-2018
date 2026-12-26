import { escapeHtml, render } from './templates.js';

const SHOWN = 20;
const KEPT = 200;

const when = (at) => {
  const d = new Date(at);
  const zone = { timeZone: 'America/Chicago' };
  return `${d.toLocaleDateString('en-US', { ...zone, month: 'short', day: 'numeric', year: 'numeric' })} | ${d.toLocaleTimeString('en-US', { ...zone, hour: 'numeric', minute: '2-digit' })}`;
};

export function createFeed({ db, now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS feed_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS feed_posts_user ON feed_posts (user_id, id);
    CREATE INDEX IF NOT EXISTS feed_posts_group ON feed_posts (group_id, id);
  `);
  const FIELDS = 'SELECT p.*, u.username, g.name AS group_name, g.emblem FROM feed_posts p JOIN users u ON u.id = p.user_id LEFT JOIN groups g ON g.id = p.group_id';
  const q = {
    add: db.prepare('INSERT INTO feed_posts (user_id, group_id, body, created_at) VALUES (?, ?, ?, ?)'),
    last: db.prepare('SELECT body FROM feed_posts WHERE user_id = ? AND group_id IS ? ORDER BY id DESC LIMIT 1'),
    trim: db.prepare('DELETE FROM feed_posts WHERE user_id = ? AND group_id IS ? AND id <= (SELECT id FROM feed_posts WHERE user_id = ? AND group_id IS ? ORDER BY id DESC LIMIT 1 OFFSET ?)'),
    find: db.prepare(`${FIELDS} WHERE p.id = ?`),
    clear: db.prepare('DELETE FROM feed_posts WHERE user_id = ? AND group_id IS NULL'),
    list: db.prepare(`${FIELDS}
      WHERE (p.group_id IS NULL AND (p.user_id = ? OR p.user_id IN (SELECT value FROM json_each(?))))
         OR p.group_id IN (SELECT value FROM json_each(?))
      ORDER BY p.id DESC LIMIT ?`),
  };
  return {
    add(userId, body, groupId = null) {
      if (!body || q.last.get(userId, groupId)?.body === body) return;
      q.add.run(userId, groupId, body, now());
      q.trim.run(userId, groupId, userId, groupId, KEPT);
    },
    find: (id) => (Number.isSafeInteger(id) ? q.find.get(id) ?? null : null),
    clear: (userId) => q.clear.run(userId),
    list: (userId, others, groupIds, limit = SHOWN) => q.list.all(userId, JSON.stringify(others), JSON.stringify(groupIds), limit),
  };
}

const DEFAULTS = [
  (games) => `<li id=gameFeed class="list-item feed-game" data-default-roblox-feed><a class=list-header href="/games"> <span class=icon-games></span> </a><div class=list-body><h2>Play Games</h2><p class=list-content>Nearly all Ryzon games are built by players like you. Here are some of our favorites:</p><ul id=FeaturedGamesContainer class=list-gallery>${games}</ul></div></li>`,
  (_, picture) => `<li class="list-item feed-creation" data-default-roblox-feed><a class=list-header href="/my/avatar"> <span class=icon-charactercustomizer></span> </a><div class=list-body><h2>Customize Your Avatar</h2><p class=list-content>Visit the <a href="/my/avatar">Avatar Editor</a> to customize your character. Shop for clothing items in the <a href="/catalog/">Catalog</a>.</p><img class=feed-sample-avatars-image src="${picture}" alt=""></div></li>`,
  () => '<li class="list-item feed-creation" data-default-roblox-feed><a class=list-header href="/develop"> <span class=icon-develop></span> </a><div class=list-body><h2>Build Something</h2><p class=list-content>Builders will enjoy playing our multiplayer building game. Professional builders will want to check out Ryzon Studio, our game development environment on your <a href="/develop">Develop page</a>.</p></div></li>',
  () => '<li class="list-item feed-social" data-default-roblox-feed><a class=list-header href="/search/users"> <span class=icon-friends></span> </a><div class=list-body><h2>Make Friends</h2><p class=list-content>Meet other players in-game and send them a friend request. If you miss your opportunity you can always send a request later by <a href="/search/users">searching</a> for their user profile.</p></div></li>',
];

export function createFeedView({ template, www, headshot, emblem, picture }) {
  const back = encodeURIComponent(`${www}/home`);
  const report = (id) => `<a href="/abusereport/Feed?id=${id}&amp;redirectUrl=${back}" class="abuse-report-modal"> <span class="icon-report"></span> </a>`;
  const post = (p) => {
    if (p.group_id) {
      return render(template, { groupId: p.group_id, groupThumbnail: emblem({ id: p.group_id, emblem: p.emblem }), groupName: p.group_name, postText: p.body, posterId: p.user_id, posterName: p.username, postedAt: when(p.created_at), postId: p.id, reportReturnUrl: back });
    }
    return `<li class="list-item"><a href="/users/${p.user_id}/profile" class="avatar avatar-headshot-md list-header"> <img src="${escapeHtml(headshot(p.user_id))}" class="avatar-card-image"> </a><div class="list-body"><p class="list-content"><a href="/users/${p.user_id}/profile" class="text-name">${escapeHtml(p.username)}</a></p><p class="feedtext linkify">"${escapeHtml(p.body)}"</p><span class="xsmall text-date-hint">${when(p.created_at)}</span> ${report(p.id)} </div></li>`;
  };
  return (posts, games) => {
    if (posts.length) return posts.map(post).join('');
    const tiles = games.slice(0, 4).map((g) => `<li class=item-place><a href="${escapeHtml(g.url)}"><img src="${escapeHtml(g.image)}" alt="${escapeHtml(g.name)}" class=default-feed-image> </a><p class="text-description text-overflow">${escapeHtml(g.name)}</p></li>`).join('');
    return DEFAULTS.map((f) => f(tiles, picture)).join('');
  };
}
