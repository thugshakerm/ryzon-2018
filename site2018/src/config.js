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
    gameAddress: env.GAME_ADDRESS ?? '127.0.0.1',
    gamePorts: (env.GAME_PORTS ?? '53640-53700').split('-').map(Number),
    gameDir: env.GAME_DIR ?? path.join(root, 'game'),
    keysDir: env.KEYS_DIR ?? path.join(root, 'data', 'keys'),
    dbFile: env.DB_PATH ?? path.join(root, 'data', 'site2018.sqlite'),
    secret: env.SITE_SECRET ?? randomBytes(32).toString('hex'),
    relayAllow: env.RELAY_ALLOW ?? `tcp:${domain}:${port},tcp:*.${domain}:${port},udp:127.0.0.1:53640-53700`,
  };
}
