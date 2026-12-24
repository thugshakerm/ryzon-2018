import fs from 'node:fs';
import path from 'node:path';

const FILES = {
  game: 'Games/placeholder-game-icon.svg',
  headshot: 'Avatar/avatar-headshot-placeholder.svg',
  avatar: 'Avatar/avatar-fullbody-placeholder.svg',
  asset: 'AssetIcons/asset-placeholder.svg',
};
const BACKGROUND = '#F1F1F1';

export function createPlaceholders({ vendorDir, png }) {
  const images = new Map();
  for (const [kind, file] of Object.entries(FILES)) {
    try {
      const svg = fs.readFileSync(path.join(vendorDir, 'cdn', 'static.rbxcdn.com', 'images', file));
      images.set(kind, `data:image/svg+xml;base64,${svg.toString('base64')}`);
    } catch {}
  }
  return (req, kind, width, height = width) => {
    const image = images.get(kind);
    if (!image || /roblox/i.test(req.headers['user-agent'] ?? '')) return { type: 'image/png', body: png };
    const side = Math.min(width, height);
    const body = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${BACKGROUND}"/><image href="${image}" x="${(width - side) / 2}" y="${(height - side) / 2}" width="${side}" height="${side}"/></svg>`;
    return { type: 'image/svg+xml', body: Buffer.from(body) };
  };
}
