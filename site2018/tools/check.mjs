import { lookup } from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { toEra } from '../src/assetcompat.js';
import { placeKind } from '../src/creator.js';
import { hostNames } from '../src/hostnames.js';
import { createRcc } from '../src/rcc.js';
import { missingClientFiles } from '../src/webclient.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = loadConfig();
const problems = [];

function report(name, problem) {
  console.log(`${problem ? 'MISSING' : 'ok     '} ${name}${problem ? `: ${problem}` : ''}`);
  if (problem) problems.push(name);
}

async function rcc(url) {
  if (!url) return 'its address is not set in .env';
  try {
    return (await createRcc(url).version()) ? null : `no version from ${url}`;
  } catch (e) {
    return `nothing answers on ${url} (${e.message})`;
  }
}

async function names() {
  const all = hostNames(config.domain, config.cdnDomain);
  const found = await Promise.allSettled(all.map((name) => lookup(name)));
  const bad = all.filter((_, i) => found[i].status === 'rejected');
  return bad.length ? `${bad.length} names do not resolve, such as ${bad[0]}; see npm run hosts` : null;
}

function secure() {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: `api.${config.domain}`, port: 443, servername: `api.${config.domain}`, rejectUnauthorized: false, timeout: 5000 }, () => {
      socket.destroy();
      resolve(null);
    });
    const failed = () => {
      socket.destroy();
      resolve(`nothing answers https on api.${config.domain}:443, which the game server needs; set TLS_PORT=443`);
    };
    socket.on('error', failed);
    socket.on('timeout', failed);
  });
}

async function site() {
  const url = `${config.scheme}://www.${config.domain}${config.portSuffix}/`;
  try {
    const res = await fetch(url, { redirect: 'manual' });
    return res.status < 500 ? null : `${url} answered ${res.status}`;
  } catch (e) {
    return `${url} does not answer (${e.cause?.code ?? e.message}); run npm start`;
  }
}

function patched() {
  const folder = path.join(root, '..', 'rcc2018', 'vendor', 'RCCService');
  const read = (...names) => fs.readFileSync(path.join(folder, ...names), 'latin1');
  try {
    if (!read('RCCService.exe').includes(`\0.${config.domain}\0`)) return `it was not patched for ${config.domain}; run rcc2018/tools/patch.py`;
    if (/roblox\.com\/asset/i.test(read('internalscripts', 'thumbnails', 'Avatar_R15_Action.lua'))) return 'its poses still load from roblox.com; run rcc2018/tools/patch.py again';
    return null;
  } catch {
    return 'run rcc2018/tools/fetch.py and rcc2018/tools/patch.py';
  }
}

function places() {
  const bad = [];
  for (const name of fs.existsSync(config.gameDir ? path.join(config.gameDir, 'places') : '') ? fs.readdirSync(config.gameDir ? path.join(config.gameDir, 'places') : '') : []) {
    if (!/^\d+\.rbxlx?$/.test(name)) continue;
    const data = fs.readFileSync(path.join(config.gameDir ? path.join(config.gameDir, 'places') : '', name));
    if (!placeKind(data)) bad.push(`${name} is not a Roblox place file`);
    else toEra(data, (err) => bad.push(`${name} cannot be read (${err.message})`));
  }
  return bad.length ? `${bad.join('; ')}; upload it again` : null;
}

const templates = path.join(config.vendorDir, 'templates', 'shell.html');
const captures = path.join(config.vendorDir, 'captures', 'home.html');
const client = missingClientFiles(config.webclientDir);

const [major, minor] = process.versions.node.split('.').map(Number);
report('Node 22.13 or later', major > 22 || (major === 22 && minor >= 13) ? null : `this is ${process.versions.node}`);
report('.env', fs.existsSync(path.join(root, '.env')) ? null : 'copy .env.example to .env and edit it');
report('site files', fs.existsSync(captures) ? null : 'run npm run fetch');
report('default place', fs.existsSync(path.join(config.vendorDir, 'places', 'baseplate.rbxlx')) ? null : 'run npm run fetch');
report('place files', places());
report('site templates', fs.existsSync(templates) ? null : 'run npm run build');
report('web client', client.length ? `${client.join(', ')} not built in ${path.join(config.webclientDir, 'out')}` : null);
report('public address has no port', config.portSuffix ? `it ends in ${config.portSuffix}, so games load without textures` : null);
report('game server files', patched());
report('RCC access key', config.rccAccessKey ? null : 'set RCC_ACCESS_KEY, or the site refuses its own game servers');
const [hosts, running, https, game, pictures] = await Promise.all([names(), site(), secure(), rcc(config.rccUrl), rcc(config.thumbnailRccUrl)]);
report('host names', hosts);
report('website', running);
report('website over https', https);
report('game server', game);
report('picture server', pictures);

console.log(problems.length ? `\n${problems.length} to fix.` : '\nEverything is ready.');
process.exitCode = problems.length ? 1 : 0;
