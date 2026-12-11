import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LEN = 64;
const COST = { N: 16384, r: 8, p: 1 };

export function usernameValid(name) {
  if (typeof name !== 'string') return false;
  if (name.length < 3 || name.length > 20) return false;
  if (!/^[A-Za-z0-9_]+$/.test(name)) return false;
  if (name.startsWith('_') || name.endsWith('_')) return false;
  return name.split('_').length <= 2;
}

export function passwordValid(password, username) {
  if (typeof password !== 'string') return false;
  if (password.length < 8 || password.length > 200) return false;
  return password.toLowerCase() !== String(username).toLowerCase();
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LEN, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function newToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function csrfToken(secret, binding) {
  return createHmac('sha256', secret).update(`csrf:${binding}`).digest('base64url').slice(0, 12);
}

export function sameToken(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
