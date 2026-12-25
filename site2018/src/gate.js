const PUBLIC = {
  www: /^GET \/(?:pages\/(?:landing\.(?:css|js)|source-sans-(?:400|600)\.woff2|backdrop\.css|backdrop-(?:marks|wordmark)\.svg|reset\.js|none\.js)|account\/signupredir|regex\/email|login\/(?:forgot-?password(?:-or-username|orusername)?(?:\.aspx)?\/?|forgot-credentials-meta|reset-password))?$|^POST \/login\/(?:getusernamebyemail|getpasswordbyemail|reset-password)$/,
  api: /^(?:POST \/(?:signup\/v1|v2\/login)|GET \/v1\/countries\/phone-prefix-list)$/,
  auth: /^POST \/v1\/login$/,
};
const PREVIEWS = /bot\b|crawl|spider|slurp|preview|embed|externalhit|facebookcatalog|meta-external|whatsapp|skype|snapchat|pinterest|vkshare|tumblr|valve\/steam|mastodon|bluesky|cardyb|iframely|bitrix|viber/i;
const ROBOTS = 'User-agent: *\nDisallow: /\n';

export function returnPath(value) {
  const text = String(value ?? '');
  return /^\/(?![/\\])[^\\\s]*$/.test(text) && !/^\/(?:$|\?|newlogin|login\b)/i.test(text) ? text : '';
}

export function createGate({ fromServer, json, redirect }) {
  function preview(req, res, path) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
    if (path.toLowerCase() === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(ROBOTS);
      return true;
    }
    if (fromServer(req) || !PREVIEWS.test(req.headers['user-agent'] ?? '')) return false;
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': 0 });
    res.end();
    return true;
  }

  function signedOut(req, res, sub, path, search, user) {
    if (user || fromServer(req)) return false;
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (Object.hasOwn(PUBLIC, sub) && PUBLIC[sub].test(`${method} ${path.toLowerCase()}`)) return false;
    if (sub === 'www' && method === 'GET' && (/\btext\/html\b/.test(req.headers.accept ?? '') || req.headers['sec-fetch-dest'] === 'document')) {
      const asked = /^\/(?:newlogin|login)\/?$/i.test(path) ? new URLSearchParams(search).get('returnUrl') : path + search;
      const back = returnPath(asked);
      redirect(res, back ? `/?returnUrl=${encodeURIComponent(back)}` : '/');
      return true;
    }
    json(res, 401, { errors: [{ code: 0, message: 'Authorization has been denied for this request.' }] });
    return true;
  }

  return { preview, signedOut };
}
