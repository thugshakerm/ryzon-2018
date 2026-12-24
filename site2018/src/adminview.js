import { escapeHtml as e } from './templates.js';

const ICONS = {
  overview: 'M3 11.500L12 4l9 7.500M5.500 10v10h5v-6h3v6h5V10',
  analytics: 'M4 20h16M6.500 16.500v-5M12 16.500V5M17.500 16.500v-8',
  users: 'M12 11.500a3.750 3.750 0 1 0 0-7.500 3.750 3.750 0 0 0 0 7.500zM4.500 20c.4-3.800 3.300-5.500 7.500-5.500s7.100 1.700 7.500 5.500z',
  reports: 'M5.500 21V4M5.500 5h12.500l-3 4 3 4H5.500',
  assets: 'M4 5h16v14H4zM4 16l4.500-4.500 4 4 3-3 4.500 4.500M9 9.500h.01',
  bans: 'M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17zM6 6l12 12',
  recovery: 'M8 15.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 11.500h9M18 11.500v3.500M21 11.500v2.500',
  games: 'M7.500 7h9c2.600 0 4.200 1.800 4.500 4.300l.5 4.200c.3 2.500-2.500 3.300-3.900 1.500L16 15H8l-1.600 2c-1.400 1.800-4.200 1-3.900-1.500l.5-4.200C3.300 8.800 4.900 7 7.500 7zM8 9.500v3M6.500 11h3M16 11h.01',
  items: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.900-5.200 2.900 1-5.900L3.500 9.700l5.900-.8z',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4M14 11v6M11 14h6',
  content: 'M5 3.500h14v17H5zM8.500 8h7M8.500 12h7M8.500 16h4',
  log: 'M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17zM12 7.500V12l3 2',
  staff: 'M12 3l7.500 2.700v5.800c0 4.500-3 7.700-7.500 9.500-4.500-1.800-7.500-5-7.500-9.500V5.700zM9 12l2.200 2.200L15.200 10',
  trade: 'M4 8.500h15M15 4.500l4 4-4 4M20 15.500H5M9 11.500l-4 4 4 4',
  back: 'M20 12H4.500M11 5l-7 7 7 7',
  search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L20.500 20.500',
  menu: 'M4 6.500h16M4 12h16M4 17.500h16',
  next: 'M9 5l7 7-7 7',
  out: 'M10 4H4v16h6M9 12h12M16 7l5 5-5 5',
};
export const icon = (name, size = 20) => `<svg aria-hidden=true viewBox="0 0 24 24" width=${size} height=${size} fill=none stroke=currentColor stroke-width=1.800 stroke-linecap=round stroke-linejoin=round><path d="${ICONS[name]}"/></svg>`;

export const SECTIONS = [
  ['', 'Overview', 1, 'overview', 'Site'],
  ['analytics', 'Analytics', 1, 'analytics', 'Site'],
  ['games', 'Games', 1, 'games', 'Site'],
  ['users', 'Users', 1, 'users', 'Moderation'],
  ['reports', 'Reports', 1, 'reports', 'Moderation'],
  ['assets', 'Pending Assets', 1, 'assets', 'Moderation'],
  ['bans', 'Bans', 1, 'bans', 'Moderation'],
  ['recovery', 'Password Resets', 2, 'recovery', 'Moderation'],
  ['items', 'Limiteds', 2, 'items', 'Economy'],
  ['copy', 'Copy from Roblox', 2, 'copy', 'Economy'],
  ['content', 'News & Pages', 2, 'content', 'Community'],
  ['log', 'Staff Log', 2, 'log', 'Team'],
  ['staff', 'Staff', 3, 'staff', 'Team'],
];

const link = (id) => `/admin${id && `/${id}`}`;

export function shell({ version, logo, section, heading, crumbs = [], counts, me, body }) {
  const allowed = SECTIONS.filter((s) => me.rank >= s[2]);
  const groups = [...new Set(allowed.map((s) => s[4]))];
  const nav = groups.map((g) => `<h2>${g}</h2><ul>${allowed.filter((s) => s[4] === g).map(([id, label, , glyph]) => `<li><a href="${link(id)}"${id === section ? ' aria-current=page' : ''}>${icon(glyph)}<span>${e(label)}</span>${counts[id] ? `<em${id === 'reports' || id === 'assets' ? ' class=due' : ''}>${short(counts[id])}</em>` : ''}</a>`).join('')}</ul>`).join('');
  const current = SECTIONS.find((s) => s[0] === section);
  return `<!DOCTYPE html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${e(heading)} - Ryzon Administration</title><link rel=stylesheet href=/pages/admin.css?v=${version}></head><body>
<a class=skip href=#content>Skip to content</a>
<header class=top><button type=button id=toggle aria-label="Show or hide the menu">${icon('menu')}</button><a class=logo href=/admin><img src="${e(logo)}" alt=Ryzon width=116 height=28></a>
<button type=button id=find aria-label="Search users and pages"><span>Search users and pages</span><kbd>Ctrl K</kbd>${icon('search', 18)}</button>
<a class=leave href=/home>${icon('back', 16)}<span>Back to Ryzon</span></a></header>
<aside id=side><a class=me href="/admin/users/${me.id}"><img alt="" src="${e(me.picture)}"><span><b>${e(me.name)}</b><small>${e(me.role)}</small></span></a>
<nav aria-label=Administration>${nav}</nav>
<form data-post=/authentication/logout data-next=/><button type=submit>${icon('out')}<span>Logout</span></button><span class=form-message style=display:none></span></form></aside>
<button type=button id=shade aria-label="Close menu" tabindex=-1></button>
<main id=content>${crumbs.length ? `<p class=crumbs><a href=${link(section)}>${e(current[1])}</a>${crumbs.map((c) => `${icon('next', 12)}<b>${e(c)}</b>`).join('')}</p>` : ''}
<div class=page>${body}</div></main>
<dialog id=palette aria-label=Search><label>${icon('search')}<input type=text placeholder="Find a page or a user" autocomplete=off spellcheck=false></label><ul></ul></dialog>
<div id=tip role=status hidden></div>
<script src=/pages/forms.js?v=${version}></script><script src=/pages/admin.js?v=${version}></script></body></html>`;
}

export const head = (title, text, side = '') => `<header class=hello><div><h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</div>${side}</header>`;
export const card = (title, body, more = '') => `<section class="card ${more}">${title ? `<h2>${title}</h2>` : ''}${body}</section>`;
export const pill = (text, kind = '') => (text ? `<span class="pill ${kind}">${e(text)}</span>` : '');
export const goto = (list) => `<ul class=goto>${list.map(([href, glyph, label]) => `<li><a href="${e(href)}">${icon(glyph)}<span>${e(label)}</span>${icon('next', 12)}</a></li>`).join('')}</ul>`;
export const segments = (base, options, chosen) => `<div class=segments role=group aria-label="Time range">${options.map(([id, label]) => `<a href="${e(`${base}?range=${id}`)}"${id === chosen ? ' aria-current=true' : ''}>${label}</a>`).join('')}</div>`;

export function gauge(percent) {
  const size = 2 * Math.PI * 42;
  return `<svg class=gauge viewBox="0 0 100 100" role=img aria-label="${percent}%"><circle cx=50 cy=50 r=42 />${percent ? `<circle class=part cx=50 cy=50 r=42 stroke-dasharray="${((size * percent) / 100).toFixed(1)} ${size.toFixed(1)}" transform="rotate(-90 50 50)"/>` : ''}<text x=50 y=59 text-anchor=middle>${percent}%</text></svg>`;
}

const number = (n) => Number(n).toLocaleString('en-US');
const nice = (n) => {
  const power = 10 ** Math.floor(Math.log10(Math.max(4, n)));
  return [1, 2, 4, 5, 10].map((x) => x * power).find((x) => x >= Math.max(4, n));
};
const short = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : number(n));

export function bars(title, buckets, unit) {
  const [w, h, left, base] = [900, 200, 44, 172];
  const total = buckets.reduce((n, b) => n + b.value, 0);
  const top = nice(Math.max(...buckets.map((b) => b.value)));
  const step = (w - left) / buckets.length;
  const width = Math.min(28, step - 2);
  const y = (v) => base - (v / top) * 156;
  const every = Math.ceil(buckets.length / 8);
  const marks = buckets.map((b, i) => {
    const x = left + i * step + (step - width) / 2;
    const r = Math.min(4, width / 2, base - y(b.value));
    const shape = b.value ? `<path d="M${x.toFixed(1)} ${base}V${(y(b.value) + r).toFixed(1)}q0 -${r} ${r} -${r}h${(width - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}V${base}z"/>` : '';
    const label = i % every === 0 ? `<text x=${(x + width / 2).toFixed(1)} y=192 text-anchor=middle>${e(b.label)}</text>` : '';
    return `<g tabindex=0 data-tip="${e(`${b.full}|${number(b.value)} ${unit}`)}"><rect x=${(left + i * step).toFixed(1)} y=10 width=${step.toFixed(1)} height=${base - 10} />${shape}${label}</g>`;
  }).join('');
  const grid = [0, top / 2, top].map((v) => `<line x1=${left} x2=${w} y1=${y(v)} y2=${y(v)} /><text x=${left - 8} y=${y(v) + 4} text-anchor=end>${short(v)}</text>`).join('');
  const rows = buckets.filter((b) => b.value).map((b) => `<tr><td>${e(b.full)}</td><td>${number(b.value)}</td></tr>`).join('');
  return card('', `<div class=chart-head><h2>${e(title)}</h2><b>${number(total)}</b></div>${total ? `<svg class=chart viewBox="0 0 ${w} ${h}" role=img aria-label="${e(`${title}: ${number(total)} ${unit}`)}"><g class=grid>${grid}</g>${marks}</svg><details><summary>Show as a table</summary><div class=scroll><table><tr><th>Time (UTC)</th><th>${e(title)}</th></tr>${rows}</table></div></details>` : '<p class=empty>Nothing in this time range.</p>'}`, 'wide');
}
