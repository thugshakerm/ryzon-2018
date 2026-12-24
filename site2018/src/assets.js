import fs from 'node:fs';
import path from 'node:path';
import { toEra } from './assetcompat.js';

const MAX_ASSET_BYTES = 64 * 1024 * 1024;
const MAX_VERSION_PROBES = 24;
const FIRST_PROBES = [1, 2, 4, 8, 16];
const TRIES = 4;
const TIMEOUT = 60000;

export function createAssetCache({ dir, source = 'https://assetdelivery.roblox.com/v1/asset/?id=', fetchImpl = fetch, cutoff = Date.parse('2019-01-01T00:00:00Z'), retryMs = 500, log = () => {} }) {
  const inflight = new Map();
  let failures = 0;

  function file(id) {
    return path.join(dir, `${id}`);
  }

  async function request(id, version) {
    let r;
    for (let attempt = 1; ; attempt++) {
      let problem;
      try {
        r = await fetchImpl(`${source}${id}${version ? `&version=${version}` : ''}`, { redirect: 'follow', headers: { 'User-Agent': 'Roblox/WinInet' }, signal: AbortSignal.timeout(TIMEOUT) });
        if (r.status !== 429 && r.status < 500) break;
        await r.body?.cancel();
        problem = `Roblox answered ${r.status}`;
      } catch (err) {
        problem = err.cause?.message || err.message;
      }
      if (attempt === TRIES) throw new Error(problem);
      await new Promise((resolve) => setTimeout(resolve, retryMs * 2 ** (attempt - 1)));
    }
    if (!r.ok) {
      await r.body?.cancel();
      return null;
    }
    return { r, date: Date.parse(r.headers.get('last-modified') ?? '') };
  }

  async function read({ r }) {
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > MAX_ASSET_BYTES) {
      await r.body?.cancel();
      return null;
    }
    const body = Buffer.from(await r.arrayBuffer());
    return body.length > MAX_ASSET_BYTES ? null : body;
  }

  async function eraVersion(id) {
    let low = 0;
    let high = 0;
    let best = null;
    for (const [n, found] of (await Promise.all(FIRST_PROBES.map((v) => request(id, v)))).entries()) {
      if (found && found.date < cutoff && !high) {
        await best?.r.body?.cancel();
        best = found;
        low = FIRST_PROBES[n];
      } else {
        await found?.r.body?.cancel();
        high ||= FIRST_PROBES[n];
      }
    }
    for (let i = 0, step = FIRST_PROBES.at(-1); i < MAX_VERSION_PROBES && !(high && high - low <= 1); i++) {
      const version = high ? (low + high) >> 1 : low + step;
      const found = await request(id, version);
      if (found && found.date < cutoff) {
        await best?.r.body?.cancel();
        best = found;
        low = version;
        step *= 2;
      } else {
        await found?.r.body?.cancel();
        high = version;
      }
    }
    return best;
  }

  async function download(id) {
    const latest = await request(id);
    if (!latest) return null;
    let chosen = latest;
    if (latest.date >= cutoff) {
      const older = await eraVersion(id);
      if (older) {
        await latest.r.body?.cancel();
        chosen = older;
      }
    }
    const raw = await read(chosen);
    if (!raw) return null;
    const body = toEra(raw);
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
      inflight.set(id, download(id).catch((err) => {
        failures++;
        log(`asset ${id} could not be downloaded: ${err.message}`);
        return null;
      }).finally(() => inflight.delete(id)));
    }
    return inflight.get(id);
  }

  return { get, failures: () => failures };
}
