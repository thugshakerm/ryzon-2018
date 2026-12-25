export async function useSpeaker(ctx, id) {
  if (!ctx?.setSinkId || (ctx.sinkId ?? '') === id) return;
  await ctx.setSinkId(id);
}

export function createAudioOut() {
  let ctx = null;
  let speaker = '';
  let master = 0;
  const buffers = new Map();
  const channels = new Map();
  const groups = new Map();

  const setSpeaker = () => useSpeaker(ctx, speaker).catch((error) => console.warn(`output device: ${error.message}`));

  function context() {
    if (!ctx) {
      ctx = new AudioContext();
      setSpeaker();
    }
    return ctx;
  }

  function groupNode(id) {
    if (!id) return context().destination;
    let g = groups.get(id);
    if (!g) {
      g = { gain: context().createGain(), volume: 1, mute: false, paused: false };
      g.gain.connect(id === master || !master ? context().destination : groupNode(master));
      groups.set(id, g);
    }
    return g.gain;
  }

  function applyGain(entry) {
    entry.gain.gain.setValueAtTime(entry.mute || (entry.paused && !entry.sound) ? 0 : entry.volume, context().currentTime);
  }

  const output = (ch) => (ch.spatial ? ch.panner : ch.gain);

  function start(ch) {
    const audio = buffers.get(ch.sound);
    if (!audio || ch.paused || ch.source) return;
    const waited = (performance.now() - ch.since) * ch.rate;
    let offset = (ch.ms + Math.max(0, waited)) / 1000;
    if (ch.loop) offset %= Math.max(audio.duration, 0.001);
    else if (offset >= audio.duration) return;
    const src = context().createBufferSource();
    src.buffer = audio;
    src.loop = ch.loop;
    src.playbackRate.value = ch.rate;
    src.connect(output(ch));
    src.onended = () => {
      if (ch.source === src) channels.delete(ch.id);
    };
    src.start(0, offset);
    ch.source = src;
  }

  function halt(ch) {
    if (!ch.source) return;
    ch.source.onended = null;
    ch.source.stop();
    ch.source.disconnect();
    ch.source = null;
  }

  function move(ch, ms) {
    ch.ms = ms;
    ch.since = performance.now();
  }

  function makePanner(ch) {
    const panner = context().createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.connect(ch.gain);
    ch.panner = panner;
  }

  const handlers = {
    init({ master: id }) {
      master = id;
      groupNode(id);
    },
    release() {
      for (const ch of channels.values()) halt(ch);
      channels.clear();
    },
    sound({ id, data }) {
      context().decodeAudioData(data.slice().buffer).then((audio) => {
        buffers.set(id, audio);
        for (const ch of channels.values()) if (ch.sound === id) start(ch);
      }).catch((error) => console.warn(`sound ${id} could not be decoded: ${error.message}`));
    },
    freeSound({ id }) {
      buffers.delete(id);
      for (const ch of channels.values()) {
        if (ch.sound !== id) continue;
        halt(ch);
        channels.delete(ch.id);
      }
    },
    freeGroup({ id }) {
      groups.get(id)?.gain.disconnect();
      groups.delete(id);
    },
    play({ id, sound, group, paused, loop }) {
      const gain = context().createGain();
      gain.connect(groupNode(group));
      const ch = { id, sound, paused, loop, gain, volume: 1, mute: false, rate: 1, ms: 0, since: performance.now(), spatial: false, source: null };
      makePanner(ch);
      channels.set(id, ch);
      start(ch);
    },
    stop({ id }) {
      const ch = channels.get(id);
      if (!ch) return;
      halt(ch);
      ch.gain.disconnect();
      channels.delete(id);
    },
    pause({ id, paused, ms }) {
      const g = groups.get(id);
      if (g) {
        g.paused = paused;
        applyGain(g);
      }
      const ch = channels.get(id);
      if (!ch || ch.paused === paused) return;
      ch.paused = paused;
      move(ch, ms);
      if (paused) halt(ch);
      else start(ch);
    },
    volume({ id, volume }) {
      const e = channels.get(id) ?? groups.get(id);
      if (!e) return;
      e.volume = volume;
      applyGain(e);
    },
    mute({ id, mute }) {
      const e = channels.get(id) ?? groups.get(id);
      if (!e) return;
      e.mute = mute;
      applyGain(e);
    },
    rate({ id, rate }) {
      const ch = channels.get(id);
      if (!ch) return;
      if (!ch.paused) move(ch, ch.ms + (performance.now() - ch.since) * ch.rate);
      ch.rate = Math.max(0, rate);
      if (ch.source) ch.source.playbackRate.value = ch.rate;
    },
    loop({ id, loop }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.loop = loop;
      if (ch.source) ch.source.loop = loop;
    },
    seek({ id, ms }) {
      const ch = channels.get(id);
      if (!ch) return;
      move(ch, ms);
      halt(ch);
      start(ch);
    },
    group({ id, group }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.gain.disconnect();
      ch.gain.connect(groupNode(group));
    },
    nest({ id, parent }) {
      const child = groupNode(id);
      child.disconnect();
      child.connect(groupNode(parent));
    },
    mode({ id, spatial, linear }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.panner.distanceModel = linear ? 'linear' : 'inverse';
      if (ch.spatial === spatial) return;
      ch.spatial = spatial;
      if (!ch.source) return;
      ch.source.disconnect();
      ch.source.connect(output(ch));
    },
    position({ id, pos }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.panner.positionX.value = pos[0];
      ch.panner.positionY.value = pos[1];
      ch.panner.positionZ.value = pos[2];
    },
    distance({ id, min, max }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.panner.refDistance = Math.max(min, 0.01);
      ch.panner.maxDistance = Math.max(max, min + 0.01);
    },
    listener({ pos, forward, up }) {
      const l = context().listener;
      if (!l.positionX) return;
      const set = (names, v) => v && names.forEach((name, i) => { l[name].value = v[i]; });
      set(['positionX', 'positionY', 'positionZ'], pos);
      set(['forwardX', 'forwardY', 'forwardZ'], forward);
      set(['upX', 'upY', 'upZ'], up);
    },
  };

  return {
    handle(cmd, data) {
      handlers[cmd]?.(data);
    },
    useSpeaker(id) {
      speaker = id;
      setSpeaker();
    },
    resume() {
      if (ctx?.state === 'suspended') ctx.resume();
    },
    state: () => ({ state: ctx?.state, sounds: buffers.size, channels: [...channels.values()].filter((c) => c.source).length }),
  };
}
