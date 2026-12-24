const CDN_ORIGINS = { ajax: 'ajax.aspnetcdn.com' };
const CDN_SUB = /^(?:[a-z0-9]+)$/;

export function cdnOriginHost(sub) {
  if (!CDN_SUB.test(sub)) return null;
  return CDN_ORIGINS[sub] ?? `${sub}.rbxcdn.com`;
}

export function createSite({ domain, cdnDomain, scheme, portSuffix }) {
  const host = (sub) => `${sub}.${domain}${portSuffix}`;
  const origin = (sub) => `${scheme}://${host(sub)}`;
  const cdnHost = (sub) => `${sub}.${cdnDomain}${portSuffix}`;
  const cdnOrigin = (sub) => `${scheme}://${cdnHost(sub)}`;

  function absolute(prefix, slashes, target) {
    if (prefix) return `${scheme}:${slashes}${target}`;
    return `${slashes}${target}`;
  }

  function rewrite(text) {
    return text
      .replace(/(https?:)?(\/\/|\\\/\\\/)ajax\.aspnetcdn\.com\//g, (m, p, s) => `${absolute(p, s, cdnHost('ajax'))}/`)
      .replace(/"https:\/\/t"\+\((\w)%8\)\.toString\(\)\+"\.rbxcdn\.com\/"/g, (m, v) => `"${scheme}://t"+(${v}%8).toString()+".${cdnDomain}${portSuffix}/"`)
      .replace(/(https?:)?(\/\/|\\\/\\\/)([a-z0-9]+)\.rbxcdn\.com\b/g, (m, p, s, sub) => absolute(p, s, cdnHost(sub)))
      .replace(/(https?:)?(\/\/|\\\/\\\/)((?:[a-z0-9-]+\.)*?[a-z0-9-]+)\.roblox\.com/g, (m, p, s, sub) => {
        return absolute(p, s, host(sub === 'web' ? 'www' : sub));
      })
      .replace(/"https:\/\/chat\."\+(\w+)\.domain\b/g, (m, data) => `${data}.chatdomain`)
      .replaceAll('dialogLayout.isGameBannerEnabled', '(dialogLayout.bannerType===1)')
      .replace(/(["'])(\.?)roblox\.com\1/g, (m, q, dot) => `${q}${dot}${domain}${q}`);
  }

  function hostName(hostHeader) {
    return String(hostHeader ?? '').toLowerCase().replace(/:\d+$/, '');
  }

  function subdomainOf(hostHeader) {
    const name = hostName(hostHeader);
    if (name === domain || name === 'roblox.com') return '';
    if (name.endsWith('.roblox.com')) return name.slice(0, -'.roblox.com'.length);
    if (!name.endsWith(`.${domain}`)) return null;
    return name.slice(0, -domain.length - 1);
  }

  function cdnSubdomainOf(hostHeader) {
    const name = hostName(hostHeader);
    if (!name.endsWith(`.${cdnDomain}`)) return null;
    const sub = name.slice(0, -cdnDomain.length - 1);
    return CDN_SUB.test(sub) ? sub : null;
  }

  function isSiteOrigin(value) {
    try {
      const url = new URL(value);
      return url.protocol === `${scheme}:` && subdomainOf(url.host) !== null && cdnSubdomainOf(url.host) === null;
    } catch {
      return false;
    }
  }

  return { domain, cdnDomain, host, origin, cdnHost, cdnOrigin, rewrite, subdomainOf, cdnSubdomainOf, isSiteOrigin };
}
