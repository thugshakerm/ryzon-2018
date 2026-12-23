import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';

function covers(file, domain) {
  try {
    const cert = new X509Certificate(fs.readFileSync(file));
    return cert.validTo && Date.parse(cert.validTo) > Date.now() && [`www.${domain}`, 'assetgame.roblox.com'].every((host) => cert.checkHost(host));
  } catch {
    return false;
  }
}

export function loadRelayTls({ dir, domain, certFile, keyFile }) {
  let cert = certFile;
  let key = keyFile;
  if (!cert || !key) {
    fs.mkdirSync(dir, { recursive: true });
    cert = path.join(dir, 'relay-cert.pem');
    key = path.join(dir, 'relay-key.pem');
    if (!fs.existsSync(key) || !covers(cert, domain)) {
      execFileSync('openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
        '-keyout', key, '-out', cert, '-subj', `/CN=${domain}`,
        '-addext', `subjectAltName=DNS:${domain},DNS:*.${domain},DNS:*.api.${domain},DNS:roblox.com,DNS:*.roblox.com,DNS:*.api.roblox.com`,
      ], { stdio: 'ignore' });
    }
  }
  const context = tls.createSecureContext({ cert: fs.readFileSync(cert), key: fs.readFileSync(key), minVersion: 'TLSv1', ciphers: 'DEFAULT:@SECLEVEL=0' });
  return { context, certPem: fs.readFileSync(cert, 'utf8') };
}
