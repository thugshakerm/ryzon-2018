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
  let depth = 0;

  function close() {
    if (!open) return;
    open = null;
    frameHome.replaceChildren();
    view.hidden = true;
  }

  function show(path, name, tab = null) {
    if (!path) return;
    close();
    open = { tab };
    depth = 0;
    bar.hidden = Boolean(tab);
    title.textContent = name || TITLES.find(([pattern]) => pattern.test(path))?.[1] || '';
    view.classList.toggle('phone', PHONE_PAGE.test(path));
    view.style.top = tab ? `${TOP_BAR}px` : '0';
    view.style.bottom = `${BOTTOM_BAR}px`;
    const frame = document.createElement('iframe');
    frame.title = title.textContent || 'Page';
    frame.src = path;
    let first = true;
    frame.addEventListener('load', () => {
      if (first) first = false;
      else depth += 1;
    });
    frameHome.replaceChildren(frame);
    view.hidden = false;
  }

  function named(key, tab) {
    const [name, path] = (Object.hasOwn(PAGES, key) && PAGES[key]) || [];
    if (path) show(typeof path === 'function' ? path(user) : path, name, tab);
  }

  function goBack() {
    if (!open || open.tab) return back();
    if (depth > 0) {
      depth -= 2;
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
    VIEW_NOTIFICATIONS: () => show('/users/friends#!/friend-requests', 'Notifications'),
    VIEW_MY_FEED: () => show('/home', 'My Feed'),
    VIEW_SUB_PAGE_IN_MORE: subPage,
    CLOSE_MODAL: () => open?.tab && close(),
    ACTION_LOG_OUT: logOut,
    UNIVERSAL_FRIENDS: () => show('/search/users', 'Find Friends'),
    OPEN_CUSTOM_WEBVIEW: (data) => show(sitePath(parse(data)?.url ?? '', base), parse(data)?.title),
    LAUNCH_CONVERSATION: (data) => {
      const id = Number(data);
      if (!(id > 0)) return;
      event('Navigations', '{"appName":"Chat"}', 'Destination');
      event('AppShellNotifications', String(id), 'StartConversationWithUserId');
    },
  };

  backButton.addEventListener('click', goBack);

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
