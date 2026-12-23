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
  return {
    domain,
    cdnDomain: env.CDN_DOMAIN ?? `cdn.${domain}`,
    scheme,
    port,
    host: env.HOST ?? '127.0.0.1',
    portSuffix: publicPort && !defaultPort ? `:${publicPort}` : '',
    webclientDir: env.WEBCLIENT_DIR ?? path.join(root, '..', 'webclient2018'),
    vendorDir: env.VENDOR_DIR ?? path.join(root, 'vendor'),
    rccUrl: env.RCC_URL ?? 'http://127.0.0.1:64989/',
    rccAccessKey: env.RCC_ACCESS_KEY ?? null,
    gameAddress: env.GAME_ADDRESS ?? '127.0.0.1',
    gamePorts: (env.GAME_PORTS ?? '53640-53700').split('-').map(Number),
    gameDir: env.GAME_DIR ?? path.join(root, 'game'),
    keysDir: env.KEYS_DIR ?? path.join(root, 'data', 'keys'),
    assetCacheDir: env.ASSET_CACHE_DIR ?? path.join(root, 'data', 'assets'),
    relayCert: env.RELAY_TLS_CERT ?? null,
    relayKey: env.RELAY_TLS_KEY ?? null,
    dbFile: env.DB_PATH ?? path.join(root, 'data', 'site2018.sqlite'),
    secret: env.SITE_SECRET ?? randomBytes(32).toString('hex'),
    securityKeys: list(env.SECURITY_KEYS ?? '2e427f51c4dab762fe9e3471c6cfa1650841723b'),
    md5Hashes: list(env.MD5_HASHES ?? '237bf2e7ef609985ef26fc502504ef41'),
    securityVersions: list(env.SECURITY_VERSIONS ?? '237bf2e7ef609985ef26fc502504ef41'),
    relayAllow: env.RELAY_ALLOW ?? `tcp:${domain}:${port},tcp:*.${domain}:${port},tcp:roblox.com:80,tcp:roblox.com:443,tcp:*.roblox.com:80,tcp:*.roblox.com:443,udp:127.0.0.1:53640-53700`,
  };
}

function list(value) {
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}
