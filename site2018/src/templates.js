import { readFileSync } from 'node:fs';
import path from 'node:path';

const TOKEN = /@@(raw:)?([A-Za-z0-9]+)@@/g;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function render(template, values) {
  return template.replace(TOKEN, (m, raw, name) => {
    if (!(name in values)) throw new Error(`template value missing: ${name}`);
    const value = values[name];
    if (raw) return String(value);
    if (name === 'returnUrl') return encodeURIComponent(value);
    return escapeHtml(value);
  });
}

export function loadTemplates(vendorDir, rewrite, backdrop = '') {
  const dir = path.join(vendorDir, 'templates');
  const read = (file) => rewrite(readFileSync(path.join(dir, file), 'utf8'));
  const page = (id) => {
    const json = JSON.parse(readFileSync(path.join(dir, 'pages', `${id}.json`), 'utf8'));
    return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, typeof v === 'string' ? rewrite(v) : v]));
  };
  const login = read('login.html').replace('</head>', () => `${backdrop}</head>`);
  const forgot = read('forgot.html').replace(/<meta\b[^>]*\b(?:property="?(?:og|al|fb):|name="?(?:twitter:|description|keywords|author|apple-itunes-app|google-site-verification))[^>]*>/gi, '').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '').replace('</head>', () => `${backdrop}</head>`);
  const [from, to] = [forgot.indexOf('<div class="security-container'), forgot.indexOf('<footer class="container-footer"')];
  if (from < 0 || to < from) throw new Error('the forgot password page has no content area');
  const start = login.indexOf('<div class="content');
  const end = login.indexOf('<footer class="container-footer"');
  if (start < 0 || end < start) throw new Error('the login page has no content area');
  return {
    forgot: { before: forgot.slice(0, from), content: forgot.slice(from, to).replace(/\s*<\/div>\s*<\/div>\s*$/, ''), after: `</div></div>${forgot.slice(to)}` },
    signedOut: `${login.slice(0, login.indexOf('</head>'))}@@raw:pageCss@@</head>${login.slice(login.indexOf('</head>') + 7, start)}<div class="content">@@raw:content@@</div></div>${login.slice(end)}`.replace(/<title>[^<]*<\/title>/, '<title>@@title@@ - Ryzon</title>').replace(/<link rel="canonical"[^>]*>/, ''),
    shell: read('shell.html').replace(/(?=<li><a href=\S+ id=nav-blog>)/, '<li><a href=/Forum/Default.aspx id=nav-forum> <span class=icon-nav-forum></span><span>Forum</span> </a>').replace(/<li class=rbx-upgrade-now>/, '@@raw:staffLink@@$&').replace('<div class=container-main>', '<div class="container-main content-no-ads">'),
    baseCss: read('base-css.html'),
    itemMenu: read('item-menu.html'),
    pages: {
      ...Object.fromEntries(['home', 'games', 'gamedetail', 'friends', 'profile', 'item', 'itemgear', 'bundle', 'badge', 'gamepass', 'catalog', 'usersearch', 'groupsearch', 'groups', 'groupadmin', 'groupdetails', 'develop', 'create', 'money', 'robux2019', 'membership', 'payment', 'robloxbadges', 'terms', 'privacy', 'requesterror', 'inventory', 'favorites', 'messages', 'settings', 'avatar'].map((id) => [id, page(id)])),
    },
  };
}
