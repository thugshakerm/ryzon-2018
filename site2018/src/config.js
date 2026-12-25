import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(env = process.env) {
  const scheme = env.SITE_SCHEME ?? 'http';
  const port = Number(env.PORT ?? 8080);
  const publicPort = env.PUBLIC_PORT ?? String(port);
  const defaultPort = (scheme === 'http' && publicPort === '80') || (scheme === 'https' && publicPort === '443');
  const domain = env.SITE_DOMAIN ?? 'ryzon18.test';
  const gameAddress = env.GAME_ADDRESS ?? '127.0.0.1';
  const gamePorts = (env.GAME_PORTS ?? '53640-53700').split('-').map(Number);
  return {
    domain,
    cdnDomain: env.CDN_DOMAIN ?? `cdn.${domain}`,
    scheme,
    port,
    host: env.HOST ?? '127.0.0.1',
    tlsPort: env.TLS_PORT ? Number(env.TLS_PORT) : null,
    trustProxy: env.TRUST_PROXY === '1',
    portSuffix: publicPort && !defaultPort ? `:${publicPort}` : '',
    appSite: String(env.SITE_AS_APP ?? 'off').toLowerCase() === 'on',
    webclientDir: env.WEBCLIENT_DIR ?? path.join(root, '..', 'webclient2018'),
    vendorDir: env.VENDOR_DIR ?? path.join(root, 'vendor'),
    rccUrl: env.RCC_URL ?? 'http://127.0.0.1:64989/',
    newsFile: env.NEWS_FILE ?? path.join(root, 'data', 'news.json'),
    thumbnailRccUrl: env.THUMBNAIL_RCC_URL || null,
    thumbnailDir: env.THUMBNAIL_DIR ?? path.join(root, 'data', 'thumbnails'),
    rccAccessKey: env.RCC_ACCESS_KEY ?? null,
    gameAddress,
    gamePorts,
    emblemDir: env.EMBLEM_DIR ?? path.join(root, 'data', 'emblems'),
    gameDir: env.GAME_DIR ?? path.join(root, 'game'),
    keysDir: env.KEYS_DIR ?? path.join(root, 'data', 'keys'),
    assetCacheDir: env.ASSET_CACHE_DIR ?? path.join(root, 'data', 'assets'),
    relayCert: env.RELAY_TLS_CERT ?? null,
    relayKey: env.RELAY_TLS_KEY ?? null,
    economy: {
      startingRobux: whole(env.STARTING_ROBUX, 0),
      membership: Math.min(3, whole(env.DEFAULT_MEMBERSHIP, 1)),
      pendingMinutes: whole(env.SALE_PENDING_MINUTES, 3),
      stockScale: Number(env.LIMITED_STOCK_SCALE) > 0 ? Number(env.LIMITED_STOCK_SCALE) : 0.01,
    },
    dbFile: env.DB_PATH ?? path.join(root, 'data', 'site2018.sqlite'),
    mail: {
      host: env.MAIL_HOST || null,
      port: Number(env.MAIL_PORT || 587),
      user: env.MAIL_USER || null,
      password: env.MAIL_PASSWORD ?? '',
      from: env.MAIL_FROM || env.MAIL_USER || null,
    },
    voiceChat: String(env.VOICE_CHAT ?? 'on').toLowerCase() !== 'off',
    secret: env.SITE_SECRET ?? randomBytes(32).toString('hex'),
    securityKeys: list(env.SECURITY_KEYS ?? '2e427f51c4dab762fe9e3471c6cfa1650841723b'),
    md5Hashes: list(env.MD5_HASHES ?? '237bf2e7ef609985ef26fc502504ef41'),
    securityVersions: list(env.SECURITY_VERSIONS ?? '237bf2e7ef609985ef26fc502504ef41'),
    relayAllow: env.RELAY_ALLOW ?? defaultRelayRules({ domain, ports: [port, Number(publicPort) || port, 80, 443], gameAddress, gamePorts }),
  };
}

function defaultRelayRules({ domain, ports, gameAddress, gamePorts }) {
  const site = [...new Set(ports)].flatMap((p) => [`tcp:${domain}:${p}`, `tcp:*.${domain}:${p}`]);
  const roblox = [80, 443].flatMap((p) => [`tcp:roblox.com:${p}`, `tcp:*.roblox.com:${p}`]);
  return [...site, ...roblox, `udp:${gameAddress}:${gamePorts[0]}-${gamePorts[1] ?? gamePorts[0]}`].join(',');
}

function whole(value, fallback) {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

function list(value) {
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}
