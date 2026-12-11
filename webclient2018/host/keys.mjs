const BEGIN = '-----BEGIN PUBLIC KEY-----';

function find(bytes, text, from) {
  const needle = new TextEncoder().encode(text);
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function replacePublicKeys(image, keys) {
  const replaced = [];
  if (!keys?.length) return replaced;
  const end = '-----END PUBLIC KEY-----';
  let at = 0;
  const slots = [];
  while ((at = find(image, BEGIN, at)) >= 0) {
    const stop = find(image, end, at);
    if (stop < 0) break;
    slots.push([at, stop + end.length]);
    at = stop;
  }
  for (const key of keys) {
    const pem = new TextEncoder().encode(key.trim());
    const slot = slots.find(([a, b]) => b - a === pem.length);
    if (!slot) throw new Error(`no ${pem.length}-byte public key in the image to replace`);
    image.set(pem, slot[0]);
    slots.splice(slots.indexOf(slot), 1);
    replaced.push(slot[0]);
  }
  return replaced;
}

const TRUSTED = ['robloxlabs.com', '.robloxlabs.com'];

export function trustDomain(image, domain) {
  if (!domain) return;
  const host = domain.split(':')[0].toLowerCase();
  if (host.length > TRUSTED[0].length || !/^[a-z0-9.-]+$/.test(host)) throw new Error(`site domain ${host} is longer than ${TRUSTED[0].length} characters`);
  for (const [old, now] of [[TRUSTED[0], host], [TRUSTED[1], `.${host}`]]) {
    const at = find(image, `\0${old}\0`, 0);
    if (at < 0) throw new Error(`no ${old} in the image`);
    const bytes = new Uint8Array(old.length);
    bytes.set(new TextEncoder().encode(now));
    image.set(bytes, at + 1);
  }
}
