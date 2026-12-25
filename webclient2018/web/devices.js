const DEFAULT = { id: '', name: 'Default' };
const KINDS = { Input: 'audioinput', Output: 'audiooutput' };
const KEY = 'voice-devices';

export function listDevices(all, kind) {
  const found = all.filter((d) => d.kind === kind && d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  return [DEFAULT, ...found.map((d) => ({ id: d.deviceId, name: d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') }))];
}

export function createDevices({ onList, media = globalThis.navigator?.mediaDevices, storage = globalThis.localStorage, canSwitchOutput = typeof AudioContext === 'function' && 'setSinkId' in AudioContext.prototype }) {
  const chosen = { Input: '', Output: '' };
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    for (const type of Object.keys(chosen)) if (typeof saved?.[type] === 'string') chosen[type] = saved[type];
  } catch {
    storage?.removeItem(KEY);
  }
  let lists = { Input: [DEFAULT], Output: [DEFAULT] };

  function publish() {
    const out = {};
    for (const [type, list] of Object.entries(lists)) {
      const at = list.findIndex((d) => d.id === chosen[type]);
      out[type] = { names: list.map((d) => d.name), guids: list.map((d) => d.id), selected: Math.max(0, at) + 1 };
    }
    onList(out);
  }

  async function refresh() {
    const all = (await media?.enumerateDevices?.().catch(() => [])) ?? [];
    lists = { Input: listDevices(all, KINDS.Input), Output: canSwitchOutput ? listDevices(all, KINDS.Output) : [DEFAULT] };
    publish();
  }

  media?.addEventListener?.('devicechange', refresh);
  return {
    refresh,
    current: (type) => (lists[type].some((d) => d.id === chosen[type]) ? chosen[type] : ''),
    preferred: (type) => chosen[type],
    choose(type, id) {
      if (!lists[type]?.some((d) => d.id === id)) return false;
      chosen[type] = id;
      storage?.setItem(KEY, JSON.stringify(chosen));
      return true;
    },
  };
}
