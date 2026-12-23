import { readFileSync } from 'node:fs';
import path from 'node:path';

const TOKEN = /@@(raw:)?([A-Za-z]+)@@/g;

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

export function loadTemplates(vendorDir, rewrite) {
  const dir = path.join(vendorDir, 'templates');
  const read = (file) => rewrite(readFileSync(path.join(dir, file), 'utf8'));
  const page = (id) => {
    const json = JSON.parse(readFileSync(path.join(dir, 'pages', `${id}.json`), 'utf8'));
    return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, typeof v === 'string' ? rewrite(v) : v]));
  };
  return {
    shell: read('shell.html'),
    baseCss: read('base-css.html'),
    landing: read('landing.html'),
    login: read('login.html'),
    developCss: rewrite('<link rel=stylesheet href=https://static.rbxcdn.com/css/page___c991c67a63a12c667b570e6ed1df5c9d_m.css/fetch>'),
    pages: {
      ...Object.fromEntries(['home', 'games', 'gamedetail', 'friends', 'profile', 'item', 'bundle', 'catalog', 'usersearch', 'groupsearch', 'groups', 'inventory', 'favorites', 'messages', 'settings', 'avatar'].map((id) => [id, page(id)])),
    },
  };
}
