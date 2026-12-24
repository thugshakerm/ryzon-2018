import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const OUT_FILES = new Set(['roblox.wasm', 'image.bin', 'layout.json', 'content.json']);

export function under(root, relative) {
  const parts = relative.split('/');
  if (!relative || parts.some((s) => s === '' || s === '.' || s === '..' || s.includes('\\') || s.includes('\0'))) return null;
  const full = path.resolve(root, ...parts);
  const base = path.resolve(root);
  return full.startsWith(base + path.sep) ? full : null;
}

export function missingClientFiles(dir) {
  return [...OUT_FILES, 'content'].filter((name) => !existsSync(path.join(dir, 'out', name)));
}

export function createWebclient({ dir, relayUrl, origins, publicKeys = [] }) {
  async function send(req, res, file, maxAge = 0) {
    let info;
    try {
      info = await stat(file);
    } catch {
      return false;
    }
    if (!info.isFile()) return false;
    res.writeHead(200, {
      ...ISOLATION,
      'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-cache',
      'Last-Modified': info.mtime.toUTCString(),
    });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    createReadStream(file).pipe(res);
    return true;
  }

  function json(res, status, body) {
    res.writeHead(status, { ...ISOLATION, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
    return true;
  }

  return async function handle(req, res, url, user, mintToken) {
    const p = url.pathname;
    if (!p.startsWith('/webclient/')) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const rest = decodeURIComponent(p.slice('/webclient/'.length));
    if (rest === 'web/config') {
      if (!user) return json(res, 401, { error: 'signed out' });
      const placeId = Number(url.searchParams.get('placeId'));
      if (!Number.isSafeInteger(placeId) || placeId < 0) return json(res, 400, { error: 'bad place' });
      if (missingClientFiles(dir).length) return json(res, 503, { error: 'not built' });
      return json(res, 200, {
        placeId,
        user: { id: user.id, name: user.username },
        baseHost: origins.base,
        apiUrl: origins.api,
        cookieDomain: origins.domain,
        cookies: `.ROBLOSECURITY=${mintToken(user.id)}`,
        relayUrl,
        publicKeys,
      });
    }
    if (rest.startsWith('web/')) {
      const file = under(path.join(dir, 'web'), rest.slice(4));
      return file && /\.(html|js)$/.test(file) ? send(req, res, file) : false;
    }
    if (rest.startsWith('host/')) {
      const file = under(path.join(dir, 'host'), rest.slice(5));
      return file && file.endsWith('.mjs') ? send(req, res, file) : false;
    }
    if (rest.startsWith('out/') && OUT_FILES.has(rest.slice(4))) return send(req, res, path.join(dir, 'out', rest.slice(4)));
    if (rest.startsWith('content/')) {
      const file = under(path.join(dir, 'out', 'content'), rest.slice(8));
      return file ? send(req, res, file, 3600) : false;
    }
    return false;
  };
}
