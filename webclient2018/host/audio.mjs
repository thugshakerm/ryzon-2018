import { createAudioBuffer, now, openAudioTable } from './audio-table.mjs';
import { soundInfo } from './duration.mjs';

const decoder = new TextDecoder();
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const toFloat = (b) => { u32[0] = b; return f32[0]; };

const FMOD_OK = 0;
const FMOD_ERR_INVALID_HANDLE = 30;
const FMOD_VERSION = 0x00011009;
const FMOD_INIT_RIGHTHANDED = 0x4;
const FMOD_NONBLOCKING = 0x10000;
const FMOD_3D = 0x10;
const FMOD_3D_LINEARROLLOFF = 0x00200000;
const CONNECTION = 0x1000;
const CALL_LOADED = 0x100;
const CALL_CALLBACK = 0x101;
const FMOD_OPENMEMORY = 0x800;
const FMOD_OPENMEMORY_POINT = 0x10000000;
const FMOD_LOOP_NORMAL = 0x2;
const FMOD_TIMEUNIT_MS = 1;
const FMOD_TIMEUNIT_PCM = 2;
const SAMPLE_RATE = 48000;

export function createAudio({ memory, getExports, log, sink = () => {}, readFile = () => null, buffer = createAudioBuffer() }) {
  const dv = () => new DataView(memory.buffer);
  const cstr = (p) => {
    const m = new Uint8Array(memory.buffer);
    let e = p;
    while (m[e]) e++;
    return decoder.decode(m.slice(p, e));
  };
  const table = openAudioTable(buffer);
  const { get, make } = table;
  const put32 = (p, v) => { if (p) dv().setUint32(p, v >>> 0, true); };
  const putF = (p, v) => { if (p) dv().setFloat32(p, v, true); };
  const put8 = (p, v) => { if (p) dv().setUint8(p, v ? 1 : 0); };

  const known = (work) => (a) => {
    const entry = get(a[0]);
    return entry && (entry.kind !== 4 || table.live(entry)) ? work(entry, a) ?? FMOD_OK : FMOD_ERR_INVALID_HANDLE;
  };
  const vector = (p) => {
    if (!p) return null;
    const d = dv();
    return [d.getFloat32(p, true), d.getFloat32(p + 4, true), d.getFloat32(p + 8, true) * (get(table.system())?.type & FMOD_INIT_RIGHTHANDED ? 1 : -1)];
  };
  const putText = (p, size, text) => {
    if (!p || size <= 0) return;
    const m = new Uint8Array(memory.buffer, p, size);
    const n = Math.min(text.length, size - 1);
    for (let i = 0; i < n; i++) m[i] = text.charCodeAt(i) & 0x7f;
    m[n] = 0;
  };
  const alive = (group) => table.list('channel', (c) => (!group || c.group === group) && table.live(c));
  const childGroups = (parent) => table.list('group', (g) => g.parent === parent);
  const chain = (owner) => table.list('dsp', (e) => e.owner === owner).sort((p, q) => q.order - p.order);
  const openState = (a) => { put32(a[1], 0); put32(a[2], 100); put8(a[3], false); put8(a[4], false); return get(a[0]) ? FMOD_OK : FMOD_ERR_INVALID_HANDLE; };
  const sendMode = (o) => sink('mode', { id: o.handle, spatial: Boolean(o.mode & FMOD_3D), linear: Boolean(o.mode & FMOD_3D_LINEARROLLOFF) });

  function stop(o) {
    if (o.kind === 2) {
      for (const c of alive(o.handle)) stop(c);
      for (const g of childGroups(o.handle)) stop(g);
      return;
    }
    o.stopped = 1;
    sink('stop', { id: o.handle });
  }

  const fns = {
    FMOD_Debug_Initialize: () => FMOD_OK,
    FMOD_Memory_GetStats: (a) => { put32(a[0], 0); put32(a[1], 0); return FMOD_OK; },
    FMOD_Roblox_getVersion0x00011009: () => FMOD_VERSION,
    FMOD_System_Create: (a) => {
      table.system(make('system'));
      table.root(make('group', { name: 'master' }));
      put32(a[0], table.system());
      return FMOD_OK;
    },
    FMOD_Sound_GetOpenState: openState,
    FMOD_Sound_GetUserData: known((o, a) => put32(a[1], o.userdata)),
    'System::getVersion': (a) => { put32(a[1], FMOD_VERSION); return FMOD_OK; },
    'System::getNumDrivers': (a) => { put32(a[1], 1); return FMOD_OK; },
    'System::getDriver': (a) => { put32(a[1], 0); return FMOD_OK; },
    'System::getDriverInfo': (a) => {
      putText(a[2], a[3], 'Web Audio');
      put32(a[5], SAMPLE_RATE);
      put32(a[6], 3);
      put32(a[7], 2);
      return FMOD_OK;
    },
    'System::setOutput': () => FMOD_OK,
    'System::setDriver': () => FMOD_OK,
    'System::setSoftwareFormat': () => FMOD_OK,
    'System::getSoftwareFormat': (a) => { put32(a[1], SAMPLE_RATE); put32(a[2], 3); put32(a[3], 0); return FMOD_OK; },
    'System::init': known((o, a) => { o.type = a[2]; sink('init', { master: table.root() }); }),
    'System::set3DSettings': () => FMOD_OK,
    'System::setReverbProperties': () => FMOD_OK,
    'System::update': () => FMOD_OK,
    'System::release': () => { sink('release', {}); return FMOD_OK; },
    'System::getCPUUsage': (a) => { for (let i = 1; i <= 5; i++) putF(a[i], 0); return FMOD_OK; },
    'System::getChannelsPlaying': (a) => {
      const n = alive().length;
      put32(a[1], n);
      put32(a[2], n);
      return FMOD_OK;
    },
    'System::getChannel': (a) => { const c = alive()[a[1]]; put32(a[2], c?.handle ?? 0); return c ? FMOD_OK : FMOD_ERR_INVALID_HANDLE; },
    'System::getMasterChannelGroup': (a) => { put32(a[1], table.root()); return FMOD_OK; },
    'System::createChannelGroup': (a) => {
      const h = make('group', { name: a[1] ? cstr(a[1]) : '', parent: table.root() });
      put32(a[2], h);
      sink('nest', { id: h, parent: table.root() });
      return FMOD_OK;
    },
    'System::createDSP': (a) => { put32(a[2], make('dsp')); return FMOD_OK; },
    'System::createDSPByType': (a) => { put32(a[2], make('dsp', { type: a[1] })); return FMOD_OK; },
    'System::set3DListenerAttributes': (a) => { sink('listener', { pos: vector(a[2]), forward: vector(a[4]), up: vector(a[5]) }); return FMOD_OK; },
    'System::createSound': (a) => {
      const mode = a[2];
      const ex = a[3];
      const d = dv();
      let data = null;
      let name = '';
      if (mode & (FMOD_OPENMEMORY | FMOD_OPENMEMORY_POINT)) {
        const len = ex ? d.getUint32(ex + 4, true) : 0;
        data = new Uint8Array(memory.buffer.slice(a[1], a[1] + len));
      } else if (a[1]) {
        name = cstr(a[1]);
        data = readFile(name);
      }
      const userdata = ex && d.getUint32(ex, true) > 68 ? d.getUint32(ex + 68, true) : 0;
      const info = data && soundInfo(data);
      const h = make('sound', { name, mode, userdata, lengthMs: info?.ms ?? 0, frequency: info?.frequency ?? SAMPLE_RATE });
      if (data) sink('sound', { id: h, data, loop: !!(mode & FMOD_LOOP_NORMAL) });
      put32(a[4], h);
      const callback = ex && mode & FMOD_NONBLOCKING ? d.getUint32(ex + 52, true) : 0;
      if (callback) {
        get(h).callback = callback;
        table.announce();
      }
      return FMOD_OK;
    },
    'System::playSound': (a) => {
      const s = get(a[1]);
      if (!s) return FMOD_ERR_INVALID_HANDLE;
      const paused = a[3] & 0xff ? 1 : 0;
      const loop = s.mode & FMOD_LOOP_NORMAL ? 1 : 0;
      const h = make('channel', { sound: a[1], group: a[2] || table.root(), paused, frequency: s.frequency, loop, mode: s.mode, startedAt: now() });
      sink('play', { id: h, sound: a[1], group: a[2] || table.root(), paused: Boolean(paused), loop: Boolean(loop) });
      sendMode(get(h));
      put32(a[4], h);
      return FMOD_OK;
    },
    'Sound::release': (a) => { table.release(a[0]); sink('freeSound', { id: a[0] }); return FMOD_OK; },
    'Sound::getName': known((o, a) => putText(a[1], a[2], o.name)),
    'Sound::getLength': known((o, a) => put32(a[1], Math.round(a[2] === FMOD_TIMEUNIT_PCM ? (o.lengthMs * o.frequency) / 1000 : o.lengthMs))),
    'Sound::getOpenState': openState,
    'Sound::getDefaults': known((o, a) => { putF(a[1], o.frequency); put32(a[2], 128); }),
    'ChannelControl::setVolume': known((o, a) => { o.volume = toFloat(a[1]); sink('volume', { id: a[0], volume: o.volume }); }),
    'ChannelControl::getVolume': known((o, a) => putF(a[1], o.volume)),
    'ChannelControl::setMute': known((o, a) => { o.mute = a[1] & 0xff ? 1 : 0; sink('mute', { id: a[0], mute: Boolean(o.mute) }); }),
    'ChannelControl::getMute': known((o, a) => put8(a[1], o.mute)),
    'ChannelControl::setPaused': known((o, a) => {
      const paused = a[1] & 0xff ? 1 : 0;
      if (o.kind === 4 && paused !== o.paused) table.seek(o, table.position(o));
      o.paused = paused;
      sink('pause', { id: a[0], paused: Boolean(paused), ms: o.kind === 4 ? table.position(o) : 0 });
    }),
    'ChannelControl::getPaused': known((o, a) => put8(a[1], o.paused)),
    'ChannelControl::stop': known((o) => stop(o)),
    'ChannelControl::getSystemObject': known((o, a) => put32(a[1], table.system())),
    'ChannelControl::getMode': known((o, a) => put32(a[1], o.mode)),
    'ChannelControl::setMode': known((o, a) => {
      o.mode = a[1];
      if (a[1] & 7) o.loop = a[1] & 6 ? 1 : 0;
      sink('loop', { id: a[0], loop: Boolean(o.loop) });
      sendMode(o);
    }),
    'ChannelControl::set3DMinMaxDistance': (a) => { sink('distance', { id: a[0], min: toFloat(a[1]), max: toFloat(a[2]) }); return FMOD_OK; },
    'ChannelControl::set3DAttributes': known((o, a) => { if (a[1]) sink('position', { id: a[0], pos: vector(a[1]) }); }),
    'ChannelControl::addDSP': known((o, a) => { const e = get(a[2]); if (e) { e.owner = a[0]; e.order = Math.floor(now() % 1e9); } }),
    'ChannelControl::removeDSP': known((o, a) => { const e = get(a[1]); if (e?.owner === a[0]) e.owner = 0; }),
    'ChannelControl::getNumDSPs': known((o, a) => put32(a[1], chain(a[0]).length)),
    'ChannelControl::getDSP': known((o, a) => put32(a[2], chain(a[0])[a[1]]?.handle ?? 0)),
    'Channel::setFrequency': known((o, a) => {
      table.seek(o, table.position(o));
      o.frequency = toFloat(a[1]);
      sink('rate', { id: a[0], rate: table.rate(o) });
    }),
    'Channel::setLoopCount': known((o, a) => { o.loop = (a[1] | 0) !== 0 ? 1 : 0; sink('loop', { id: a[0], loop: Boolean(o.loop) }); }),
    'Channel::getPosition': known((o, a) => { const ms = table.position(o); put32(a[1], Math.round(a[2] === FMOD_TIMEUNIT_MS ? ms : (ms * (get(o.sound)?.frequency ?? SAMPLE_RATE)) / 1000)); }),
    'Channel::setPosition': known((o, a) => { const ms = a[2] === FMOD_TIMEUNIT_MS ? a[1] : (a[1] * 1000) / (get(o.sound)?.frequency ?? SAMPLE_RATE); table.seek(o, ms); sink('seek', { id: a[0], ms }); }),
    'Channel::setChannelGroup': known((o, a) => { o.group = a[1]; sink('group', { id: a[0], group: a[1] }); }),
    'Channel::getChannelGroup': known((o, a) => put32(a[1], o.group)),
    'Channel::getCurrentSound': known((o, a) => put32(a[1], o.sound)),
    'ChannelGroup::addGroup': known((o, a) => { const g = get(a[1]); if (g) g.parent = a[0]; sink('nest', { id: a[1], parent: a[0] }); put32(a[3], CONNECTION); }),
    'ChannelGroup::getParentGroup': known((o, a) => put32(a[1], o.parent)),
    'ChannelGroup::getNumGroups': known((o, a) => put32(a[1], childGroups(a[0]).length)),
    'ChannelGroup::getGroup': known((o, a) => put32(a[2], childGroups(a[0])[a[1]]?.handle ?? 0)),
    'ChannelGroup::getNumChannels': known((o, a) => put32(a[1], alive(a[0]).length)),
    'ChannelGroup::release': (a) => { table.release(a[0]); sink('freeGroup', { id: a[0] }); return FMOD_OK; },
    'DSP::setBypass': () => FMOD_OK,
    'DSP::release': (a) => { table.release(a[0]); return FMOD_OK; },
    'DSP::getType': known((o, a) => put32(a[1], o.type)),
    'DSP::setChannelFormat': () => FMOD_OK,
    'DSP::setParameterFloat': known((o, a) => { o.param(a[1], toFloat(a[2])); }),
    'DSP::getParameterFloat': known((o, a) => { putF(a[2], o.param(a[1])); if (a[3] && a[4] > 0) put8(a[3], false); }),
    'DSP::setParameterData': () => FMOD_OK,
    'DSP::getMeteringEnabled': (a) => { put8(a[1], false); put8(a[2], false); return FMOD_OK; },
    'DSP::setMeteringEnabled': () => FMOD_OK,
    'DSP::getMeteringInfo': (a) => {
      for (const p of [a[1], a[2]]) if (p) new Uint8Array(memory.buffer, p, 80).fill(0);
      return FMOD_OK;
    },
    'DSP::disconnectFrom': () => FMOD_OK,
    'DSP::addInput': (a) => { put32(a[2], CONNECTION); return FMOD_OK; },
  };

  let impl = null;
  function bind() {
    const x = getExports();
    impl = [];
    for (let i = 0; i < x.rt_fmod_count(); i++) {
      const name = cstr(x.rt_fmod_name(i));
      impl.push([name, fns[name] ?? null]);
    }
  }

  return {
    js_fmod(id, a0, a1, a2, a3, sp) {
      if (!impl) bind();
      if (id === CALL_LOADED) return table.nextLoaded();
      if (id === CALL_CALLBACK) return get(a0)?.callback ?? 0;
      const [name, f] = impl[id];
      if (!f) {
        log(`FMOD ${name} is not implemented`);
        return FMOD_OK;
      }
      const d = dv();
      const args = [a0, a1, a2, a3, d.getUint32(sp, true), d.getUint32(sp + 4, true), d.getUint32(sp + 8, true), d.getUint32(sp + 12, true)];
      return f(args) >>> 0;
    },
    table,
  };
}
