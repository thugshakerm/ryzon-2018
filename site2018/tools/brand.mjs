import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logos = path.join(root, 'vendor', 'cdn', 'static.rbxcdn.com', 'images', 'Logo');
const out = path.join(root, 'vendor', 'brand');
const outLogos = path.join(out, 'static.rbxcdn.com', 'images', 'Logo');

const TOP = 16.3;
const BASE = 61.6;
const LETTERS = {
  Y: [[0, TOP], [22.4, TOP], [30.2, 30.6], [38, TOP], [60.4, TOP], [40.3, 46.4], [40.3, BASE], [20.1, BASE], [20.1, 46.4]],
  Z: [[1.2, TOP], [47, TOP], [47, 26.6], [26.4, 50.2], [47.4, 50.2], [47.4, BASE], [0, BASE], [0, 51.3], [20.6, 27.7], [1.2, 27.7]],
  N: [[0, TOP], [18.6, TOP], [32.2, 36.4], [32.2, TOP], [51.6, TOP], [51.6, BASE], [33, BASE], [19.4, 41.5], [19.4, BASE], [0, BASE]],
};
const PLACES = { Y: 49.4, Z: 111.6, O: 162.6, N: 222.6 };
const WIDTH = PLACES.N + 51.6 + 1.6;
const RED = '#E2231A';

const pathsOf = (svg) => [...svg.matchAll(/<path class="(st\d)" d="([^"]+)"/g)].map((m) => ({ kind: m[1], d: m[2].replace(/\s+/g, ' ') }));
const polygon = (points) => `M${points.map((p) => p.join(',')).join('L')}z`;

const original = pathsOf(await readFile(path.join(logos, 'roblox_logo_11212016.svg'), 'utf8'));
const tilted = original.find((p) => p.d.startsWith('M64.1,11.4')).d;
const first = original.find((p) => p.d.startsWith('M31.2,16.3')).d;
const tagline = pathsOf(await readFile(path.join(logos, 'icon_logo_tagline_white_09272017.svg'), 'utf8')).filter((p) => p.kind === 'st1').map((p) => p.d);
if (!tagline.length) throw new Error('the tagline has no letters');

const shape = (d, x) => `<path fill-rule="evenodd" d="${d}"${x ? ` transform="translate(${x.toFixed(1)} 0)"` : ''}/>`;
const wordmark = [
  shape(first, 0),
  shape(polygon(LETTERS.Y), PLACES.Y),
  shape(polygon(LETTERS.Z), PLACES.Z),
  shape(tilted, PLACES.O - 52.8),
  shape(polygon(LETTERS.N), PLACES.N),
].join('');
const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}px" height="${height}px" viewBox="0 0 ${width} ${height}">${body}</svg>\n`;
const plain = (color) => svg(320, 78, `<g fill="${color}">${wordmark}</g>`);
const scale = 130.1 / (BASE - TOP);
const left = 457 - (WIDTH * scale) / 2;
const lifted = 145.8 - BASE * scale;
const tagged = (color) => svg(914, 259.7, `<g fill="${RED}" transform="translate(${left.toFixed(2)} ${lifted.toFixed(2)}) scale(${scale.toFixed(4)})">${wordmark}</g><g fill="${color}">${tagline.map((d) => `<path d="${d}"/>`).join('')}</g>`);

const MIDDLE = [80.4, 39];
const mark = (x, y, size, turn, color) => `<path fill-rule="evenodd" fill="${color}" d="${tilted}" transform="translate(${x} ${y}) rotate(${turn}) scale(${size}) translate(${-MIDDLE[0]} ${-MIDDLE[1]})"/>`;
const backdrop = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 1368" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#eff0f1"/></linearGradient></defs><rect width="2000" height="1368" fill="url(#g)"/>${mark(190, 520, 14, -9, '#f5f6f7')}${mark(800, 200, 4.6, 14, '#f8f9f9')}${mark(1440, 230, 5.6, -22, '#f8f9f9')}${mark(1850, 660, 12, 11, '#f3f4f5')}${mark(1010, 620, 5, 24, '#f4f5f6')}${mark(590, 1080, 4.6, 0, '#e4e6e8')}<g fill="#e4e6e8" transform="translate(770 963) scale(3)">${wordmark}</g></svg>\n`;

await rm(out, { recursive: true, force: true });
await mkdir(outLogos, { recursive: true });
const files = {
  'roblox_logo_11212016.svg': plain('#FFFFFF'),
  'roblox_logo_light_11052018.svg': plain('#656668'),
  'icon_logo_tagline_white_09272017.svg': tagged('#FFFFFF'),
  'roblox_tagline_dark_09282018.svg': tagged('#FFFFFF'),
  'roblox_tagline_light_10252018.svg': tagged('#191919'),
  'roblox_tagline_09262017.svg': tagged('#191919'),
  'roblox-tagline.svg': tagged('#191919'),
};
for (const [name, text] of Object.entries(files)) await writeFile(path.join(outLogos, name), text);
await writeFile(path.join(out, 'admin-background.svg'), backdrop);
await cp(path.join(root, 'reference', 'brand'), path.join(out, 'images.rbxcdn.com'), { recursive: true });
console.log(`logos written to vendor/brand: ${Object.keys(files).length}`);
