import { DESTINATION, NOTIFICATION_KINDS } from './notifications.js';
import { hashPassword, hashToken, passwordValid, verifyPassword } from './auth.js';
import { render } from './templates.js';

const ATTEMPTS = 10;
const WINDOW = 15 * 60 * 1000;
const PRIVACY = ['All', 'Followers', 'Following', 'Friends', 'NoOne'];
const VISIBILITY = ['AllUsers', 'FriendsFollowingAndFollowers', 'FriendsAndFollowing', 'Friends', 'NoOne'];
const VOICE_AGE = 13;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const LINKS = { facebookurl: ['FacebookUrl', 'facebook.com'], twitterurl: ['TwitterUrl', 'twitter.com'], googleplusurl: ['GooglePlusUrl', 'plus.google.com'], youtubeurl: ['YouTubeUrl', 'youtube.com'], twitchurl: ['TwitchUrl', 'twitch.tv'] };
const CHOICES = {
  'private-message-privacy': ['PrivateMessagePrivacy', PRIVACY, 'All'],
  'app-chat-privacy': ['AppChatPrivacy', PRIVACY, 'Friends'],
  'game-chat-privacy': ['GameChatPrivacy', ['AllUsers', 'Friends', 'NoOne'], 'AllUsers'],
  'private-server-invite-privacy': ['PrivateServerInvitePrivacy', [...PRIVACY, ...VISIBILITY], 'Friends'],
  'follow-me-privacy': ['FollowMePrivacy', PRIVACY, 'Friends'],
  'trade-privacy': ['TradePrivacy', PRIVACY, 'All'],
  'voice-chat': ['VoiceChatEnabled', ['false', 'true'], 'false'],
  'trade-value': ['TradeValue', ['0', '1', '2', '3'], '0'],
};

export function ageOn(birthday, ms) {
  const born = new Date(`${birthday}T00:00:00Z`);
  const d = new Date(ms);
  const before = d.getUTCMonth() < born.getUTCMonth() || (d.getUTCMonth() === born.getUTCMonth() && d.getUTCDate() < born.getUTCDate());
  return d.getUTCFullYear() - born.getUTCFullYear() - (before ? 1 : 0);
}

export function createSettings({ db, social, blocked, changed = () => {} }) {
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'about')) db.exec("ALTER TABLE users ADD COLUMN about TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE TABLE IF NOT EXISTS user_settings (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, name)) WITHOUT ROWID');
  const find = db.prepare('SELECT value FROM user_settings WHERE user_id = ? AND name = ?');
  const save = db.prepare('INSERT INTO user_settings (user_id, name, value) VALUES (?, ?, ?) ON CONFLICT (user_id, name) DO UPDATE SET value = excluded.value');
  const get = (userId, name, fallback = '') => find.get(userId, name)?.value ?? fallback;
  const born = db.prepare('SELECT birthday FROM users WHERE id = ?');
  const permits = (level, ownerId, otherId) => {
    if (level === 'All') return true;
    if (level === 'NoOne') return false;
    if (social.isFriend(ownerId, otherId)) return true;
    if (level === 'Friends') return false;
    return social.isFollowing(ownerId, otherId) || (level === 'Followers' && social.isFollowing(otherId, ownerId));
  };
  return {
    get,
    set(userId, name, value) {
      const before = get(userId, name);
      save.run(userId, name, String(value));
      if (before !== String(value)) changed(userId, name);
    },
    choice: (userId, name) => get(userId, name, CHOICES[name][2]),
    canMessage: (from, to) => !blocked(from, to) && permits(get(to, 'private-message-privacy', 'All'), to, from),
    canTrade: (from, to) => !blocked(from, to) && permits(get(to, 'trade-privacy', 'All'), to, from),
    canUseVoice: (userId, ms) => get(userId, 'voice-chat', 'false') === 'true' && ageOn(born.get(userId)?.birthday ?? '2100-01-01', ms) >= VOICE_AGE,
    canFollowIntoGame: (from, to) => !blocked(from, to) && permits(get(to, 'follow-me-privacy', 'Friends'), to, from),
  };
}

export function createSettingsPages({ db, now, settings, templates, site, page, json, html, csrfOk, form, token, version }) {
  const q = {
    user: db.prepare('SELECT id, username, password_hash AS hash, birthday, gender, about, robux FROM users WHERE id = ?'),
    about: db.prepare('UPDATE users SET about = ? WHERE id = ?'),
    gender: db.prepare('UPDATE users SET gender = ? WHERE id = ?'),
    birthday: db.prepare('UPDATE users SET birthday = ? WHERE id = ?'),
    password: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
    others: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'),
    blocked: db.prepare('SELECT u.id AS uid, u.username AS Name FROM friend_links b JOIN users u ON u.id = b.other_id WHERE b.kind = \'block\' AND b.user_id = ? ORDER BY u.username COLLATE NOCASE'),
  };
  const failures = new Map();

  async function passwordMatches(user, value) {
    const recent = (failures.get(user.id) ?? []).filter((t) => t > now() - WINDOW);
    if (recent.length >= ATTEMPTS) return 'Too many attempts. Please try again later.';
    failures.set(user.id, [...recent, now()]);
    if (!(await verifyPassword(value ?? '', q.user.get(user.id).hash))) return 'Your current password is incorrect.';
    failures.delete(user.id);
    return null;
  }

  function overview(user) {
    const me = q.user.get(user.id);
    const blocked = q.blocked.all(user.id);
    const email = settings.get(user.id, 'email');
    return {
      Name: me.username, UserAbove13: ageOn(me.birthday, now()) >= 13, UserEmail: email.replace(/^(.).*(@.*)$/, '$1*******$2'), IsEmailOnFile: Boolean(email), IsEmailVerified: false, PreviousUserNames: '', RobuxRemainingForUsernameChange: Math.max(0, 1000 - me.robux),
      BcExpireDate: '/Date(-62135575200000)/', BcLevel: null, BcRenewalPeriod: null, IsAnyBC: false, IsBcRenewalMembership: false, IsAdmin: false,
      IsAccountPinEnabled: false, IsAccountRestrictionsFeatureEnabled: false, IsDisconnectXboxEnabled: false, IsDisconnectFbSocialSignOnEnabled: false, IsSetPasswordNotificationEnabled: false, IsPhoneFeatureEnabled: false,
      IsAccountSettingsSocialNetworksV2Enabled: true, IsAppChatSettingEnabled: true, IsGameChatSettingEnabled: true, UseSuperSafePrivacyMode: false, UseSuperSafeChat: false, CanTrade: true, ReceiveNewsletter: false,
      HasCurrencyOperationError: false, CurrencyOperationErrorMessage: null,
      BlockedUsersModel: { BlockedUserIds: blocked.map((b) => b.uid), BlockedUsers: blocked, MaxBlockedUsers: 100, Total: blocked.length, Page: 1 },
      AuthDomain: site.origin('auth'), ApiProxyDomain: site.origin('api'), NotificationSettingsDomain: site.origin('notifications'), AllowedNotificationSourceTypes: NOTIFICATION_KINDS, AllowedReceiverDestinationTypes: [DESTINATION], BlacklistedNotificationSourceTypesForMobilePush: [],
      MinimumChromeVersionForPushNotifications: 50, PushNotificationsEnabledOnFirefox: false, Facebook: '', Twitter: '', GooglePlus: '', YouTube: '', Twitch: '', SocialNetworksVisibilityPrivacy: 6, SocialNetworksVisibilityPrivacyValue: 'AllUsers',
    };
  }

  function read(user, name) {
    const me = q.user.get(user.id);
    if (CHOICES[name]) return { [CHOICES[name][0]]: name === 'trade-value' ? Number(settings.choice(user.id, name)) : settings.choice(user.id, name) };
    const [year, month, date] = me.birthday.split('-').map(Number);
    return {
      description: () => ({ Description: me.about }),
      birthdate: () => ({ BirthDay: date, BirthMonth: month, BirthYear: year }),
      gender: () => ({ Gender: me.gender }),
      country: () => ({ CountryId: Number(settings.get(user.id, 'country', '0')) }),
      'account-restrictions': () => ({ IsEnabled: false }),
      phone: () => ({ IsPhoneNumberVisible: false }),
      'social-networks': () => ({ SocialNetworksVisibilityPrivacy: settings.get(user.id, 'social-visibility', 'AllUsers'), ...Object.fromEntries(Object.values(LINKS).map(([key]) => [key, settings.get(user.id, key)])) }),
      'allowed-notification-destinations': () => ({ AllowedNotificationDestinationTypes: [] }),
    }[name]?.();
  }

  function write(user, name, f) {
    const me = q.user.get(user.id);
    if (CHOICES[name]) {
      const value = f.get(CHOICES[name][0].toLowerCase());
      if (!CHOICES[name][1].includes(value)) return 'The setting is not valid.';
      if (name === 'voice-chat' && value === 'true' && ageOn(me.birthday, now()) < VOICE_AGE) return `You must be ${VOICE_AGE} or older to use voice chat.`;
      settings.set(user.id, name, value);
      return null;
    }
    if (name === 'description') {
      q.about.run(String(f.get('description') ?? '').trim().slice(0, 1000), user.id);
      return null;
    }
    if (name === 'gender') {
      if (!['1', '2', '3'].includes(f.get('gender'))) return 'The gender is not valid.';
      q.gender.run(Number(f.get('gender')), user.id);
      return null;
    }
    if (name === 'country') {
      const id = Number(f.get('countryid'));
      if (!Number.isSafeInteger(id) || id < 0 || id > 300) return 'The country is not valid.';
      settings.set(user.id, 'country', id);
      return null;
    }
    if (name === 'birthdate') {
      const [y, m, d] = ['birthyear', 'birthmonth', 'birthday'].map((k) => Number(f.get(k)));
      const date = new Date(Date.UTC(y, m - 1, d));
      if (![y, m, d].every(Number.isSafeInteger) || y < 1900 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || date.getTime() > now()) return 'The birthday is not valid.';
      const next = date.toISOString().slice(0, 10);
      if (ageOn(me.birthday, now()) < 13 && ageOn(next, now()) >= 13) return 'The birthday cannot be changed to 13 or older.';
      q.birthday.run(next, user.id);
      return null;
    }
    if (name === 'social-networks') {
      const next = [];
      for (const [key, [field, host]] of Object.entries(LINKS)) {
        const value = String(f.get(key) ?? '').replace(/^(undefined|null)$/, '').trim();
        if (value) {
          let url;
          try {
            url = new URL(value);
          } catch {
            return 'The social network link is not valid.';
          }
          if (!/^https?:$/.test(url.protocol) || !(url.hostname === host || url.hostname.endsWith(`.${host}`)) || value.length > 200) return 'The social network link is not valid.';
        }
        next.push([field, value]);
      }
      const visibility = f.get('socialnetworksvisibilityprivacy');
      if (!VISIBILITY.includes(visibility)) return 'The setting is not valid.';
      for (const [field, value] of next) settings.set(user.id, field, value);
      settings.set(user.id, 'social-visibility', visibility);
      return null;
    }
    return undefined;
  }

  return async function handle(req, res, lower, user) {
    const setting = /^\/account\/settings\/([a-z-]+)$/.exec(lower)?.[1];
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (lower === '/my/account') {
        const t = templates.pages.settings;
        html(res, 200, page(req, user, { ...t, pageScripts: `${t.pageScripts}<script src=/pages/voicesetting.js?v=${version}></script>`, path: '/my/account' }, render(t.content, {})));
        return true;
      }
      if (lower === '/my/settings/json') {
        json(res, 200, overview(user));
        return true;
      }
      const value = setting && read(user, setting);
      if (!value) return false;
      json(res, 200, value);
      return true;
    }
    const actions = ['/account/changepassword', '/account/changeemail', '/account/username/update', '/my/account/sendverifyemail', '/authentication/signoutfromallsessionsandreauthenticate'];
    if (req.method !== 'POST' || !(setting || actions.includes(lower))) return false;
    if (!csrfOk(req, res)) return true;
    const f = await form(req);
    const answer = (error, extra = {}) => (json(res, 200, { Success: !error, success: !error, Message: error ?? '', message: error ?? '', ...extra }), true);
    if (setting) {
      const error = write(user, setting, f);
      if (error === undefined) return false;
      json(res, error ? 400 : 200, error ? { errors: [{ code: 0, message: error }] } : { success: true });
      return true;
    }
    if (lower === '/authentication/signoutfromallsessionsandreauthenticate') {
      q.others.run(user.id, hashToken(token(req)));
      return answer(null);
    }
    if (lower === '/account/username/update') return answer('You must verify your email before you can change your username.');
    if (lower === '/my/account/sendverifyemail') return answer('Verification emails are not available on this site yet.');
    if (lower === '/account/changeemail') {
      const email = String(f.get('emailaddress') ?? '').trim();
      if (!EMAIL.test(email) || email.length > 254) return answer('Invalid Email Address');
      const wrong = await passwordMatches(user, f.get('password'));
      if (wrong) return answer(wrong);
      settings.set(user.id, 'email', email);
      return answer(null);
    }
    const next = f.get('newpassword') ?? '';
    if (next !== f.get('confirmnewpassword')) return answer('Passwords do not match');
    if (!passwordValid(next, user.username)) return answer('Passwords need at least 8 characters and cannot be your username.');
    const wrong = await passwordMatches(user, f.get('oldpassword'));
    if (wrong) return answer(wrong);
    q.password.run(await hashPassword(next), user.id);
    q.others.run(user.id, hashToken(token(req)));
    return answer(null);
  };
}
