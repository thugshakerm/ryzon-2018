const TOP_BAR = 44;
const BOTTOM_BAR = 48;
const PAGES = {
  Catalog: ['Catalog', '/catalog'],
  BuildersClub: ['Builders Club', '/premium/membership'],
  Profile: ['Profile', (user) => `/users/${user.id}/profile`],
  Friends: ['Friends', '/users/friends'],
  Groups: ['Groups', '/my/groups.aspx'],
  Inventory: ['Inventory', (user) => `/users/${user.id}/inventory`],
  Messages: ['Messages', '/my/messages'],
  CreateGames: ['Create', '/develop'],
  Events: ['Events', '/games'],
  Blog: ['Blog', '/info/blog'],
  Help: ['Help', '/info/help'],
  AboutUs: ['About Us', '/info/about'],
  Careers: ['Jobs', '/info/jobs'],
  Parents: ['Parents', '/info/parents'],
};
const PHONE_PAGE = /^\/games\/\d/i;
const COMPANY = { '/': '/info/about', '/careers/': '/info/jobs', '/parents/': '/info/parents' };
const TITLES = [
  [/^\/users\/\d+\/profile/i, 'Profile'], [/^\/users\/(\d+\/)?friends/i, 'Friends'], [/^\/users\/\d+\/inventory/i, 'Inventory'], [/^\/my\/account/i, 'Settings'],
  [/^\/info\/terms/i, 'Terms'], [/^\/info\/privacy/i, 'Privacy'], [/^\/(catalog|bundles)/i, 'Catalog'], [/^\/games\/\d/i, 'Game Details'], [/^\/abusereport/i, 'Report Abuse'],
  [/^\/groups/i, 'Groups'], [/^\/info\/about/i, 'About Us'], [/^\/info\/jobs/i, 'Jobs'], [/^\/info\/parents/i, 'Parents'],
];

function parse(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function sitePath(address, base) {
  let url;
  try {
    url = new URL(address, base);
  } catch {
    return null;
  }
  if (/^corp\./i.test(url.hostname)) return COMPANY[url.pathname.toLowerCase()] ?? '/info/about';
  if (url.host !== new URL(base).host) return null;
  return url.pathname.replace(/^\/+/, '/') + url.search + url.hash;
}

export function createApp({ user, base, view, event, back, play, onReady }) {
  const page = (id) => document.getElementById(id);
  const [bar, title, frameHome, backButton] = ['web-bar', 'web-title', 'web-page', 'web-back'].map(page);
  let open = null;
  let trail = [];

  function close() {
    if (!open) return;
    open = null;
    frameHome.replaceChildren();
    view.hidden = true;
  }

  function heading(path, name = '') {
    const nested = trail.length > 1;
    bar.hidden = Boolean(open.tab) && !nested;
    view.style.top = bar.hidden ? `${TOP_BAR}px` : '0';
    title.textContent = (nested && TITLES.find(([pattern]) => pattern.test(path))?.[1]) || name || open.name;
    view.classList.toggle('phone', PHONE_PAGE.test(path));
  }

  function show(path, name, tab = null) {
    if (!path) return;
    close();
    open = { tab, name: name || TITLES.find(([pattern]) => pattern.test(path))?.[1] || '' };
    trail = [];
    heading(path);
    view.style.bottom = `${BOTTOM_BAR}px`;
    const frame = document.createElement('iframe');
    frame.title = title.textContent || 'Page';
    frame.src = path;
    frameHome.replaceChildren(frame);
    view.hidden = false;
  }

  function named(key, tab) {
    const [name, path] = (Object.hasOwn(PAGES, key) && PAGES[key]) || [];
    if (path) show(typeof path === 'function' ? path(user) : path, name, tab);
  }

  function goBack() {
    if (!open || (open.tab && trail.length < 2)) return back();
    if (trail.length > 1) {
      frameHome.firstElementChild.contentWindow.history.back();
      return undefined;
    }
    return close();
  }

  async function logOut() {
    if (!confirm('Are you sure you want to log out?')) return;
    const post = (token) => fetch('/authentication/logout', { method: 'POST', credentials: 'include', headers: token ? { 'X-CSRF-TOKEN': token } : {} });
    const first = await post('');
    if (first.status === 403) await post(first.headers.get('X-CSRF-TOKEN') ?? '');
    location.assign('/');
  }

  function subPage(data) {
    const asked = parse(data);
    if (asked?.url) show(sitePath(asked.url, base), asked.isLocalized ? asked.title : '');
    else if (data.startsWith('Tab/')) named(data.slice(4), data);
    else if (Object.hasOwn(PAGES, data)) named(data);
    else if (/[/#]/.test(data)) {
      const path = sitePath(data, base);
      const key = path?.slice(1);
      if (key && Object.hasOwn(PAGES, key)) named(key);
      else show(path);
    }
  }

  const launch = (data) => {
    const asked = parse(data) ?? { placeId: data };
    const friend = Number(asked.userId);
    const place = Number(asked.placeId);
    if (friend > 0) play(`/games/start?userId=${friend}`);
    else if (place > 0) play(`/games/start?placeId=${place}`);
  };

  const handlers = {
    APP_READY: () => onReady(),
    LAUNCH_GAME: launch,
    VIEW_PROFILE: (data) => (/^\d+$/.test(data) ? show(`/users/${data}/profile`) : data ? show(sitePath(data, base)) : named('Profile')),
    REPORT_ABUSE: (data) => show(sitePath(data, base)),
    VIEW_GAME_DETAILS: (data) => Number(data) > 0 && show(`/games/${Number(data)}/game`),
    VIEW_GAME_DETAILS_ANIMATED: (data) => Number(data) > 0 && show(`/games/${Number(data)}/game`),
    PRIVACY_SETTINGS: () => show('/my/account#!/privacy'),
    PURCHASE_ROBUX: () => show('/upgrades/robux', 'ROBUX'),
    VIEW_NOTIFICATIONS: () => show('/notification-stream', 'Notifications'),
    VIEW_MY_FEED: () => show('/home', 'My Feed'),
    VIEW_SUB_PAGE_IN_MORE: subPage,
    CLOSE_MODAL: () => open?.tab && close(),
    ACTION_LOG_OUT: logOut,
    UNIVERSAL_FRIENDS: () => show('/search/users', 'Find Friends'),
    OPEN_CUSTOM_WEBVIEW: (data) => show(sitePath(parse(data)?.url ?? '', base), parse(data)?.title),
    LAUNCH_CONVERSATION: (data) => {
      const id = Number(data);
      if (!(id > 0)) return;
      close();
      event('Navigations', '{"appName":"Chat"}', 'Destination');
      event('AppShellNotifications', String(id), 'StartConversationWithUserId');
    },
  };

  function arrived(address, how) {
    if (how === 'back_forward') trail.pop();
    else if (how !== 'reload' || !trail.length) trail.push(address);
    if (!trail.length) trail.push(address);
    heading(address, trail.length > 1 ? '' : open.name);
  }

  backButton.addEventListener('click', goBack);
  addEventListener('message', (e) => {
    const frame = frameHome.firstElementChild;
    if (!open || !frame || e.source !== frame.contentWindow || e.origin !== location.origin) return;
    if (Number.isSafeInteger(e.data?.chatWith)) handlers.LAUNCH_CONVERSATION(e.data.chatWith);
    else if (typeof e.data?.arrived === 'string') arrived(e.data.arrived, e.data.how);
  });

  return {
    onNotification(type, data) {
      if (Object.hasOwn(handlers, type)) handlers[type](data);
    },
    open: (address) => show(sitePath(address, base)),
    back: goBack,
    touched: () => open && !open.tab && close(),
    close,
  };
}
