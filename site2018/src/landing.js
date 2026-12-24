import { escapeHtml } from './templates.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const options = (items) => items.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
const field = (id, label, attributes, hint = '') => `<label for=${id}>${label}</label><input id=${id} required spellcheck=false autocapitalize=none ${attributes}${hint ? ` aria-describedby=${id}-hint` : ''}>${hint ? `<p class=hint id=${id}-hint>${hint}</p>` : ''}`;
const part = (id, label, items) => `<select id=${id} name=${id} aria-label="Birth ${label.toLowerCase()}" required><option value="">${label}</option>${options(items)}</select>`;

export function landingPage({ api, version, year }) {
  const days = Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]);
  const years = Array.from({ length: 100 }, (_, i) => [year - i, year - i]);
  return `<!DOCTYPE html>
<html lang=en>
<head>
<meta charset=utf-8>
<meta name=viewport content="width=device-width, initial-scale=1">
<title>Ryzon</title>
<link rel=stylesheet href=/pages/landing.css?v=${version}>
</head>
<body data-api="${escapeHtml(api)}">
<main>
<div class=tabs role=tablist aria-label="Log in or sign up">
<button type=button role=tab id=login-tab aria-controls=login aria-selected=true>Log In</button>
<button type=button role=tab id=signup-tab aria-controls=signup aria-selected=false tabindex=-1>Sign Up</button>
</div>
<form id=login role=tabpanel aria-labelledby=login-tab method=post>
${field('login-username', 'Username', 'name=username autocomplete=username maxlength=20')}
${field('login-password', 'Password', 'name=password type=password autocomplete=current-password maxlength=200')}
<p class=error role=alert></p>
<button type=submit>Log In</button>
<p class=forgot><a href=/login/forgot-password-or-username>Forgot password or username?</a></p>
</form>
<form id=signup role=tabpanel aria-labelledby=signup-tab method=post hidden>
${field('signup-username', 'Username', 'name=username autocomplete=username minlength=3 maxlength=20', '3 to 20 letters, numbers or one _')}
${field('signup-password', 'Password', 'name=password type=password autocomplete=new-password minlength=8 maxlength=200', 'At least 8 characters')}
<fieldset><legend>Birthday</legend><div class=birthday>${part('month', 'Month', MONTHS.map((m) => [m.slice(0, 3), m]))}${part('day', 'Day', days)}${part('year', 'Year', years)}</div></fieldset>
<p class=error role=alert></p>
<button type=submit>Sign Up</button>
</form>
<noscript><p class=error>Turn on JavaScript to log in or sign up.</p></noscript>
</main>
<script src=/pages/landing.js?v=${version}></script>
</body>
</html>`;
}
