import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGINAL = fileURLToPath(new URL('../vendor/places/baseplate.rbxlx', import.meta.url));
const HANDMADE = new Set([
  'fbc3a6f13e81fd16e720c8d17e78a5165072c1670450c5d3468be2b5ea9fb7d7',
  'da0a85c22f52c563f7c32e2a55d8ffe5647053e8b1bb0a95eaccc7b980fb348c',
]);
const LARGEST = 1941;

export const baseplate = () => fs.readFileSync(ORIGINAL);

const handmade = (data) => data.length <= LARGEST && HANDMADE.has(createHash('sha256').update(data).digest('hex'));

export function placeData(file) {
  const data = fs.readFileSync(file);
  return handmade(data) && fs.existsSync(ORIGINAL) ? baseplate() : data;
}

export function placeFile(dir, id) {
  const [text, binary] = ['rbxlx', 'rbxl'].map((ext) => path.join(dir, `${id}.${ext}`)).map((f) => (fs.existsSync(f) ? f : null));
  if (text && binary && fs.statSync(text).size <= LARGEST && handmade(fs.readFileSync(text))) return binary;
  return text ?? binary;
}
