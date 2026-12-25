const OUTSIDE = /^\/(admin|play|app|trade\/tradewindow\.aspx|user-sponsorship|login|not-?approved|membership\/notapproved\.aspx)(\/|$)/i;
const CLASSIC = 'classicsite';
const PHONE = /\b(Mobi|Android|iPhone|iPad)\b/i;

export function appAddress(address) {
  return /^\/(home)?\/?$/i.test(address) ? '/app' : `/app?open=${encodeURIComponent(address)}`;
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
      if (req.headers['sec-fetch-dest'] !== 'document' || PHONE.test(req.headers['user-agent'] ?? '') || req.headers['sec-ch-ua-mobile'] === '?1') return null;
      if (OUTSIDE.test(url.pathname) || wantsClassic(req, res, url) || !ready()) return null;
      return appAddress(url.pathname + url.search);
    },
    back(res) {
      res.setHeader('Set-Cookie', `${CLASSIC}=; Path=/; Max-Age=0; SameSite=Lax`);
    },
  };
}
