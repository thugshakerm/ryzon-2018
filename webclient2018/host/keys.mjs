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
