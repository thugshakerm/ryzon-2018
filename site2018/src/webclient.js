import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.rsb': 'application/octet-stream',
};

const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const OUT_FILES = new Set(['roblox.wasm', 'image.bin', 'layout.json', 'content.json']);

const ENCODINGS = [['br', '.br'], ['gzip', '.gz']];
const tagOf = (s) => `${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}`;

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

export function createWebclient({ dir, relayUrl, origins, publicKeys = [], placeOf = () => null, appSite = false, voiceUrl = '', canUseVoice = () => false, accountOf = () => ({}) }) {
  const info = async (file) => {
    try {
      const s = await stat(file);
      return s.isFile() ? s : null;
    } catch {
      return null;
    }
  };

  async function smaller(req, name, original) {
    const accepted = String(req.headers['accept-encoding'] ?? '').toLowerCase();
    for (const [encoding, ext] of ENCODINGS) {
      if (!new RegExp(`(^|[ ,])${encoding}([ ,;]|$)`).test(accepted)) continue;
      const file = path.join(dir, 'out', 'packed', name + ext);
      const s = await info(file);
      if (s && s.mtimeMs >= original.mtimeMs) return { file, size: s.size, encoding };
    }
    return null;
  }

  async function send(req, res, file, version = null) {
    const original = await info(file);
    if (!original) return false;
    const tag = tagOf(original);
    const packed = version ? await smaller(req, path.relative(path.join(dir, 'out'), file), original) : null;
    const etag = `"${tag}${packed ? `-${packed.encoding}` : ''}"`;
    const headers = {
      ...ISOLATION,
      'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': version && version.asked === version.current ? 'private, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    if (packed) headers['Content-Encoding'] = packed.encoding;
    headers['Content-Length'] = packed ? packed.size : original.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    const stream = createReadStream(packed ? packed.file : file, { highWaterMark: 1 << 20 });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return true;
  }

  const tag = async (name) => tagOf(await stat(path.join(dir, 'web', name)));

  async function versions() {
    const out = {};
    for (const name of OUT_FILES) out[name] = tagOf(await stat(path.join(dir, 'out', name)));
    return out;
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
    const version = async (name) => {
      const s = await info(path.join(dir, 'out', name));
      return { asked: url.searchParams.get('v'), current: s ? tagOf(s) : null };
    };
    if (rest === 'web/config') {
      if (!user) return json(res, 401, { error: 'signed out' });
      const app = url.searchParams.get('app') === '1';
      if (app && !appSite) return json(res, 404, { error: 'the app is off' });
      const placeId = app ? 0 : Number(url.searchParams.get('placeId'));
      if (!Number.isSafeInteger(placeId) || placeId < 0) return json(res, 400, { error: 'bad place' });
      if (missingClientFiles(dir).length) return json(res, 503, { error: 'not built' });
      const place = app ? { name: '', creator: '', icon: null, leaveUrl: '/home' } : placeOf(placeId);
      if (!place) return json(res, 404, { error: 'no such place' });
      return json(res, 200, {
        placeId,
        app,
        appSite,
        place: { name: place.name, creator: place.creator, icon: place.icon },
        leaveUrl: place.leaveUrl,
        user: { id: user.id, name: user.username, ...accountOf(user) },
        baseHost: origins.base,
        apiUrl: origins.api,
        cookieDomain: origins.domain,
        cookies: `.ROBLOSECURITY=${mintToken(user.id)}`,
        relayUrl,
        realtimeUrl: origins.realtime,
        notificationsUrl: origins.notifications,
        voice: voiceUrl && canUseVoice(user.id) ? { url: voiceUrl } : null,
        scripts: { voice: await tag('VoiceChat.rsb'), settings: await tag('SavedSettings.rsb'), app: await tag('AppFlags.rsb'), page: await tag('NativePage.rsb'), events: await tag('Events.rsb') },
        publicKeys,
        versions: await versions(),
        engineSize: (await stat(path.join(dir, 'out', 'roblox.wasm'))).size,
      });
    }
    if (rest.startsWith('web/')) {
      const file = under(path.join(dir, 'web'), rest.slice(4));
      return file && /\.(html|js|rsb)$/.test(file) ? send(req, res, file) : false;
    }
    if (rest.startsWith('host/')) {
      const file = under(path.join(dir, 'host'), rest.slice(5));
      return file && file.endsWith('.mjs') ? send(req, res, file) : false;
    }
    if (rest.startsWith('out/') && OUT_FILES.has(rest.slice(4))) return send(req, res, path.join(dir, 'out', rest.slice(4)), await version(rest.slice(4)));
    if (rest.startsWith('content/')) {
      const file = under(path.join(dir, 'out', 'content'), rest.slice(8));
      return file ? send(req, res, file, await version('content.json')) : false;
    }
    return false;
  };
}
