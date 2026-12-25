import { CACHE_DIR, FILES_DIR } from './env.mjs';

const GL = 'Java_com_roblox_engine_jni_NativeGLInterface_';
const SETTINGS = 'Java_com_roblox_engine_jni_NativeSettingsInterface_';
const VERSION = '2.366.266498';
const APP_PLACE = 'rbxasset://places/Mobile.rbxl';
const APP_SCRIPT = 'LuaAppStarterScript';

export function createBoot({ x, java, exports: table, config, log = () => {} }) {
  const env = x.rt_jni_env();
  const scratch = x.rt_malloc_export(64 * 4);

  function call(name, args) {
    const addr = table[name];
    if (!addr) throw new Error(`missing native ${name}`);
    const words = [env, 0, ...args];
    const dv = new DataView(x.memory.buffer);
    words.forEach((w, i) => dv.setUint32(scratch + 4 * i, Number(BigInt.asUintN(32, BigInt(w))), true));
    return x.rt_calln(addr, scratch, words.length) | 0;
  }

  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  const float = (v) => {
    f32[0] = v;
    return u32[0];
  };
  const str = (s) => (s == null ? 0 : java.jstring(s));
  const long = (v) => {
    const b = BigInt.asUintN(64, BigInt(v));
    return [b & 0xffffffffn, b >> 32n];
  };
  const aligned = (head, value) => (head.length % 2 ? [...head, 0, ...long(value)] : [...head, ...long(value)]);

  function platformParams(name = 'PlatformParams', more = {}) {
    return java.newObject(`com/roblox/engine/params/${name}`, {
      assetFolderPath: FILES_DIR + '/content/',
      dpiScale: config.dpiScale ?? 1,
      isKeyboardDevice: config.touch ? 0 : 1,
      isMouseDevice: config.touch ? 0 : 1,
      isTouchDevice: config.touch ? 1 : 0,
      ...more,
    });
  }

  function deviceParams() {
    return java.newObject('com/roblox/engine/params/DeviceParams', {
      appVersion: VERSION,
      country: config.country ?? 'US',
      deviceName: config.deviceName ?? 'Web',
      osVersion: config.osVersion ?? '8.1.0',
    });
  }

  const cookieHost = () => String(config.baseHost).split(':')[0];

  function settings() {
    const base = config.baseHost;
    call(SETTINGS + 'nativeSetExceptionReasonFilename', [str('exception_reason.txt')]);
    call(SETTINGS + 'nativeSetBaseUrl', [str(`http://${base}`), str(config.apiUrl)]);
    call(SETTINGS + 'nativeSetCacheDirectory', [str(CACHE_DIR)]);
    call(SETTINGS + 'nativeSetFilesDirectory', [str(FILES_DIR)]);
    call(SETTINGS + 'nativeSetPlatformUserAgent', [str(config.userAgent ?? `Mozilla/5.0 (Linux; Android 8.1.0) ROBLOX Android App ${VERSION} Phone Hybrid()`)]);
    call(SETTINGS + 'nativeSetRobloxVersion', [str(VERSION)]);
    call(SETTINGS + 'nativeSetPlatformHeaders', [str(config.deviceId ?? 'web'), str('googleplay')]);
    call(SETTINGS + 'nativeSetHttpProxy', aligned([str('')], 0));
    call(SETTINGS + 'nativeSetCookiesForDomain', [str(cookieHost()), str(config.cookies ?? '')]);
    call(SETTINGS + 'nativeInitFastLog', []);
    call(SETTINGS + 'nativeSetAdditionalEngineSettings', [0, 0]);
    call(SETTINGS + 'nativeSetIsEmulator', [0]);
  }

  return {
    call,
    float,
    settings,
    initClientSettings() {
      return call(GL + 'nativeInitClientSettings', [0, 0, 0]);
    },
    globalInit() {
      call(GL + 'nativeGameGlobalInit', []);
    },
    startGame({ surface, placeId, userId, accessCode = '', gameId = '', joinType = 0 }) {
      call(SETTINGS + 'nativeSetCookiesForDomain', [str(cookieHost()), str(config.cookies ?? '')]);
      let args = [surface, platformParams(), deviceParams()];
      args = aligned(args, placeId);
      args = [...args, ...long(userId), str(accessCode), str(gameId), joinType];
      return call(GL + 'nativeStartGame', args);
    },
    startApp({ surface, user, theme = 'Classic' }) {
      call(SETTINGS + 'nativeSetCookiesForDomain', [str(cookieHost()), str(config.cookies ?? '')]);
      const params = platformParams('AppShellPlatformParams', { isLuaHomePageEnabled: 1, isLuaGamesPageEnabled: 1, isLuaChatEnabled: 1, isTablet: config.phone ? 0 : 1 });
      const args = aligned([surface, params, deviceParams(), str(APP_PLACE), str(APP_SCRIPT), str(theme)], user.id);
      return call(GL + 'nativeStartApp', [...args, user.under13 ? 1 : 0, str(user.name), user.membership ?? 0]);
    },
    stopApp() {
      call(GL + 'nativeStopApp', []);
    },
    stopGame() {
      call(GL + 'nativeStopGame', []);
    },
    event(namespace, detail, type) {
      call(GL + 'nativeBroadcastEventWithNamespace', [namespace, detail, type].map(str));
    },
    appSizes(width, statusBar, topBar, bottomBar, rightBar) {
      call(GL + 'updateAppUISizes', [width, statusBar, topBar, bottomBar, rightBar]);
    },
    keyboardSize(visible, top, width, height) {
      call(GL + 'updateKeyboardSize', [visible ? 1 : 0, 0, top, width, visible ? height : 0]);
    },
    startGraphics(surface, width, height) {
      return call(GL + 'nativeStartUpGraphics', [surface, width, height]);
    },
    updateGraphics(surface, width, height) {
      return call(GL + 'nativeUpdateGraphics', [surface, width, height]);
    },
    surface() {
      return java.newObject('android/view/Surface', {});
    },
  };
}
