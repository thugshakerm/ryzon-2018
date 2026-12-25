const OUTSIDE = /^\/(admin|play|app|trade\/tradewindow\.aspx|user-sponsorship|login|not-?approved|membership\/notapproved\.aspx)(\/|$)/i;
const CLASSIC = 'classicsite';

export function appAddress(address) {
  return /^\/(home)?\/?$/i.test(address) ? '/app' : `/app?open=${encodeURIComponent(address)}`;
}

export function pageFrom(url) {
  const wanted = url.searchParams.get('open') ?? '';
  if (!/^\/(?![/\\])[^\s\\]*$/.test(wanted) || /^\/app(\/|\?|$)/i.test(wanted)) return '/home';
  return wanted;
}

export function createAppSite({ enabled, ready, cookieOf }) {
  function wantsClassic(req, res, url) {
    if (url.searchParams.get('classic') === '1') {
      res.setHeader('Set-Cookie', `${CLASSIC}=1; Path=/; SameSite=Lax`);
      return true;
    }
    return cookieOf(req, CLASSIC) === '1';
  }

  return {
    CLASSIC,
    opens(req, res, url, user) {
      if (!enabled || !user || req.method !== 'GET') return null;
      if (req.headers['sec-fetch-dest'] !== 'document') return null;
      if (OUTSIDE.test(url.pathname) || wantsClassic(req, res, url) || !ready()) return null;
      return appAddress(url.pathname + url.search);
    },
    back(res) {
      res.setHeader('Set-Cookie', `${CLASSIC}=; Path=/; Max-Age=0; SameSite=Lax`);
    },
  };
}
