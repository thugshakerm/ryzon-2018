import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decodePng, encodePng } from '../src/png.js';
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
const DRIFT = [[200, 210, 5.2, -9, '#f0f1f3'], [620, 130, 2.2, 24, '#eceef0'], [800, 470, 4.2, 11, '#eff1f2'], [440, 500, 2.8, -22, '#edeff0'], [130, 760, 2.4, 14, '#eceef0'], [560, 830, 4.6, -14, '#f0f1f3'], [900, 850, 1.8, 30, '#eaecee']];
const drift = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">${DRIFT.map((m) => mark(...m)).join('')}</svg>\n`;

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
await writeFile(path.join(out, 'backdrop-marks.svg'), drift);
await writeFile(path.join(out, 'backdrop-wordmark.svg'), plain('#e4e6e8'));
const TEMPLATES = ['Template-Shirts-R15_04202017.png', 'Template-Pants-R15_04202017.png'];
const PATCHES = [{ from: [0, 0], to: [397, 256], size: [158, 30] }, { from: [0, 30], to: [362, 204], size: [180, 14] }];
const patch = decodePng(await readFile(path.join(root, 'reference', 'template-mark.png')));
for (const name of TEMPLATES) {
  const sheet = decodePng(await readFile(path.join(root, 'vendor', 'cdn', 'static.rbxcdn.com', 'images', name)));
  for (const { from, to, size } of PATCHES) {
    for (let y = 0; y < size[1]; y++) {
      for (let x = 0; x < size[0]; x++) {
        const at = ((from[1] + y) * patch.width + from[0] + x) * patch.channels;
        patch.data.copy(sheet.data, ((to[1] + y) * sheet.width + to[0] + x) * sheet.channels, at, at + 3);
      }
    }
  }
  await writeFile(path.join(out, 'static.rbxcdn.com', 'images', name), encodePng(sheet));
}
await cp(path.join(root, 'reference', 'brand'), path.join(out, 'images.rbxcdn.com'), { recursive: true });
console.log(`logos written to vendor/brand: ${Object.keys(files).length}`);
