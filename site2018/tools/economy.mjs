import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createEconomy, MEMBERSHIPS } from '../src/economy.js';

const USAGE = `node tools/economy.mjs <command>
  robux <username> <amount>             add Robux, or take them with a negative amount
  membership <username> <level>         None, BuildersClub, TurboBuildersClub or OutrageousBuildersClub
  limited <item id>                     show a limited
  limited <item id> price=N stock=N sale=on|off
  release <item id> <type id> <limited|limitedu> <price> <stock> <name>`;

const fail = (text) => {
  console.error(text);
  process.exit(1);
};
const whole = (text, name) => (/^-?\d+$/.test(text ?? '') && Number.isSafeInteger(Number(text)) ? Number(text) : fail(`${name} must be a whole number`));
const natural = (text, name) => (whole(text, name) >= 0 ? Number(text) : fail(`${name} cannot be negative`));

const config = loadConfig();
const db = openDb(config.dbFile);
const economy = createEconomy({ db, now: () => Date.now(), ...config.economy });
const [command, first, ...rest] = process.argv.slice(2);
const user = (name) => db.prepare('SELECT id, username FROM users WHERE username = ?').get(name ?? '') ?? fail('There is no such user.');

if (command === 'robux') {
  const u = user(first);
  const answer = economy.grant(u.id, whole(rest[0], 'amount'));
  if (answer.error) fail(answer.error);
  console.log(`${u.username} now has ${answer.balance} Robux`);
} else if (command === 'membership') {
  const u = user(first);
  const level = MEMBERSHIPS.findIndex((m) => m.name.toLowerCase() === String(rest[0]).toLowerCase());
  if (level < 0) fail(USAGE);
  economy.setMembership(u.id, level);
  console.log(`${u.username} is now ${MEMBERSHIPS[level].name}`);
} else if (command === 'limited') {
  const id = whole(first, 'item id');
  if (!economy.item(id)) fail('There is no such limited.');
  const changes = Object.fromEntries(rest.map((r) => r.split('=')));
  if (rest.length) {
    if (Object.keys(changes).some((k) => !['price', 'stock', 'sale'].includes(k)) || (changes.sale && !['on', 'off'].includes(changes.sale))) fail(USAGE);
    economy.configure(id, { price: changes.price && natural(changes.price, 'price'), stock: changes.stock && natural(changes.stock, 'stock'), onSale: changes.sale && changes.sale === 'on' });
  }
  const i = economy.item(id);
  console.log(`${i.name}: price ${i.price}, ${i.sold} of ${i.stock} sold, ${i.onSale ? 'on sale' : 'off sale'}, average ${i.average ?? 'none'}, best resale ${i.best ?? 'none'}`);
} else if (command === 'release') {
  const [type, kind, price, stock, ...name] = rest;
  if (!['limited', 'limitedu'].includes(kind) || !name.length) fail(USAGE);
  if (!economy.add({ id: whole(first, 'item id'), type: natural(type, 'type id'), unique: kind === 'limitedu', price: natural(price, 'price'), stock: natural(stock, 'stock'), name: name.join(' ') })) fail('That item is already a limited.');
  console.log(`released ${name.join(' ')}`);
} else fail(USAGE);
