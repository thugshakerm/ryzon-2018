import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const TRADEMARK = /(?:Roblox|ROBLOX) Corporation\. Roblox, the Roblox logo[^<]*?trademarks in the U\.S\. and other countries\./g;
const KEPT = /Roblox merchandise store|Roblox on (?:Amazon|App|Windows|Xbox|Google Play) Store|ROBLOX Mobile/g;
const NAME = /(?<![\w$./@-])(?<!typeof\s*\(?\s*)(Roblox|ROBLOX)( Corporation)?(?![\w$-])(?!\.[A-Za-z_$])(?!\s*(?:\[|=|\|\||&&|\?\.))/g;
const FILES = /\bRoblox(?=(?:Player|Studio)?\.(?:exe|dmg)\b)/g;
const HOLD = '\u0000';

function isCode(text, start, end) {
  const before = text[start - 1];
  const after = text[end];
  return (before === '(' && (after === ')' || after === ',')) || text.slice(start - 9, start) === '"class","';
}

export function rename(text) {
  const kept = [];
  return text
    .replace(TRADEMARK, () => {
      kept.push('Ryzon. Not affiliated with Roblox Corporation.');
      return `${HOLD}${kept.length - 1}${HOLD}`;
    })
    .replace(KEPT, (m) => {
      kept.push(m);
      return `${HOLD}${kept.length - 1}${HOLD}`;
    })
    .replace(FILES, 'Ryzon')
    .replace(/\bRobloxian(?=s?\b)/g, 'Ryzonian')
    .replace(NAME, (m, name, company, at, all) => (isCode(all, at, at + m.length) ? m : name === 'ROBLOX' ? 'RYZON' : 'Ryzon'))
    .replace(/\u0000(\d+)\u0000/g, (m, i) => kept[i]);
}

export function brandFiles(vendorDir) {
  const dir = path.join(vendorDir, 'brand');
  if (!existsSync(dir)) return new Map();
  return new Map(readdirSync(dir, { recursive: true }).map((file) => [file.split(path.sep).join('/'), path.join(dir, file)]));
}
