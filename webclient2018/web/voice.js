import { useSpeaker } from './audio-out.js';
import { createDevices } from './devices.js';

const NAMESPACE = 'VoiceChat';
const RATE = 48000;
const CODEC = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1 };
const BITRATE = 32000;
const TALKING_LEVEL = 0.012;
const TALKING_HOLD_MS = 300;
const LEVEL_INTERVAL_MS = 100;
const NEAR = 7;
const FAR = 80;
const FADE_FROM = 60;
const BUFFER_SECONDS = 0.08;
const MAX_LAG_SECONDS = 0.4;
const RETRIES = 5;
const AUDIO = 1;

export function levelOf(samples) {
  let sum = 0;
  for (const v of samples) sum += v * v;
  return Math.sqrt(sum / (samples.length || 1));
}

export function loudness(distance) {
  if (distance >= FAR) return 0;
  const fade = distance <= FADE_FROM ? 1 : (FAR - distance) / (FAR - FADE_FROM);
  return (NEAR / Math.max(NEAR, distance)) * fade;
}

export function audioPacket(sequence, chunk) {
  const out = new Uint8Array(3 + chunk.byteLength);
  out[0] = AUDIO;
  new DataView(out.buffer).setUint16(1, sequence & 0xffff);
  chunk.copyTo(out.subarray(3));
  return out;
}

export function readPacket(buffer) {
  if (buffer.byteLength < 8) return null;
  const view = new DataView(buffer);
  if (view.getUint8(0) !== AUDIO) return null;
  return { userId: String(view.getUint32(1)), sequence: view.getUint16(5), data: new Uint8Array(buffer, 7) };
}

const canTalk = async () => typeof AudioEncoder === 'function' && typeof AudioWorkletNode === 'function' && Boolean(navigator.mediaDevices?.getUserMedia) && (await AudioEncoder.isConfigSupported({ ...CODEC, bitrate: BITRATE })).supported;
const MIC = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };

async function microphone(id) {
  const open = (audio) => navigator.mediaDevices.getUserMedia({ audio });
  if (!id) return open(MIC);
  return open({ ...MIC, deviceId: { exact: id } }).catch((error) => {
    if (error?.name !== 'OverconstrainedError' && error?.name !== 'NotFoundError') throw error;
    return open(MIC);
  });
}

const shown = (rms) => Math.min(1, Math.max(0, Math.log10(1 + rms * 60) / 1.1));

export function createVoice({ url, userId, send, onSpeaker = () => {} }) {
  const me = String(userId);
  const people = new Map();
  let status = 'Ended';
  let muted = true;
  let opening = false;
  let talkingUntil = 0;
  let myLevel = 0;
  let volume = 1;
  let everyoneMuted = false;
  let warnedSilent = false;
  let socket = null;
  let failures = 0;
  let retry = 0;
  let sequence = 0;
  let ctx = null;
  let master = null;
  let mic = null;
  let left = false;

  const event = (type, detail) => send({ kind: 'event', namespace: NAMESPACE, type, detail: JSON.stringify(detail) });
  const prompt = (name) => event('Prompt', { name });
  let speaker = '';
  const devices = createDevices({
    onList(lists) {
      event('Devices', lists);
      setSpeaker(devices.current('Output'));
    },
  });

  function setSpeaker(id) {
    if (id !== speaker) {
      speaker = id;
      onSpeaker(id);
    }
    useSpeaker(ctx, speaker).catch((error) => console.warn(`voice output: ${error.message}`));
  }

  let last = '';
  function publish() {
    const now = performance.now();
    const state = { status, muted: opening ? null : muted, talking: !muted && now < talkingUntil, participants: {} };
    if (state.muted === null) delete state.muted;
    for (const [id, p] of people) {
      state.participants[id] = { userId: id, isMuted: p.muted, isMutedLocally: p.mutedLocally, isSignalActive: now < p.talkingUntil, subscriptionCompleted: true };
    }
    const text = JSON.stringify(state);
    if (text === last) return;
    last = text;
    event('State', state);
  }

  let hadLevels = false;
  setInterval(() => {
    if (status === 'Ended') return;
    publish();
    const now = performance.now();
    const levels = {};
    if (!muted && now < talkingUntil) levels[me] = shown(myLevel);
    for (const [id, p] of people) if (now < p.talkingUntil) levels[id] = shown(p.level);
    const any = Object.keys(levels).length > 0;
    if (any || hadLevels) event('Levels', levels);
    hadLevels = any;
  }, LEVEL_INTERVAL_MS);

  function context() {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(ctx.destination);
      if (speaker) setSpeaker(speaker);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function addPerson(id, isMuted) {
    if (id === me || people.has(id)) return;
    people.set(id, { muted: isMuted, mutedLocally: everyoneMuted, talkingUntil: 0, level: 0, at: 0, decoder: null, gain: null, panner: null, position: null });
  }

  function place(p) {
    if (!p.gain) return;
    const [x, y, z] = p.position ?? [0, 0, 0];
    const distance = Math.hypot(x, y, z);
    const now = ctx.currentTime;
    p.gain.gain.setTargetAtTime(p.mutedLocally || !p.position ? 0 : loudness(distance), now, 0.03);
    const n = distance || 1;
    const direction = distance < 0.5 ? [0, 0, -1] : [x / n, y / n, z / n];
    ['positionX', 'positionY', 'positionZ'].forEach((axis, i) => {
      if (p.panner[axis]) p.panner[axis].setTargetAtTime(direction[i], now, 0.03);
    });
    if (!p.panner.positionX) p.panner.setPosition(...direction);
  }

  function route(p) {
    if (p.gain) return;
    context();
    p.gain = ctx.createGain();
    p.gain.gain.value = 0;
    p.panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0 });
    p.panner.connect(p.gain).connect(master);
    place(p);
  }

  function play(p, audio) {
    const samples = new Float32Array(audio.numberOfFrames);
    audio.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
    const rate = audio.sampleRate;
    audio.close();
    p.level = levelOf(samples);
    if (p.level > TALKING_LEVEL / 2) p.talkingUntil = performance.now() + TALKING_HOLD_MS;
    if (ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (p.at < now) p.at = now + BUFFER_SECONDS;
    if (p.at - now > MAX_LAG_SECONDS) return;
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(p.panner);
    source.start(p.at);
    p.at += buffer.duration;
  }

  function hear(packet) {
    const p = people.get(packet.userId);
    if (!p || p.muted || typeof AudioDecoder !== 'function') return;
    route(p);
    if (!p.decoder || p.decoder.state === 'closed') {
      p.decoder = new AudioDecoder({ output: (audio) => play(p, audio), error: () => { p.decoder = null; } });
      p.decoder.configure(CODEC);
    }
    p.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: packet.sequence * 20000, data: packet.data }));
  }

  function removePerson(id) {
    const p = people.get(id);
    if (!p) return;
    people.delete(id);
    if (p.decoder && p.decoder.state !== 'closed') p.decoder.close();
    p.gain?.disconnect();
    p.panner?.disconnect();
  }

  function tell(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function closeMic() {
    if (!mic) return;
    mic.port?.close();
    mic.node?.disconnect();
    mic.source?.disconnect();
    for (const track of mic.stream.getTracks()) track.stop();
    if (mic.encoder && mic.encoder.state !== 'closed') mic.encoder.close();
    mic = null;
  }

  async function openMic() {
    context();
    if (!ctx.captureReady) ctx.captureReady = ctx.audioWorklet.addModule(new URL('voice-capture.js', import.meta.url));
    await ctx.captureReady;
    const stream = await microphone(devices.preferred('Input'));
    devices.refresh();
    const opened = { stream };
    mic = opened;
    opened.encoder = new AudioEncoder({
      output: (chunk) => {
        if (mic === opened && !muted && socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 65536) socket.send(audioPacket(sequence++, chunk));
      },
      error: () => setMuted(true),
    });
    opened.encoder.configure({ ...CODEC, bitrate: BITRATE });
    opened.source = ctx.createMediaStreamSource(stream);
    opened.node = new AudioWorkletNode(ctx, 'voice-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
    opened.port = opened.node.port;
    let frames = 0;
    opened.port.onmessage = ({ data }) => {
      if (mic !== opened || muted) return;
      const now = performance.now();
      myLevel = levelOf(data);
      if (myLevel > TALKING_LEVEL) talkingUntil = now + TALKING_HOLD_MS;
      const timestamp = frames * 20000;
      frames += 1;
      if (now >= talkingUntil || opened.encoder.state !== 'configured') return;
      const audio = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp, data });
      opened.encoder.encode(audio);
      audio.close();
    };
    opened.source.connect(opened.node);
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (mic === opened) setMuted(true);
    });
  }

  async function setMuted(value) {
    if (value) {
      muted = true;
      talkingUntil = 0;
      closeMic();
      tell({ op: 'mute', muted: true });
      publish();
      return;
    }
    if (opening || !muted || status !== 'Joined') return;
    opening = true;
    publish();
    const able = await canTalk().catch(() => false);
    try {
      if (!able) throw new Error('this browser cannot send Opus audio from a microphone');
      await openMic();
      muted = false;
      tell({ op: 'mute', muted: false });
    } catch (error) {
      console.warn(`voice chat: ${error?.message ?? error}`);
      closeMic();
      prompt(able ? 'Permission' : 'Unsupported');
    }
    opening = false;
    if (left || status !== 'Joined') closeMic();
    publish();
  }

  function switchDevice(type, id) {
    if (!devices.choose(type, id)) return;
    if (type === 'Output') setSpeaker(id);
    else if (!muted) setMuted(true).then(() => setMuted(false));
  }

  function onMessage({ data }) {
    if (typeof data !== 'string') {
      const packet = readPacket(data);
      if (packet) hear(packet);
      return;
    }
    const m = JSON.parse(data);
    if (m.op === 'joined') {
      failures = 0;
      status = 'Joined';
      for (const id of [...people.keys()]) if (!m.participants.some((p) => String(p.userId) === id)) removePerson(id);
      for (const p of m.participants) addPerson(String(p.userId), p.muted);
    } else if (m.op === 'enter') addPerson(String(m.userId), m.muted);
    else if (m.op === 'leave') removePerson(String(m.userId));
    else if (m.op === 'mute') {
      const p = people.get(String(m.userId));
      if (p) p.muted = m.muted;
    }
    publish();
  }

  function join() {
    clearTimeout(retry);
    if (left || socket) return;
    status = 'Joining';
    publish();
    const ws = new WebSocket(url);
    socket = ws;
    ws.binaryType = 'arraybuffer';
    ws.onmessage = onMessage;
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      for (const id of [...people.keys()]) removePerson(id);
      if (!muted) setMuted(true);
      if (left) return;
      failures += 1;
      if (failures > RETRIES) {
        status = 'Failed';
        prompt('Retry');
      } else {
        status = 'Joining';
        retry = setTimeout(join, 1000 * failures);
      }
      publish();
    };
  }

  return {
    onNotification(data) {
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m?.to !== NAMESPACE) return;
      if (m.op === 'ready') {
        last = '';
        devices.refresh();
        join();
      } else if (m.op === 'rejoin') {
        failures = 0;
        join();
      } else if (m.op === 'mute') setMuted(Boolean(m.muted));
      else if (m.op === 'device') switchDevice(m.type, m.guid);
      else if (m.op === 'mutePlayer') {
        const p = people.get(String(m.userId));
        if (p) p.mutedLocally = Boolean(m.muted);
        if (p) place(p);
      } else if (m.op === 'muteAll') {
        everyoneMuted = Boolean(m.muted);
        for (const p of people.values()) {
          p.mutedLocally = everyoneMuted;
          place(p);
        }
      } else if (m.op === 'positions') {
        volume = Math.min(1, Math.max(0, Number(m.volume) || 0));
        if (master) master.gain.value = volume;
        if (volume === 0 && !warnedSilent) prompt('NotAudible');
        warnedSilent = volume === 0;
        for (const [id, position] of Object.entries(m.positions ?? {})) {
          const p = people.get(id);
          if (!p) continue;
          p.position = position;
          place(p);
        }
      }
      publish();
    },
    resume() {
      if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
    },
    leave() {
      left = true;
      clearTimeout(retry);
      closeMic();
      socket?.close();
      ctx?.close().catch(() => {});
    },
    state: () => ({ status, muted, speaker, mic: mic?.stream.getAudioTracks()[0]?.label ?? null, people: [...people].map(([id, p]) => ({ id, muted: p.muted, mutedLocally: p.mutedLocally, position: p.position, talking: performance.now() < p.talkingUntil, level: p.level, gain: p.gain?.gain.value ?? null })) }),
  };
}
