import { cleaned } from './text.js';
import { wholeFrom } from './numbers.js';

export const THREADS_PER_PAGE = 25;
export const POSTS_PER_PAGE = 25;
export const SUBJECT_MAX = 60;
export const BODY_MAX = 20000;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const GAP = 15 * 1000;
const PER_HOUR = 60;
const POPULAR_REPLIES = 25;
const POPULAR_VIEWS = 500;
const SEARCH_WORDS = 10;

export const FORUM_GROUPS = [
  { id: 1, name: 'Ryzon', forums: [
    { id: 65, name: 'Ryzon News & Discussion', about: 'Discuss official Ryzon news.' },
    { id: 14, name: 'Help (Technical Support and Account Issues)', about: 'Seeking account or technical help? Post your questions here.' },
    { id: 21, name: 'Suggestions & Ideas', about: 'Do you have a suggestion and ideas for Ryzon? Share your feedback here.' },
  ] },
  { id: 8, name: 'Club Houses', forums: [
    { id: 13, name: 'Ryzon Talk', about: 'A popular hangout where Ryzonians talk about various topics.' },
    { id: 18, name: 'Off Topic', about: 'When no other forum makes sense for your post, Off Topic will help it make even less sense.' },
    { id: 32, name: 'Clans & Guilds', about: 'Talk about what’s going on in your Clans, Groups, Companies, and Guilds, and about the Groups feature in general.' },
    { id: 35, name: "Let's Make a Deal", about: 'A fast paced community dedicated to mastering the Limited Trades and Sales market.' },
  ] },
  { id: 9, name: 'Game Creation and Development', forums: [
    { id: 62, name: 'Game Marketing', about: 'This is where you show off your awesome creations, talk about how to advertise your game or share your marketing and sale tactics.' },
    { id: 40, name: 'Game Design', about: 'This is the forum to get help, talk about future Ryzon game ideas, or gather an awesome building team.' },
    { id: 33, name: 'Scripters', about: 'This is the place for discussion about scripting. Anything about scripting that is not a help request or topic belongs here.' },
  ] },
  { id: 6, name: 'Entertainment', forums: [
    { id: 42, name: 'Video Game Central', about: 'Talk about your favorite video and computer games outside of Ryzon, with other fanatical video gamers!' },
    { id: 52, name: 'Video Creations with Ryzon', about: 'This forum is for your sweet game play footage or that awesome viral video you saw on YouTube. Also to talk about your favorite Twitch streamers.' },
    { id: 26, name: 'Ro-Sports', about: 'For the many leagues of Ryzon sports, real life sports fans.' },
    { id: 24, name: 'Pop-Culture (Music/Books/Movies/TV)', about: 'Come here to find what Ryzonians think is a must read, see or hear.' },
    { id: 23, name: 'Role-Playing', about: 'The forum for story telling and imagination. Start a role-playing thread here involving your fictional characters, or role-play out a scenario with other players.' },
  ] },
].map((g) => ({ ...g, forums: g.forums.map((f) => ({ ...f, group: g.id })) }));

const FORUMS = new Map(FORUM_GROUPS.flatMap((g) => g.forums.map((f) => [f.id, f])));
const tidy = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

export function createForums({ db, now, filter = (text) => text }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS forum_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS forum_threads (
      id INTEGER PRIMARY KEY,
      forum_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_post_id INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      last_user_id INTEGER NOT NULL,
      replies INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS forum_reads (user_id INTEGER NOT NULL, thread_id INTEGER NOT NULL, post_id INTEGER NOT NULL, PRIMARY KEY (user_id, thread_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS forum_marks (user_id INTEGER NOT NULL, forum_id INTEGER NOT NULL, post_id INTEGER NOT NULL, PRIMARY KEY (user_id, forum_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS forum_tracks (user_id INTEGER NOT NULL, thread_id INTEGER NOT NULL, PRIMARY KEY (user_id, thread_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS forum_posts_thread ON forum_posts (thread_id, id);
    CREATE INDEX IF NOT EXISTS forum_posts_user ON forum_posts (user_id, id);
    CREATE INDEX IF NOT EXISTS forum_threads_list ON forum_threads (forum_id, pinned, last_post_id);
  `);
  const COLUMNS = `t.*, u.username AS author, COALESCE(l.username, '') AS lastUser,
    (SELECT MAX(COALESCE((SELECT post_id FROM forum_reads WHERE user_id = :me AND thread_id = t.id), 0), COALESCE((SELECT post_id FROM forum_marks WHERE user_id = :me AND forum_id = t.forum_id), 0))) >= t.last_post_id AS seen
    FROM forum_threads t JOIN users u ON u.id = t.user_id LEFT JOIN users l ON l.id = t.last_user_id`;
  const q = {
    counts: db.prepare('SELECT COUNT(*) AS threads, COALESCE(SUM(replies + 1), 0) AS posts FROM forum_threads WHERE forum_id = ?'),
    last: db.prepare("SELECT t.id, t.last_post_id AS postId, t.last_at AS at, COALESCE(u.username, '') AS username FROM forum_threads t LEFT JOIN users u ON u.id = t.last_user_id WHERE t.forum_id = ? ORDER BY t.last_post_id DESC LIMIT 1"),
    total: db.prepare('SELECT COUNT(*) AS n FROM forum_threads WHERE forum_id = ? AND (pinned = 1 OR last_at >= ?)'),
    list: db.prepare(`SELECT ${COLUMNS} WHERE t.forum_id = :forum AND (t.pinned = 1 OR t.last_at >= :since) ORDER BY t.pinned DESC, t.last_post_id DESC LIMIT :limit OFFSET :offset`),
    thread: db.prepare('SELECT * FROM forum_threads WHERE id = ?'),
    post: db.prepare('SELECT p.id, p.thread_id AS threadId, p.user_id AS userId, p.body, p.created_at AS at, u.username FROM forum_posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?'),
    posts: db.prepare('SELECT p.id, p.user_id AS userId, p.body, p.created_at AS at, u.username, u.created_at AS joined, (SELECT COUNT(*) FROM forum_posts c WHERE c.user_id = p.user_id) AS total FROM forum_posts p JOIN users u ON u.id = p.user_id WHERE p.thread_id = ? ORDER BY p.id LIMIT ? OFFSET ?'),
    before: db.prepare('SELECT COUNT(*) AS n FROM forum_posts WHERE thread_id = ? AND id < ?'),
    previous: db.prepare('SELECT id FROM forum_threads WHERE forum_id = ? AND last_post_id < ? ORDER BY last_post_id DESC LIMIT 1'),
    next: db.prepare('SELECT id FROM forum_threads WHERE forum_id = ? AND last_post_id > ? ORDER BY last_post_id LIMIT 1'),
    addPost: db.prepare('INSERT INTO forum_posts (thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'),
    own: db.prepare('UPDATE forum_posts SET thread_id = id WHERE id = ?'),
    addThread: db.prepare('INSERT INTO forum_threads (id, forum_id, user_id, subject, created_at, last_post_id, last_at, last_user_id, pinned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    refresh: db.prepare(`UPDATE forum_threads SET replies = (SELECT COUNT(*) - 1 FROM forum_posts WHERE thread_id = forum_threads.id),
      (last_post_id, last_at, last_user_id) = (SELECT id, created_at, user_id FROM forum_posts WHERE thread_id = forum_threads.id ORDER BY id DESC LIMIT 1) WHERE id = ?`),
    view: db.prepare('UPDATE forum_threads SET views = views + 1 WHERE id = ?'),
    read: db.prepare('INSERT INTO forum_reads (user_id, thread_id, post_id) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET post_id = MAX(post_id, excluded.post_id)'),
    newest: db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM forum_posts'),
    mark: db.prepare('INSERT INTO forum_marks (user_id, forum_id, post_id) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET post_id = excluded.post_id'),
    clearReads: db.prepare('DELETE FROM forum_reads WHERE user_id = ? AND thread_id IN (SELECT id FROM forum_threads WHERE forum_id = ?)'),
    flags: db.prepare('UPDATE forum_threads SET pinned = ?, locked = ? WHERE id = ?'),
    removePost: db.prepare('DELETE FROM forum_posts WHERE id = ?'),
    removePosts: db.prepare('DELETE FROM forum_posts WHERE thread_id = ?'),
    removeThread: db.prepare('DELETE FROM forum_threads WHERE id = ?'),
    removeReads: db.prepare('DELETE FROM forum_reads WHERE thread_id = ?'),
    removeTracks: db.prepare('DELETE FROM forum_tracks WHERE thread_id = ?'),
    tracked: db.prepare('SELECT 1 FROM forum_tracks WHERE user_id = ? AND thread_id = ?'),
    track: db.prepare('INSERT OR IGNORE INTO forum_tracks (user_id, thread_id) VALUES (?, ?)'),
    untrack: db.prepare('DELETE FROM forum_tracks WHERE user_id = ? AND thread_id = ?'),
    mine: db.prepare(`SELECT ${COLUMNS} WHERE t.id IN (SELECT thread_id FROM forum_tracks WHERE user_id = :me) ORDER BY t.last_post_id DESC LIMIT 25`),
    joined: db.prepare(`SELECT ${COLUMNS} WHERE t.id IN (SELECT thread_id FROM forum_posts WHERE user_id = :me) ORDER BY t.last_post_id DESC LIMIT 25`),
    recent: db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(created_at), 0) AS last FROM forum_posts WHERE user_id = ? AND created_at > ?'),
  };

  function atomic(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const threadOf = (postId) => {
    const post = Number.isSafeInteger(postId) && postId > 0 ? q.post.get(postId) : null;
    const thread = post && q.thread.get(post.threadId);
    return thread && FORUMS.has(thread.forum_id) ? { thread, post } : null;
  };

  function written(user, body, staff) {
    const text = cleaned(tidy(body));
    if (!text) return { error: 'Please enter a message.' };
    if (text.length > BODY_MAX) return { error: `Please keep your message under ${BODY_MAX} characters.` };
    const { n, last } = q.recent.get(user.id, now() - HOUR);
    if (!staff && now() - last < GAP) return { error: 'You are posting too quickly. Please wait a few seconds and try again.' };
    if (!staff && n >= PER_HOUR) return { error: 'You have posted too many messages. Please try again later.' };
    return { text: filter(text) };
  }

  return {
    forum: (id) => FORUMS.get(id) ?? null,
    group: (id) => FORUM_GROUPS.find((g) => g.id === id) ?? null,
    summary: (id) => ({ ...q.counts.get(id), last: q.last.get(id) ?? null }),
    popular: (thread) => thread.replies >= POPULAR_REPLIES || thread.views >= POPULAR_VIEWS,
    threads(userId, forumId, page, days = 0) {
      const since = days ? now() - days * DAY : 0;
      const pages = Math.max(1, Math.ceil(q.total.get(forumId, since).n / THREADS_PER_PAGE));
      const at = wholeFrom(page, 1, 1, pages);
      return { page: at, pages, rows: q.list.all({ me: userId, forum: forumId, since, limit: THREADS_PER_PAGE, offset: (at - 1) * THREADS_PER_PAGE }) };
    },
    locate: threadOf,
    pageOf: (post) => Math.floor(q.before.get(post.threadId, post.id).n / POSTS_PER_PAGE) + 1,
    posts(thread, page) {
      const pages = Math.max(1, Math.ceil((thread.replies + 1) / POSTS_PER_PAGE));
      const at = wholeFrom(page, 1, 1, pages);
      return { page: at, pages, rows: q.posts.all(thread.id, POSTS_PER_PAGE, (at - 1) * POSTS_PER_PAGE) };
    },
    neighbours: (thread) => ({ previous: q.previous.get(thread.forum_id, thread.last_post_id)?.id ?? null, next: q.next.get(thread.forum_id, thread.last_post_id)?.id ?? null }),
    viewed(userId, thread, postId) {
      q.view.run(thread.id);
      q.read.run(userId, thread.id, postId);
    },
    markAll(userId, forumId) {
      q.mark.run(userId, forumId, q.newest.get().id);
      q.clearReads.run(userId, forumId);
    },
    isTracked: (userId, threadId) => Boolean(q.tracked.get(userId, threadId)),
    track: (userId, threadId, on) => (on ? q.track : q.untrack).run(userId, threadId),
    tracked: (userId) => q.mine.all({ me: userId }),
    participated: (userId) => q.joined.all({ me: userId }),
    start(user, forumId, { subject, body, pinned = false, staff = false }) {
      if (!FORUMS.has(forumId)) return { error: 'The forum you requested does not exist.' };
      const title = cleaned(tidy(subject).replace(/\s+/g, ' '));
      if (!title) return { error: 'Please enter a subject.' };
      if (title.length > SUBJECT_MAX) return { error: `Please keep your subject under ${SUBJECT_MAX} characters.` };
      const message = written(user, body, staff);
      if (message.error) return message;
      return atomic(() => {
        const at = now();
        const id = Number(q.addPost.run(0, user.id, message.text, at).lastInsertRowid);
        q.own.run(id);
        q.addThread.run(id, forumId, user.id, filter(title), at, id, at, user.id, staff && pinned ? 1 : 0);
        q.read.run(user.id, id, id);
        return { id };
      });
    },
    reply(user, postId, { body, staff = false }) {
      const found = threadOf(postId);
      if (!found) return { error: 'The post you requested does not exist.' };
      if (found.thread.locked && !staff) return { error: 'This thread is locked.' };
      const message = written(user, body, staff);
      if (message.error) return message;
      return atomic(() => {
        const id = Number(q.addPost.run(found.thread.id, user.id, message.text, now()).lastInsertRowid);
        q.refresh.run(found.thread.id);
        q.read.run(user.id, found.thread.id, id);
        return { id };
      });
    },
    flag: (thread, { pinned = thread.pinned, locked = thread.locked }) => q.flags.run(pinned ? 1 : 0, locked ? 1 : 0, thread.id),
    remove({ thread, post }) {
      return atomic(() => {
        if (post.id !== thread.id) {
          q.removePost.run(post.id);
          q.refresh.run(thread.id);
          return thread.id;
        }
        for (const s of [q.removePosts, q.removeThread, q.removeReads, q.removeTracks]) s.run(thread.id);
        return null;
      });
    },
    search({ text, by, forumId, match, page, size }) {
      const words = tidy(text).trim().slice(0, 100);
      if (!words) return { page: 1, pages: 1, total: 0, rows: [] };
      const parts = by === 'user' ? [] : (match === 'phrase' ? [words] : words.split(/\s+/).slice(0, SEARCH_WORDS)).map((w) => `%${escapeLike(w)}%`);
      const test = by === 'user' ? 'u.username = ? COLLATE NOCASE' : `(${parts.map(() => "(p.body LIKE ? ESCAPE '\\' OR t.subject LIKE ? ESCAPE '\\')").join(match === 'any' ? ' OR ' : ' AND ')})`;
      const values = [...(by === 'user' ? [words] : parts.flatMap((w) => [w, w])), ...(FORUMS.has(forumId) ? [forumId] : [])];
      const from = `FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id JOIN users u ON u.id = p.user_id WHERE ${test}${FORUMS.has(forumId) ? ' AND t.forum_id = ?' : ''}`;
      const { n } = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...values);
      const pages = Math.max(1, Math.ceil(n / size));
      const at = wholeFrom(page, 1, 1, pages);
      return { page: at, pages, total: n, rows: db.prepare(`SELECT p.id, p.body, p.created_at AS at, p.user_id AS userId, u.username, t.subject, t.forum_id AS forumId ${from} ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(...values, size, (at - 1) * size) };
    },
  };
}
