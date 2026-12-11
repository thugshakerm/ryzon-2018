const decoder = new TextDecoder();
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const toFloat = (b) => { u32[0] = b; return f32[0]; };

const FMOD_OK = 0;
const FMOD_ERR_INVALID_HANDLE = 30;
const FMOD_OPENMEMORY = 0x800;
const FMOD_OPENMEMORY_POINT = 0x10000000;
const FMOD_LOOP_NORMAL = 0x2;
const FMOD_TIMEUNIT_MS = 1;
const FMOD_TIMEUNIT_PCM = 2;
const SAMPLE_RATE = 48000;

export function createAudio({ memory, getExports, log, sink = () => {}, readFile = () => null }) {
  const dv = () => new DataView(memory.buffer);
  const cstr = (p) => {
    const m = new Uint8Array(memory.buffer);
    let e = p;
    while (m[e]) e++;
    return decoder.decode(m.slice(p, e));
  };
  const objects = new Map();
  let next = 0x10000;
  const make = (kind, fields = {}) => {
    const h = next;
    next += 16;
    objects.set(h, { kind, volume: 1, mute: false, paused: false, mode: 1, dsps: [], ...fields });
    return h;
  };
  const get = (h) => objects.get(h);
  const put32 = (p, v) => { if (p) dv().setUint32(p, v >>> 0, true); };
  const putF = (p, v) => { if (p) dv().setFloat32(p, v, true); };
  const put8 = (p, v) => { if (p) dv().setUint8(p, v ? 1 : 0); };

  let system = 0;
  let master = 0;
  const channels = [];

  function playing(ch) {
    const c = get(ch);
    if (!c || c.stopped) return false;
    if (c.loop) return true;
    const s = get(c.sound);
    if (!s || !s.lengthMs) return true;
    return performance.now() - c.started < s.lengthMs / (c.frequency / s.frequency);
  }

  const fns = {
    FMOD_Debug_Initialize: () => FMOD_OK,
    FMOD_Memory_GetStats: (a) => { put32(a[0], 0); put32(a[1], 0); return FMOD_OK; },
    FMOD_Roblox_getVersion0x00011009: () => FMOD_OK,
    FMOD_System_Create: (a) => {
      system = make('system');
      master = make('group', { name: 'master', parent: 0, groups: [] });
      put32(a[0], system);
      return FMOD_OK;
    },
    FMOD_Sound_GetOpenState: (a) => { put32(a[1], 0); put32(a[2], 100); put8(a[3], false); put8(a[4], false); return FMOD_OK; },
    FMOD_Sound_GetUserData: (a) => { put32(a[1], get(a[0])?.userdata ?? 0); return FMOD_OK; },
    'System::getVersion': (a) => { put32(a[1], 0x00011009); return FMOD_OK; },
    'System::getNumDrivers': (a) => { put32(a[1], 1); return FMOD_OK; },
    'System::getDriver': (a) => { put32(a[1], 0); return FMOD_OK; },
    'System::getDriverInfo': (a) => {
      const name = 'Web Audio';
      if (a[2] && a[3] > 0) {
        const m = new Uint8Array(memory.buffer, a[2], a[3]);
        for (let i = 0; i < Math.min(name.length, a[3] - 1); i++) m[i] = name.charCodeAt(i);
        m[Math.min(name.length, a[3] - 1)] = 0;
      }
      put32(a[5], SAMPLE_RATE);
      put32(a[6], 3);
      put32(a[7], 2);
      return FMOD_OK;
    },
    'System::setOutput': () => FMOD_OK,
    'System::setDriver': () => FMOD_OK,
    'System::setSoftwareFormat': () => FMOD_OK,
    'System::getSoftwareFormat': (a) => { put32(a[1], SAMPLE_RATE); put32(a[2], 3); put32(a[3], 0); return FMOD_OK; },
    'System::init': () => { sink('init', { sampleRate: SAMPLE_RATE }); return FMOD_OK; },
    'System::set3DSettings': () => FMOD_OK,
    'System::setReverbProperties': () => FMOD_OK,
    'System::update': () => FMOD_OK,
    'System::release': () => { sink('release', {}); return FMOD_OK; },
    'System::getCPUUsage': (a) => { for (let i = 1; i <= 5; i++) putF(a[i], 0); return FMOD_OK; },
    'System::getChannelsPlaying': (a) => {
      const n = channels.filter(playing).length;
      put32(a[1], n);
      put32(a[2], n);
      return FMOD_OK;
    },
    'System::getChannel': (a) => { put32(a[2], channels[a[1]] ?? 0); return FMOD_OK; },
    'System::getMasterChannelGroup': (a) => { put32(a[1], master); return FMOD_OK; },
    'System::createChannelGroup': (a) => {
      const h = make('group', { name: a[1] ? cstr(a[1]) : '', parent: 0, groups: [] });
      put32(a[2], h);
      return FMOD_OK;
    },
    'System::createDSP': (a) => { put32(a[2], make('dsp', { type: 0, params: new Map() })); return FMOD_OK; },
    'System::createDSPByType': (a) => { put32(a[2], make('dsp', { type: a[1], params: new Map() })); return FMOD_OK; },
    'System::set3DListenerAttributes': (a) => {
      const d = dv();
      const vec = (p) => (p ? [d.getFloat32(p, true), d.getFloat32(p + 4, true), d.getFloat32(p + 8, true)] : null);
      sink('listener', { pos: vec(a[2]), forward: vec(a[4]), up: vec(a[5]) });
      return FMOD_OK;
    },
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
      const h = make('sound', { name, mode, userdata, lengthMs: 0, frequency: SAMPLE_RATE, volume: 1 });
      if (data) sink('sound', { id: h, data, loop: !!(mode & FMOD_LOOP_NORMAL) });
      put32(a[4], h);
      return FMOD_OK;
    },
    'System::playSound': (a) => {
      const s = get(a[1]);
      if (!s) return FMOD_ERR_INVALID_HANDLE;
      const h = make('channel', { sound: a[1], group: a[2] || master, paused: !!a[3], frequency: s.frequency, loop: !!(s.mode & FMOD_LOOP_NORMAL), started: performance.now(), loops: -1 });
      channels.push(h);
      if (channels.length > 4096) channels.splice(0, channels.length - 4096);
      sink('play', { id: h, sound: a[1], paused: !!a[3] });
      put32(a[4], h);
      return FMOD_OK;
    },
    'Sound::release': (a) => { objects.delete(a[0]); sink('freeSound', { id: a[0] }); return FMOD_OK; },
    'Sound::getName': (a) => {
      const s = get(a[0])?.name ?? '';
      if (a[1] && a[2] > 0) {
        const m = new Uint8Array(memory.buffer, a[1], a[2]);
        const n = Math.min(s.length, a[2] - 1);
        for (let i = 0; i < n; i++) m[i] = s.charCodeAt(i) & 0x7f;
        m[n] = 0;
      }
      return FMOD_OK;
    },
    'Sound::getLength': (a) => {
      const s = get(a[0]);
      const ms = s?.lengthMs ?? 0;
      put32(a[1], a[2] === FMOD_TIMEUNIT_PCM ? Math.round((ms * (s?.frequency ?? SAMPLE_RATE)) / 1000) : ms);
      return FMOD_OK;
    },
    'Sound::getOpenState': (a) => { put32(a[1], 0); put32(a[2], 100); put8(a[3], false); put8(a[4], false); return FMOD_OK; },
    'Sound::getDefaults': (a) => { putF(a[1], get(a[0])?.frequency ?? SAMPLE_RATE); put32(a[2], 128); return FMOD_OK; },
    'ChannelControl::setVolume': (a) => {
      const o = get(a[0]);
      if (o) o.volume = toFloat(a[1]);
      sink('volume', { id: a[0], volume: toFloat(a[1]) });
      return FMOD_OK;
    },
    'ChannelControl::getVolume': (a) => { putF(a[1], get(a[0])?.volume ?? 1); return FMOD_OK; },
    'ChannelControl::setMute': (a) => {
      const o = get(a[0]);
      if (o) o.mute = !!(a[1] & 0xff);
      sink('mute', { id: a[0], mute: !!(a[1] & 0xff) });
      return FMOD_OK;
    },
    'ChannelControl::getMute': (a) => { put8(a[1], get(a[0])?.mute); return FMOD_OK; },
    'ChannelControl::setPaused': (a) => {
      const o = get(a[0]);
      if (o) o.paused = !!(a[1] & 0xff);
      sink('pause', { id: a[0], paused: !!(a[1] & 0xff) });
      return FMOD_OK;
    },
    'ChannelControl::getPaused': (a) => { put8(a[1], get(a[0])?.paused); return FMOD_OK; },
    'ChannelControl::stop': (a) => {
      const o = get(a[0]);
      if (o) o.stopped = true;
      sink('stop', { id: a[0] });
      return FMOD_OK;
    },
    'ChannelControl::getSystemObject': (a) => { put32(a[1], system); return FMOD_OK; },
    'ChannelControl::getMode': (a) => { put32(a[1], get(a[0])?.mode ?? 1); return FMOD_OK; },
    'ChannelControl::setMode': (a) => { const o = get(a[0]); if (o) o.mode = a[1]; return FMOD_OK; },
    'ChannelControl::set3DMinMaxDistance': (a) => { sink('distance', { id: a[0], min: toFloat(a[1]), max: toFloat(a[2]) }); return FMOD_OK; },
    'ChannelControl::set3DAttributes': (a) => {
      const d = dv();
      if (a[1]) sink('position', { id: a[0], pos: [d.getFloat32(a[1], true), d.getFloat32(a[1] + 4, true), d.getFloat32(a[1] + 8, true)] });
      return FMOD_OK;
    },
    'ChannelControl::addDSP': (a) => { get(a[0])?.dsps.push(a[2]); return FMOD_OK; },
    'ChannelControl::removeDSP': (a) => { const o = get(a[0]); if (o) o.dsps = o.dsps.filter((x) => x !== a[1]); return FMOD_OK; },
    'ChannelControl::getNumDSPs': (a) => { put32(a[1], get(a[0])?.dsps.length ?? 0); return FMOD_OK; },
    'ChannelControl::getDSP': (a) => { put32(a[2], get(a[0])?.dsps[a[1]] ?? 0); return FMOD_OK; },
    'Channel::setFrequency': (a) => {
      const o = get(a[0]);
      if (o) o.frequency = toFloat(a[1]);
      sink('frequency', { id: a[0], frequency: toFloat(a[1]) });
      return FMOD_OK;
    },
    'Channel::setLoopCount': (a) => {
      const o = get(a[0]);
      if (o) { o.loops = a[1] | 0; o.loop = (a[1] | 0) !== 0; }
      sink('loop', { id: a[0], count: a[1] | 0 });
      return FMOD_OK;
    },
    'Channel::getPosition': (a) => {
      const o = get(a[0]);
      const ms = o && !o.stopped ? performance.now() - o.started : 0;
      put32(a[1], a[2] === FMOD_TIMEUNIT_MS ? Math.round(ms) : Math.round((ms * SAMPLE_RATE) / 1000));
      return FMOD_OK;
    },
    'Channel::setPosition': (a) => {
      const o = get(a[0]);
      const ms = a[2] === FMOD_TIMEUNIT_MS ? a[1] : (a[1] * 1000) / SAMPLE_RATE;
      if (o) o.started = performance.now() - ms;
      sink('seek', { id: a[0], ms });
      return FMOD_OK;
    },
    'Channel::setChannelGroup': (a) => { const o = get(a[0]); if (o) o.group = a[1]; sink('group', { id: a[0], group: a[1] }); return FMOD_OK; },
    'Channel::getChannelGroup': (a) => { put32(a[1], get(a[0])?.group ?? master); return FMOD_OK; },
    'Channel::getCurrentSound': (a) => { put32(a[1], get(a[0])?.sound ?? 0); return FMOD_OK; },
    'ChannelGroup::addGroup': (a) => {
      const p = get(a[0]);
      const g = get(a[1]);
      if (p && g) { p.groups.push(a[1]); g.parent = a[0]; }
      sink('nest', { id: a[1], parent: a[0] });
      put32(a[3], make('connection'));
      return FMOD_OK;
    },
    'ChannelGroup::getParentGroup': (a) => { put32(a[1], get(a[0])?.parent ?? 0); return FMOD_OK; },
    'ChannelGroup::getNumGroups': (a) => { put32(a[1], get(a[0])?.groups?.length ?? 0); return FMOD_OK; },
    'ChannelGroup::getGroup': (a) => { put32(a[2], get(a[0])?.groups?.[a[1]] ?? 0); return FMOD_OK; },
    'ChannelGroup::getNumChannels': (a) => { put32(a[1], channels.filter((c) => get(c)?.group === a[0] && playing(c)).length); return FMOD_OK; },
    'ChannelGroup::release': (a) => { objects.delete(a[0]); return FMOD_OK; },
    'DSP::setBypass': () => FMOD_OK,
    'DSP::release': (a) => { objects.delete(a[0]); return FMOD_OK; },
    'DSP::getType': (a) => { put32(a[1], get(a[0])?.type ?? 0); return FMOD_OK; },
    'DSP::setChannelFormat': () => FMOD_OK,
    'DSP::setParameterFloat': (a) => { get(a[0])?.params.set(a[1], toFloat(a[2])); return FMOD_OK; },
    'DSP::getParameterFloat': (a) => { putF(a[2], get(a[0])?.params.get(a[1]) ?? 0); if (a[3] && a[4] > 0) dv().setUint8(a[3], 0); return FMOD_OK; },
    'DSP::setParameterData': () => FMOD_OK,
    'DSP::getMeteringEnabled': (a) => { put8(a[1], false); put8(a[2], false); return FMOD_OK; },
    'DSP::setMeteringEnabled': () => FMOD_OK,
    'DSP::getMeteringInfo': (a) => {
      for (const p of [a[1], a[2]]) if (p) new Uint8Array(memory.buffer, p, 80).fill(0);
      return FMOD_OK;
    },
    'DSP::disconnectFrom': () => FMOD_OK,
    'DSP::addInput': (a) => { put32(a[2], make('connection')); return FMOD_OK; },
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
      const [name, f] = impl[id];
      if (!f) {
        log(`FMOD ${name} is not implemented`);
        return FMOD_OK;
      }
      const d = dv();
      const args = [a0, a1, a2, a3, d.getUint32(sp, true), d.getUint32(sp + 4, true), d.getUint32(sp + 8, true), d.getUint32(sp + 12, true)];
      return f(args) >>> 0;
    },
    setLength(id, ms, frequency) {
      const s = get(id);
      if (s) { s.lengthMs = ms; if (frequency) s.frequency = frequency; }
    },
  };
}
