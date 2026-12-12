import { createPublicKey, createSign, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KINDS = [
  { name: 'rbxsig', bits: 1024, hash: 'sha1' },
  { name: 'rbxsig2', bits: 2048, hash: 'sha256' },
];

function load(dir, kind) {
  const file = path.join(dir, `${kind.name}.pem`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: kind.bits, publicExponent: 65537 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, pem, { mode: 0o600 });
  return pem;
}

export function createJoinKeys(dir) {
  const keys = KINDS.map((kind) => {
    const privatePem = load(dir, kind);
    const publicPem = createPublic(privatePem);
    return { ...kind, privatePem, publicPem };
  });
  return {
    publicKeys: keys.map((k) => k.publicPem),
    signRaw(text, name = 'rbxsig', hash = null) {
      const k = keys.find((x) => x.name === name);
      return createSign(hash ?? k.hash).update(text).sign(k.privatePem, 'base64');
    },
    sign(body, name = 'rbxsig') {
      const k = keys.find((x) => x.name === name);
      const script = `\r\n${body}`;
      const sig = createSign(k.hash).update(script).sign(k.privatePem, 'base64');
      return `--${k.name}%${sig}%${script}`;
    },
  };
}

function createPublic(privatePem) {
  return createPublicKey(privatePem).export({ type: 'spki', format: 'pem' }).trim();
}
