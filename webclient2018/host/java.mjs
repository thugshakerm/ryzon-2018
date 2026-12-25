const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createJava(getExports, config, log) {
  const mem = () => new DataView(getExports().memory.buffer);
  const cstr = (p) => {
    if (!p) return null;
    const u8 = new Uint8Array(getExports().memory.buffer);
    let e = p;
    while (u8[e]) e++;
    return decoder.decode(u8.slice(p, e));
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
    return decoder.decode(new Uint8Array(x.memory.buffer, p, x.rt_jni_length(h)).slice());
  };

  const readBytes = (h) => {
    const x = getExports();
    if (!h || x.rt_jni_kind(h) !== 5) return '';
    return decoder.decode(new Uint8Array(x.memory.buffer, x.rt_jni_data(h), x.rt_jni_length(h)).slice());
  };
  const keyboard = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`rbx18-kbd-${config.pageId ?? ''}`) : null;

  const fields = new Map();
  const newObject = (cls, values) => {
    const x = getExports();
    const b = encoder.encode(cls);
    const p = x.rt_malloc_export(b.length + 1);
    new Uint8Array(x.memory.buffer, p, b.length + 1).set([...b, 0]);
    const h = x.rt_jni_object(x.rt_jni_class(p));
    fields.set(h, { ...values });
    return h;
  };

  const user = config.user ?? {};
  const classes = {
    'com/roblox/engine/jni/NativeGLJavaInterface': {
      getApiUrl: () => jstring(config.apiUrl),
      getUsedMemoryInKB: () => 65536,
      screenOrientationChanged: () => 0,
      showKeyboard2: (ptr, multiline, text) => keyboard?.postMessage({ op: 'show', ptr: String(ptr), multiline: Boolean(multiline), text: readBytes(text) }),
      showKeyboard: (ptr, multiline, text) => keyboard?.postMessage({ op: 'show', ptr: String(ptr), multiline: Boolean(multiline), text: readString(text) ?? '' }),
      hideKeyboard: () => keyboard?.postMessage({ op: 'hide' }),
      onLuaTextBoxPositionChangedCallback: () => keyboard?.postMessage({ op: 'move' }),
      onLuaTextBoxChangedCallback: () => keyboard?.postMessage({ op: 'move' }),
      exitGame: () => config.onExit?.(),
      exitGameWithError: (_, msg) => config.onExit?.(readString(msg)),
      gameDidLeave: () => (config.onLeft ?? config.onExit)?.(),
      onLeaveGameFinished: () => 0,
      gameLoadedCallback: () => config.onGameLoaded?.(),
      onDataModelNotificationCallback: (type, data) => config.onNotification?.(readString(data) ?? '', readString(type) ?? ''),
    },
    'com/roblox/client/jni/NativeUserJavaInterface': {
      getUserId: () => BigInt(user.id ?? 0),
      getIsUnder13: () => 0,
      getUsername: () => jstring(user.name ?? ''),
      getAlternateName: () => jstring(user.name ?? ''),
      getMembershipType: () => 0,
    },
    'com/roblox/client/jni/NativeLocaleJavaInterface': {
      getLocale: () => jstring(config.locale ?? 'en_US'),
      getRobloxLocale: () => jstring(config.robloxLocale ?? 'en_us'),
      getGameLocale: () => jstring(config.gameLocale ?? 'en_us'),
    },
    'com/roblox/client/util/NetworkUtils': {},
    'com/roblox/engine/jni/SessionReporterJavaInterface': {},
  };

  const constructors = {
    'com/roblox/engine/components/NativeTextBoxInfo': (x, y, width, height, fontSize, multiline) => ({ x, y, width, height, fontSize, multiline: Boolean(multiline) }),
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
    newObject,
    takeObject: (h) => {
      const values = fields.get(h);
      fields.delete(h);
      return values;
    },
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
      if (name === '<init>' && constructors[cls]) {
        fields.set(self, constructors[cls](...args));
        return;
      }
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
    js_jni_field(clsP, nameP, sigP, self, set, valP) {
      const name = cstr(nameP);
      const sig = cstr(sigP);
      const dv = mem();
      const own = fields.get(self);
      if (set) {
        if (!own) return;
        if (sig === 'J') own[name] = dv.getBigInt64(valP, true);
        else if (sig === 'D') own[name] = dv.getFloat64(valP, true);
        else if (sig === 'F') own[name] = dv.getFloat32(valP, true);
        else own[name] = dv.getInt32(valP, true);
        return;
      }
      let v = own?.[name];
      if (v === undefined) {
        log(`java field ${cstr(clsP)}.${name} ${sig} (not set)`);
        v = 0;
      }
      if (sig === 'J') dv.setBigInt64(valP, BigInt(v), true);
      else if (sig === 'D') dv.setFloat64(valP, Number(v), true);
      else if (sig === 'F') dv.setFloat32(valP, Number(v), true);
      else if (sig === 'Ljava/lang/String;') dv.setInt32(valP, typeof v === 'string' ? jstring(v) : v, true);
      else dv.setInt32(valP, typeof v === 'boolean' ? Number(v) : Number(v), true);
    },
  };
}
