export function createAudioOut() {
  let ctx = null;
  const buffers = new Map();
  const pending = new Map();
  const channels = new Map();
  const groups = new Map();

  const context = () => {
    if (!ctx) ctx = new AudioContext();
    return ctx;
  };

  function groupNode(id) {
    if (!id) return context().destination;
    let g = groups.get(id);
    if (!g) {
      g = { gain: context().createGain(), volume: 1, mute: false, parent: 0 };
      g.gain.connect(context().destination);
      groups.set(id, g);
    }
    return g.gain;
  }

  function applyGain(entry) {
    const v = entry.mute ? 0 : entry.volume;
    entry.gain.gain.setValueAtTime(v, context().currentTime);
  }

  function startChannel(ch) {
    const buffer = buffers.get(ch.sound);
    if (!buffer || ch.paused || ch.source) return;
    const src = context().createBufferSource();
    src.buffer = buffer.audio;
    src.loop = ch.loop ?? buffer.loop;
    src.playbackRate.value = ch.rate ?? 1;
    src.connect(ch.panner ?? ch.gain);
    const offset = ((ch.seekMs ?? 0) / 1000) % Math.max(buffer.audio.duration, 0.001);
    src.start(0, offset);
    src.onended = () => {
      if (ch.source === src) ch.source = null;
    };
    ch.startedAt = context().currentTime - offset;
    ch.source = src;
  }

  function stopChannel(ch) {
    if (!ch.source) return;
    try {
      ch.source.stop();
    } catch {
    }
    ch.source = null;
  }

  const handlers = {
    init() {
      context();
    },
    release() {
      for (const ch of channels.values()) stopChannel(ch);
      channels.clear();
    },
    sound({ id, data, loop }) {
      const copy = data.slice();
      const job = context()
        .decodeAudioData(copy.buffer)
        .then((audio) => {
          buffers.set(id, { audio, loop });
          for (const ch of channels.values()) if (ch.sound === id) startChannel(ch);
        })
        .catch(() => {});
      pending.set(id, job);
    },
    freeSound({ id }) {
      buffers.delete(id);
    },
    play({ id, sound, paused }) {
      const old = channels.get(id);
      if (old) stopChannel(old);
      const gain = context().createGain();
      gain.connect(groupNode(old?.group ?? 0));
      const ch = { sound, paused, gain, volume: 1, mute: false, group: old?.group ?? 0 };
      channels.set(id, ch);
      startChannel(ch);
    },
    stop({ id }) {
      const ch = channels.get(id);
      if (ch) stopChannel(ch);
      const g = groups.get(id);
      if (g) g.gain.gain.setValueAtTime(0, context().currentTime);
    },
    pause({ id, paused }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.paused = paused;
      if (paused) {
        ch.seekMs = (context().currentTime - (ch.startedAt ?? context().currentTime)) * 1000;
        stopChannel(ch);
      } else startChannel(ch);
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
    frequency({ id, frequency }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.rate = frequency > 0 ? frequency / 44100 : 1;
      if (ch.source) ch.source.playbackRate.value = ch.rate;
    },
    loop({ id, count }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.loop = count !== 0;
      if (ch.source) ch.source.loop = ch.loop;
    },
    seek({ id, ms }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.seekMs = ms;
      if (ch.source) {
        stopChannel(ch);
        startChannel(ch);
      }
    },
    group({ id, group }) {
      const ch = channels.get(id);
      if (!ch) return;
      ch.group = group;
      ch.gain.disconnect();
      ch.gain.connect(groupNode(group));
    },
    nest({ id, parent }) {
      const child = groupNode(id);
      child.disconnect();
      child.connect(groupNode(parent));
    },
    position({ id, pos }) {
      const ch = channels.get(id);
      if (!ch) return;
      if (!ch.panner) {
        ch.panner = context().createPanner();
        ch.panner.panningModel = 'HRTF';
        ch.panner.distanceModel = 'inverse';
        ch.panner.connect(ch.gain);
        if (ch.source) {
          ch.source.disconnect();
          ch.source.connect(ch.panner);
        }
      }
      ch.panner.positionX.value = pos[0];
      ch.panner.positionY.value = pos[1];
      ch.panner.positionZ.value = pos[2];
    },
    distance({ id, min, max }) {
      const ch = channels.get(id);
      if (!ch?.panner) return;
      ch.panner.refDistance = Math.max(min, 0.01);
      ch.panner.maxDistance = Math.max(max, min + 0.01);
    },
    listener({ pos, forward, up }) {
      const l = context().listener;
      if (l.positionX) {
        l.positionX.value = pos[0];
        l.positionY.value = pos[1];
        l.positionZ.value = pos[2];
        l.forwardX.value = forward[0];
        l.forwardY.value = forward[1];
        l.forwardZ.value = forward[2];
        l.upX.value = up[0];
        l.upY.value = up[1];
        l.upZ.value = up[2];
      }
    },
  };

  return {
    handle(cmd, data) {
      handlers[cmd]?.(data);
    },
    resume() {
      if (ctx?.state === 'suspended') ctx.resume();
    },
  };
}
