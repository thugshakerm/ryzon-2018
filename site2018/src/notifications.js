const KEEP = 200;
const PAGE = 100;
const PREVIEW = 100;
const REQUEST = 'FriendRequestReceived';
const ACCEPTED = 'FriendRequestAccepted';
const MESSAGE = 'PrivateMessageReceived';

export const NOTIFICATION_KINDS = [REQUEST, ACCEPTED, MESSAGE];
export const DESTINATION = 'NotificationStream';

const whole = (value, fallback, max) => {
  const n = Number(value ?? fallback);
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
};

export function createNotifications({ db, now, social, publish }) {
  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notifications'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id INTEGER,
      created_at INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0,
      interacted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, id);
    CREATE TABLE IF NOT EXISTS notification_optouts (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      PRIMARY KEY (user_id, kind)
    ) WITHOUT ROWID;
  `);
  const q = {
    add: db.prepare('INSERT INTO notifications (user_id, kind, other_id, message_id, created_at) VALUES (?, ?, ?, ?, ?)'),
    drop: db.prepare('DELETE FROM notifications WHERE user_id = ? AND kind = ? AND other_id = ?'),
    trim: db.prepare('DELETE FROM notifications WHERE user_id = ? AND id <= (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)'),
    list: db.prepare(`SELECT n.*, u.username, m.subject, m.body FROM notifications n JOIN users u ON u.id = n.other_id LEFT JOIN messages m ON m.id = n.message_id
      WHERE n.user_id = ? ORDER BY n.id DESC LIMIT ? OFFSET ?`),
    unread: db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND seen = 0'),
    seen: db.prepare('UPDATE notifications SET seen = 1 WHERE user_id = ? AND seen = 0'),
    interacted: db.prepare('UPDATE notifications SET interacted = 1 WHERE user_id = ? AND id = ?'),
    off: db.prepare('SELECT 1 FROM notification_optouts WHERE user_id = ? AND kind = ?'),
    turnOff: db.prepare('INSERT OR IGNORE INTO notification_optouts (user_id, kind) VALUES (?, ?)'),
    turnOn: db.prepare('DELETE FROM notification_optouts WHERE user_id = ? AND kind = ?'),
    name: db.prepare('SELECT username FROM users WHERE id = ?'),
  };
  if (fresh) {
    db.exec(`INSERT INTO notifications (user_id, kind, other_id, created_at) SELECT other_id, '${REQUEST}', user_id, created_at FROM friend_links WHERE kind = 'request' ORDER BY created_at;`);
  }

  const tell = (userId, type) => publish(userId, 'NotificationStream', { Type: type });
  function add(userId, kind, otherId, messageId = null) {
    if (q.off.get(userId, kind)) return;
    q.add.run(userId, kind, otherId, messageId, now());
    q.trim.run(userId, userId, KEEP);
    tell(userId, 'NewNotification');
  }
  function revoke(userId, kind, otherId) {
    if (q.drop.run(userId, kind, otherId).changes) tell(userId, 'NotificationRevoked');
  }

  function details(userId, row) {
    const me = q.name.get(userId).username;
    if (row.kind === REQUEST) return { SenderUserId: row.other_id, SenderUserName: row.username, ReceiverUserId: userId, ReceiverUserName: me, IsAccepted: social.isFriend(userId, row.other_id) };
    if (row.kind === ACCEPTED) return { AccepterUserId: row.other_id, AccepterUserName: row.username, SenderUserId: userId, SenderUserName: me };
    return { MessageId: row.message_id, AuthorUserId: row.other_id, AuthorUserName: row.username, SubjectPreview: (row.subject ?? '').slice(0, PREVIEW), BodyPreview: (row.body ?? '').slice(0, PREVIEW) };
  }

  return {
    settings: (userId) => ({
      notificationBandSettings: NOTIFICATION_KINDS.map((kind) => ({
        notificationSourceType: kind,
        receiverDestinationType: DESTINATION,
        isEnabled: !q.off.get(userId, kind),
        isOverridable: true,
        isSetByReceiver: Boolean(q.off.get(userId, kind)),
        pushNotificationDestinationPreferences: [],
      })),
      optedOutNotificationSourceTypes: [],
      optedOutReceiverDestinationTypes: [],
    }),
    change(userId, changes) {
      for (const change of Array.isArray(changes) ? changes.slice(0, 20) : []) {
        if (change?.receiverDestinationType !== DESTINATION || !NOTIFICATION_KINDS.includes(change.notificationSourceType)) continue;
        (change.isEnabled === true ? q.turnOn : q.turnOff).run(userId, change.notificationSourceType);
      }
    },
    friendship(type, a, b) {
      if (type === 'FriendshipRequested') {
        q.drop.run(b, REQUEST, a);
        add(b, REQUEST, a);
      } else if (type === 'FriendshipCreated') add(b, ACCEPTED, a);
      else for (const [me, other] of [[a, b], [b, a]]) revoke(me, REQUEST, other);
    },
    message: (userId, senderId, messageId) => add(userId, MESSAGE, senderId, messageId),
    unread: (userId) => q.unread.get(userId).n,
    clear(userId) {
      if (q.seen.run(userId).changes) tell(userId, 'NotificationsRead');
    },
    interacted: (userId, id) => q.interacted.run(userId, id).changes > 0,
    recent: (userId, start, count) => q.list.all(userId, whole(count, 10, PAGE), whole(start, 0, KEEP)).map((row) => ({
      id: String(row.id),
      notificationSourceType: row.kind,
      eventDate: new Date(row.created_at).toISOString(),
      isInteracted: Boolean(row.interacted),
      metadataCollection: [details(userId, row)],
      eventCount: 1,
    })),
  };
}
