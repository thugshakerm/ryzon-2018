const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createJava(getExports, config, log) {
  const mem = () => new DataView(getExports().memory.buffer);
  const cstr = (p) => {
    if (!p) return null;
    const u8 = new Uint8Array(getExports().memory.buffer);
    let e = p;
    while (u8[e]) e++;
    return decoder.decode(u8.subarray(p, e));
  };
  const jstring = (s) => {
    if (s == null) return 0;
    const x = getExports();
    const b = encoder.encode(String(s));
    const p = x.rt_malloc_export(b.length + 1);
    new Uint8Array(x.memory.buffer, p, b.length).set(b);
    return x.rt_jni_string(p, b.length);
  };
  const jbytes = (b) => {
    const x = getExports();
    const p = x.rt_malloc_export(b.length + 1);
    new Uint8Array(x.memory.buffer, p, b.length).set(b);
    return x.rt_jni_bytes(p, b.length);
  };
  const readString = (h) => {
    const x = getExports();
    if (!h || x.rt_jni_kind(h) !== 4) return null;
    const p = x.rt_jni_data(h);
    return decoder.decode(new Uint8Array(x.memory.buffer, p, x.rt_jni_length(h)));
  };

  const user = config.user ?? {};
  const classes = {
    'com/roblox/engine/jni/NativeGLJavaInterface': {
      getApiUrl: () => jstring(config.apiUrl),
      getUsedMemoryInKB: () => 65536,
      screenOrientationChanged: () => 0,
      showKeyboard2: () => 0,
      hideKeyboard: () => 0,
      exitGame: () => config.onExit?.(),
      exitGameWithError: (_, msg) => config.onExit?.(readString(msg)),
      gameDidLeave: () => 0,
      onLeaveGameFinished: () => 0,
      gameLoadedCallback: () => config.onGameLoaded?.(),
    },
    'com/roblox/client/jni/NativeUserJavaInterface': {
      getUserId: () => BigInt(user.id ?? 0),
      getIsUnder13: () => 0,
      getUsername: () => jstring(user.name ?? ''),
      getAlternateName: () => jstring(user.name ?? ''),
      getMembershipType: () => 0,
    },
    'com/roblox/client/jni/NativeLocaleJavaInterface': {},
    'com/roblox/client/util/NetworkUtils': {},
    'com/roblox/engine/jni/SessionReporterJavaInterface': {},
  };

  function parseSig(sig) {
    const params = [];
    let i = 1;
    while (sig[i] !== ')') {
      const start = i;
      while (sig[i] === '[') i++;
      if (sig[i] === 'L') i = sig.indexOf(';', i);
      i++;
      params.push(sig.slice(start, i));
    }
    return { params, ret: sig.slice(i + 1) };
  }

  return {
    jstring,
    jbytes,
    readString,
    js_jni_call(clsP, nameP, sigP, self, argsP, nargs, retP) {
      const cls = cstr(clsP);
      const name = cstr(nameP);
      const sig = cstr(sigP);
      const { params, ret } = parseSig(sig);
      const dv = mem();
      const args = params.map((t, i) => {
        if (t === 'J') return dv.getBigInt64(argsP + 8 * i, true);
        if (t === 'D') return dv.getFloat64(argsP + 8 * i, true);
        if (t === 'F') return dv.getFloat32(argsP + 8 * i, true);
        return dv.getInt32(argsP + 8 * i, true);
      });
      const impl = classes[cls]?.[name];
      let r = 0;
      if (impl) r = impl(...args);
      else log(`java ${cls}.${name}${sig} (not implemented)`);
      if (name === '<init>') return;
      const out = mem();
      if (ret === 'J') out.setBigInt64(retP, BigInt(r ?? 0), true);
      else if (ret === 'D') out.setFloat64(retP, Number(r ?? 0), true);
      else if (ret === 'F') out.setFloat32(retP, Number(r ?? 0), true);
      else if (ret !== 'V') out.setInt32(retP, Number(r ?? 0), true);
    },
    js_jni_field(clsP, nameP, sigP, self, set) {
      log(`java field ${set ? 'set' : 'get'} ${cstr(clsP)}.${cstr(nameP)} ${cstr(sigP)}`);
    },
  };
}
