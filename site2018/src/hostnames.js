const SITE = [
  'ab', 'abtesting', 'abusesite', 'accountinformation', 'accountsettings', 'adconfiguration', 'api', 'apis', 'assetdelivery', 'assetgame', 'auth',
  'authsite', 'avatar', 'avatarsite', 'badges', 'billing', 'blog', 'captcha', 'catalog', 'chat', 'chatsite', 'clientsettings', 'clientsettingscdn',
  'contentstore', 'corp', 'data', 'develop', 'devforum', 'economy', 'ecsv2', 'en.help', 'ephemeralcounters', 'followings', 'friends', 'friendsite',
  'gameinternationalization', 'gamejoin', 'gamepersistence', 'games', 'gamesite', 'groups', 'groupsite', 'inventory', 'itemconfiguration', 'locale',
  'logging', 'm', 'marketplace', 'membershipsite', 'metrics', 'notifications', 'notificationsite', 'points', 'pointsservice', 'premiumfeatures',
  'presence', 'publish', 'realtime', 'search', 'setup', 'share', 'surveyssite', 'textfilter', 'thumbnails', 'trades', 'translations',
  'translationsite', 'twostepverification', 'users', 'voice', 'web', 'wiki', 'www',
];
const API = [
  'abtesting', 'assetgame', 'clientsettings', 'gamepersistence', 'games', 'marketplace', 'persistence', 'textfilter', 'versioncompatibility', 'web',
];
const CDN = [
  'ajax', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'css', 'images', 'js', 'setup', 'static', 't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
];

export function hostNames(domain, cdnDomain = `cdn.${domain}`) {
  return [
    domain,
    ...SITE.map((name) => `${name}.${domain}`),
    ...API.map((name) => `${name}.api.${domain}`),
    `versioncompatibility.api.${domain}.${domain}`,
    ...CDN.map((name) => `${name}.${cdnDomain}`),
  ];
}
