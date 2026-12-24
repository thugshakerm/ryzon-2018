import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const STATUS = { waiting: 0, loading: 1, joining: 2, failed: 4, full: 6 };

export function gameServerJob({ id, placeId, port, baseUrl, address, apiKey, maxPlayers = 30 }) {
  return JSON.stringify({
    Mode: 'GameServer',
    GameId: id,
    Settings: {
      Type: 'GameServer',
      PlaceId: placeId,
      CreatorId: 1,
      CreatorType: 'User',
      UniverseId: placeId,
      PlaceVersion: 1,
      GameId: id,
      JobId: id,
      MachineAddress: address,
      PreferredPort: port,
      MaxPlayers: maxPlayers,
      MaxGameInstances: 1,
      PreferredPlayerCapacity: maxPlayers,
      GsmInterval: 5,
      MatchmakingContextId: 1,
      DataCenterId: '1',
      ApiKey: apiKey,
      BaseUrl: baseUrl,
      GameCode: '',
    },
    Arguments: {},
  });
}

export function createGameServers({ rcc, baseUrl, address, apiKey, ports, expiration = 6 * 60 * 60, log = () => {}, players = () => null, onClosed = () => {}, idleMs = 5 * 60 * 1000, checkMs = 5000 }) {
  const jobs = new Map();
  const used = new Set();
  const cleared = Promise.resolve(rcc.closeAllJobs?.())
    .then(() => log('closed leftover game jobs'))
    .catch(() => {});
  const freePort = () => {
    for (let p = ports[0]; p <= ports[1]; p++) if (!used.has(p)) return p;
    return null;
  };
  function start(placeId) {
    const port = freePort();
    if (port === null) return null;
    const job = { id: randomUUID(), placeId, port, state: 'loading', error: null, started: Date.now() };
    used.add(port);
    jobs.set(placeId, job);
    const script = gameServerJob({ id: job.id, placeId, port, baseUrl, address, apiKey });
    cleared
      .then(() => rcc.openJob({ id: job.id, expiration, name: job.id, script, args: [] }))
      .then(() => { job.state = 'running'; log(`game job ${job.id} place ${placeId} on ${port}`); })
      .catch((e) => {
        job.state = 'failed';
        job.error = e.message;
        used.delete(port);
        log(`game job ${job.id} place ${placeId} failed: ${e.message}`);
      });
    return job;
  }
  let checked = 0;
  let checking = null;
  function close(job, reason) {
    if (jobs.get(job.placeId) === job) jobs.delete(job.placeId);
    used.delete(job.port);
    onClosed(job.id);
    log(`game job ${job.id} place ${job.placeId} ${reason}`);
  }
  async function check() {
    const running = [...jobs.values()].filter((j) => j.state === 'running');
    if (!running.length || !rcc.jobIds) return;
    let alive;
    try {
      alive = new Set(await rcc.jobIds());
    } catch (e) {
      if (/timed out/.test(e.message)) return;
      alive = new Set();
    }
    for (const job of running) {
      if (!alive.has(job.id)) {
        close(job, 'is gone');
        continue;
      }
      const count = players(job.id);
      if (count === null || count > 0) job.busy = Date.now();
      else if (Date.now() - Math.max(job.busy ?? 0, job.started) > idleMs) {
        close(job, 'closed: empty');
        rcc.closeJob(job.id).catch(() => {});
      }
    }
  }
  function verify() {
    if (checking) return checking;
    if (Date.now() - checked < checkMs) return Promise.resolve();
    checking = check().finally(() => {
      checked = Date.now();
      checking = null;
    });
    return checking;
  }
  return {
    jobs,
    verify,
    request(placeId) {
      let job = jobs.get(placeId);
      if (!job || job.state === 'failed') job = start(placeId);
      if (!job) return { status: STATUS.full, job: null };
      return { status: job.state === 'running' ? STATUS.joining : STATUS.waiting, job };
    },
    async shutdown(placeId) {
      const job = jobs.get(placeId);
      if (!job) return false;
      await Promise.resolve(rcc.closeJob(job.id)).catch(() => {});
      close(job, 'was shut down');
      return true;
    },
    async kick(jobId, userId) {
      const job = [...jobs.values()].find((j) => j.id === jobId);
      if (!job || !Number.isSafeInteger(userId)) return false;
      try {
        await rcc.execute(job.id, 'EvictPlayer', JSON.stringify({ Mode: 'EvictPlayer', MessageVersion: 1, Settings: { PlayerId: userId } }));
        return true;
      } catch (e) {
        log(`could not remove user ${userId} from ${job.id}: ${e.message}`);
        return false;
      }
    },
    find(jobId) {
      for (const j of jobs.values()) if (j.id === jobId) return j;
      return null;
    },
  };
}

export function loadPlace(dir, placeId) {
  if (!Number.isSafeInteger(placeId) || placeId <= 0) return null;
  for (const ext of ['rbxlx', 'rbxl']) {
    try {
      return fs.readFileSync(path.join(dir, `${placeId}.${ext}`));
    } catch {}
  }
  return null;
}

export function clientTicket(joinKeys, { userId, userName, characterAppearanceId = userId, jobId, now = new Date() }) {
  const ts = `${now.getUTCMonth() + 1}/${now.getUTCDate()}/${now.getUTCFullYear()} ${((now.getUTCHours() + 11) % 12) + 1}:${String(now.getUTCMinutes()).padStart(2, '0')}:${String(now.getUTCSeconds()).padStart(2, '0')} ${now.getUTCHours() < 12 ? 'AM' : 'PM'}`;
  const sig1 = joinKeys.signRaw(`${userId}\n${userName}\n${characterAppearanceId}\n${jobId}\n${ts}`, 'rbxsig2', 'sha1');
  const sig2 = joinKeys.signRaw(`${userId}\n${jobId}\n${ts}`, 'rbxsig2', 'sha1');
  return `${ts};${sig1};${sig2};2`;
}
