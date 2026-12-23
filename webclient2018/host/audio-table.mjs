const SLOTS = 8192;
const WORDS = 64;
const HEADER = 64;
const HANDLE = 0x40000000;
const NAME_AT = 32;
const NAME_BYTES = 128;

export const KINDS = { system: 1, group: 2, sound: 3, channel: 4, dsp: 5, connection: 6 };
const INTS = { kind: 1, sound: 2, group: 3, parent: 4, loop: 5, paused: 6, stopped: 7, mode: 8, mute: 9, userdata: 10, type: 11, owner: 12, order: 13, callback: 14 };
const FLOATS = { volume: 16, frequency: 17, lengthMs: 18 };
const DOUBLES = { startedAt: 10, position: 11 };
const PARAMS = 24;

export const createAudioBuffer = () => new SharedArrayBuffer((HEADER + SLOTS * WORDS) * 4);
export const now = () => performance.timeOrigin + performance.now();

export function openAudioTable(buffer) {
  const i32 = new Int32Array(buffer);
  const f32 = new Float32Array(buffer);
  const f64 = new Float64Array(buffer);
  const u8 = new Uint8Array(buffer);

  function slotOf(handle) {
    if ((handle & 0xc000000f) !== HANDLE) return -1;
    const index = (handle >>> 4) & (SLOTS - 1);
    const at = HEADER + index * WORDS;
    return Atomics.load(i32, at) === ((handle >>> 17) & 0x1fff) && Atomics.load(i32, at + INTS.kind) ? at : -1;
  }

  class Entry {
    constructor(at, handle) {
      this.at = at;
      this.handle = handle;
    }

    param(index, value) {
      if (index < 0 || index >= 8) return 0;
      if (value !== undefined) f32[this.at + PARAMS + index] = value;
      return f32[this.at + PARAMS + index];
    }

    get name() {
      const start = (this.at + NAME_AT) * 4;
      const end = u8.indexOf(0, start);
      return String.fromCharCode(...u8.slice(start, Math.min(end, start + NAME_BYTES)));
    }

    set name(text) {
      const start = (this.at + NAME_AT) * 4;
      for (let i = 0; i < NAME_BYTES; i++) u8[start + i] = i < NAME_BYTES - 1 && i < text.length ? text.charCodeAt(i) & 0x7f : 0;
    }
  }
  for (const [name, offset] of Object.entries(INTS)) {
    Object.defineProperty(Entry.prototype, name, { get() { return Atomics.load(i32, this.at + offset); }, set(v) { Atomics.store(i32, this.at + offset, v | 0); } });
  }
  for (const [name, offset] of Object.entries(FLOATS)) {
    Object.defineProperty(Entry.prototype, name, { get() { return f32[this.at + offset]; }, set(v) { f32[this.at + offset] = v; } });
  }
  for (const [name, offset] of Object.entries(DOUBLES)) {
    Object.defineProperty(Entry.prototype, name, { get() { return f64[this.at / 2 + offset]; }, set(v) { f64[this.at / 2 + offset] = v; } });
  }

  const get = (handle) => {
    const at = slotOf(handle);
    return at < 0 ? null : new Entry(at, handle);
  };

  function rate(channel) {
    const sound = get(channel.sound);
    return sound?.frequency > 0 ? channel.frequency / sound.frequency : 1;
  }

  function rawPosition(channel) {
    return channel.paused ? channel.position : channel.position + (now() - channel.startedAt) * rate(channel);
  }

  function live(channel) {
    if (channel.stopped) return false;
    const sound = get(channel.sound);
    if (!sound) return false;
    return Boolean(channel.loop) || !(sound.lengthMs > 0) || rawPosition(channel) < sound.lengthMs;
  }

  function position(channel) {
    const length = get(channel.sound)?.lengthMs ?? 0;
    const at = Math.max(0, rawPosition(channel));
    return length > 0 ? (channel.loop ? at % length : Math.min(at, length)) : at;
  }

  function seek(channel, ms) {
    channel.position = ms;
    channel.startedAt = now();
  }

  function locked(work) {
    while (Atomics.compareExchange(i32, 0, 0, 1) !== 0);
    try {
      return work();
    } finally {
      Atomics.store(i32, 0, 0);
    }
  }

  function make(kind, fields = {}) {
    return locked(() => {
      for (let tries = 0; tries < SLOTS; tries++) {
        const index = i32[1];
        i32[1] = (index + 1) % SLOTS;
        const at = HEADER + index * WORDS;
        const old = i32[at + INTS.kind];
        if (old && !(old === KINDS.channel && !live(new Entry(at, 0)))) continue;
        const generation = (i32[at] + 1) & 0x1fff;
        Atomics.store(i32, at + INTS.kind, 0);
        Atomics.store(i32, at, generation);
        i32.fill(0, at + 2, at + WORDS);
        const entry = new Entry(at, HANDLE | (generation << 17) | (index << 4));
        Object.assign(entry, { volume: 1, mode: 1, ...fields });
        Atomics.store(i32, at + INTS.kind, KINDS[kind]);
        i32[2] = Math.max(i32[2], index + 1);
        return entry.handle;
      }
      return 0;
    });
  }

  function release(handle) {
    const entry = get(handle);
    if (entry) entry.kind = 0;
    return Boolean(entry);
  }

  function nextLoaded() {
    for (let left = Atomics.load(i32, 5); left > 0; left = Atomics.load(i32, 5)) {
      if (Atomics.compareExchange(i32, 5, left, left - 1) !== left) continue;
      for (const sound of list('sound', (e) => e.callback && !e.type)) {
        if (Atomics.compareExchange(i32, sound.at + INTS.type, 0, 1) === 0) return sound.handle;
      }
    }
    return 0;
  }

  function list(kind, test = () => true) {
    const found = [];
    for (let index = 0; index < i32[2]; index++) {
      const at = HEADER + index * WORDS;
      if (Atomics.load(i32, at + INTS.kind) !== KINDS[kind]) continue;
      const entry = new Entry(at, HANDLE | (i32[at] << 17) | (index << 4));
      if (test(entry)) found.push(entry);
    }
    return found;
  }

  return { nextLoaded, announce: () => Atomics.add(i32, 5, 1), get, make, release, list, live, position, seek, rate, root: (value) => (value === undefined ? Atomics.load(i32, 3) : Atomics.store(i32, 3, value)), system: (value) => (value === undefined ? Atomics.load(i32, 4) : Atomics.store(i32, 4, value)) };
}
