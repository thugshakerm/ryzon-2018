import fs from 'node:fs';
import path from 'node:path';

const MAX_ASSET_BYTES = 64 * 1024 * 1024;

export function createAssetCache({ dir, source = 'https://assetdelivery.roblox.com/v1/asset/?id=', fetchImpl = fetch }) {
  const inflight = new Map();

  function file(id) {
    return path.join(dir, `${id}`);
  }

  async function download(id) {
    const r = await fetchImpl(`${source}${id}`, { redirect: 'follow', headers: { 'User-Agent': 'Roblox/WinInet' } });
    if (!r.ok) return null;
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > MAX_ASSET_BYTES) return null;
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > MAX_ASSET_BYTES) return null;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file(id)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, file(id));
    return body;
  }

  async function get(id) {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    try {
      return fs.readFileSync(file(id));
    } catch {
    }
    if (!inflight.has(id)) {
      inflight.set(id, download(id).catch(() => null).finally(() => inflight.delete(id)));
    }
    return inflight.get(id);
  }

  return { get };
}
