# 2018 web client

A static recompilation of the 2018 Android Roblox client's engine (`libroblox.so` from ROBLOX 2.366.266498, December 2018) to WebAssembly. Only the engine is used, not the Android app shell: the page drives the same JNI entry points the Java app calls (`nativeGameGlobalInit`, `nativeStartGame`, the input and graphics calls), so it only needs to join a game.

Nothing from Roblox is committed. `tools/fetch.py` downloads the pinned APK and checks it, and every generated file goes under `out/`.

The steps to build and run it are in [SETUP.md](../SETUP.md).

## Pipeline

1. `python3 tools/fetch.py` downloads the APK named in `reference/apk.json` (archive.org's ultimaterobloxmobilearchive, checked by sha1). It extracts `libroblox.so` and the OBB into `vendor/`.
2. `python3 tools/gen.py vendor/lib/armeabi-v7a/libroblox.so out` recompiles the library to C:
   - `tools/elfimage.py` loads the ELF at guest address `0x01000000` and applies its relocations. Every import gets a fake address (`0x1000 + 8·i`). The data imports (`__sF`, `__stack_chk_guard`, `_ctype_`, `_tolower_tab_`, `_toupper_tab_`) get memory after the image. PLT stubs are resolved to the import or local function they jump to.
   - `tools/recomp.py` finds the functions. It seeds them from `.ARM.exidx`, relocated code pointers, exports and `.init_array`, then follows calls and tail branches until nothing new turns up: 77,838 functions and 6.3M instructions, mostly Thumb-2.
     - Blocks are decoded by recursive descent with capstone, so literal pools are never treated as code.
     - Thumb IT state comes from decoding each block in one pass.
     - `tbb`/`tbh` tables are sized from the `cmp` that guards them.
   - `tools/emit.py` writes each function as a C function over a `Cpu` struct:
     - Registers and flags are C locals, synced to the struct around calls.
     - Literal-pool loads are folded to constants.
     - VFP uses the struct's register file.
     - NEON goes through `runtime/neon.c`.
     - `ldrex`/`strex` become compare-and-swap.
     - Anything it can't express becomes a `TRAP` naming the instruction. Only about 1,700 remain, all coprocessor encodings reached by decoding data.
   - Output goes to `out/gen/`:
     - the shards `f*.c`;
     - `funcs.h`;
     - `table.c`: the address → function table for indirect calls, plus the import table and layout constants;
     - `stubs.c`: weak stubs for imports that have no implementation yet.
   - Also written: `out/image.bin` (the relocated image), `out/layout.json` and `out/modes.txt`.
3. `python3 tools/build.py` compiles the shards and `runtime/` with clang (`--target=wasm32`, freestanding) and links `out/roblox.wasm` with wasm-ld. Guest addresses are wasm addresses: the runtime's own stack and data sit below `0x01000000`, the image above it, and the heap after the image. Pointers and structs therefore have the same layout on both sides (ILP32).
4. `python3 tools/content.py` builds `out/content`, the engine's content folder: the OBB's files with the desktop CoreScripts laid over them (below).
5. `node host/run.mjs` loads the module in Node, copies the image in, and runs the library's 926 static constructors.

## Runtime

- `runtime/cpu.h`: guest CPU state, memory access, flag macros, and the call conventions of the generated code (`CALL`, `TAIL`, `ICALL`, `RET`, `TRAP`).
- `runtime/rt.c`: the indirect-call dispatcher (binary search over `rt_fn_table`, imports by address), traps, exclusive monitors and float conversions with ARM saturation.
- `runtime/heap.c`: the guest heap (size classes plus page runs) and `memalign`.
- `runtime/fmt.c`: a printf engine shared by the guest's printf family (AAPCS varargs and `va_list`) and the runtime's own logging.
- Non-local jumps: C++ exceptions and `longjmp`. The landing pads come from each function's exception table (`.ARM.extab` LSDA, `Image.landing_pads`), and the return points of `setjmp` calls are added too. Both become labels of their function. The unwinder's register restore (`ldm` loading both `sp` and `pc`) and `longjmp` set `c->unw`. Every call site checks that flag after the call returns. The frame that owns the target (the target is one of its labels and its entry `sp` is above the target `sp`) reloads the registers and jumps there; every other frame returns.
- `runtime/jni.c`: a JNI environment and JavaVM in guest memory. Every slot of the function tables points at a host function (`RT_HOSTFN_BASE`) that is told its index. Classes, members, strings and arrays are handles. Java method calls are read according to their signature (varargs, `va_list` or `jvalue` arrays) and passed to JavaScript (`host/java.mjs`), which acts as the app's Java classes.
- Threads: the module is linked with shared, imported memory, and each guest thread runs in its own worker (`host/thread.mjs` under Node) on its own guest stack, wasm stack (`rt_set_stack`) and `Cpu`. Mutexes keep bionic's word layout (state, type and owner tid), and mutexes, condition variables, `pthread_once`, `pthread_join`, sleeps and the futex syscall wait on `memory.atomic.wait32`. Waiting isn't allowed on a browser's main thread, so the engine's main thread runs in a worker too.
- `runtime/vfs.c`: the filesystem, an in-memory tree in shared guest memory with file descriptors, `FILE`, directories, `stat` and file `mmap`. The host mounts the extracted OBB (`out/content`, with the desktop CoreScripts) under the app's files directory, `/data/data/com.roblox.client/files`; each content file is read on first use (`js_fs_load`). Everything the engine writes stays in memory.
- `runtime/hostzlib.c`: the zlib imports, served by zlib 1.2.11 (`reference/zlib.json`, fetched and checked by the build, built with `Z_SOLO`). `z_stream` has the same layout on 32-bit ARM and wasm32, so the guest's streams go to zlib as they are.
- Graphics: `runtime/hostgl.c` forwards the 91 GLES2, EGL and `ANativeWindow` imports to `host/gl.mjs` by index. That file implements them on WebGL 2, which accepts the engine's GLSL ES 1.00 shaders: GL names map to WebGL objects, uniform locations are numbered per program, softfp floats arrive as integer bits, and EGL answers with one RGBA8/D24S8 config on the page's canvas.
- Audio: `runtime/hostfmod.c` forwards the 75 FMOD imports to `host/audio.mjs`, which keeps FMOD's systems, groups, sounds, channels and DSPs and sends play, stop, volume, pitch, position and listener changes to a sink. WebAudio exists only on a page's main thread, so in the browser the sink posts them there; under Node it does nothing.
- `runtime/host*.c`: the imports, which are bionic's libc, libm, pthreads, dl, log and stdio. Math functions come from JavaScript (`js_math1`/`js_math2`). Each `H_<name>` reads its arguments from `r0`–`r3` and the guest stack.

## Differential testing

`python3 test/difftest.py <functions> <cases> <seed>` picks leaf functions (functions with no calls) from the generated C and builds them natively with `test/native_main.c`. It runs each one from the same random registers, VFP registers and memory in Unicorn (a real ARMv7 emulator) and in the recompiled code, then reports any difference in registers, VFP registers or memory.

## CoreScripts

The engine doesn't read its CoreScripts from files. All 1,820 of them (57 CoreScripts, 1,730 modules, 33 player scripts) are compiled into `libroblox.so` as bytecode, and no script file is ever opened, on the client or on the RCC. Android and desktop builds of that release shipped the same scripts, which pick the desktop or the touch interface from the input devices the engine reports. So the page reports what the visitor has: mouse and keyboard on a computer (desktop interface), touch on a phone or tablet (thumbstick, jump button, compact top bar).

`tools/content.py` still copies the 2018 desktop scripts pinned in `reference/corescripts.json` into the content folder for reference; editing them changes nothing in the game.

## Engine patches

`reference/engine-patches.json` lists the few bytes changed in the engine before it is translated, each checked against the original bytes by `tools/elfimage.py`:

- key events are offered to GuiService directly. The engine otherwise waits for text events that Android never sends, so `/` never opened the chat.
- GuiService compares the key code with `/` instead of the typed character, which Android leaves empty.

## Text boxes

As in the Android app, a text box being typed in is a native field drawn over the game: `showKeyboard2` opens it, `nativeGetTextBoxInfo` gives its place and font size, and `nativePassText` returns the text (`web/field.js`).

## Networking

The engine brings its own OpenSSL, curl and RakNet, so it only needs raw sockets. `runtime/net.c` gives it TCP and UDP sockets (fds 512 and up) whose received bytes land in a 512 KB ring in guest memory; `poll`, `select` and `recv` wait on a shared sequence word. Host names resolve to fake addresses (10.0.0.x) so the relay sees the real name. A network worker (`host/net-worker.mjs`, `web/net.js`) owns one WebSocket per socket to the site's `/sock-relay?t=tcp|udp&h=<host>&p=<port>`, which connects to the destination if `RELAY_ALLOW` permits it (by default the site's own hosts on its listening port, its public port, 80 and 443, all served by the site's own listener, and UDP to `GAME_ADDRESS` on `GAME_PORTS`). The engine compares whole host names, so assets and thumbnails only load when the site's public URL has no port. UDP datagrams are one WebSocket message each. Threads post to the worker in no fixed order, so every connection has a generation number, and a closed socket's slot is reused only after the worker has let go of it.

## Browser

`site2018` serves the client at `/webclient/` with cross-origin isolation (SharedArrayBuffer): `/games/start?placeId=` sends a signed-in player to `web/play.html`. The page compiles the module, creates the shared memory and starts:

- `web/engine.js`: loads `image.bin`, runs the constructors and `JNI_OnLoad`, then the app's own start order (`host/boot.mjs`, taken from `RobloxSettings.updateNativeSettings` and `FragmentGlView`): settings, `nativeInitClientSettings`, `nativeGameGlobalInit`, `nativeStartGame` and `nativeStartUpGraphics`. PlatformParams reports a mouse and keyboard on a computer and a touch screen on a phone or tablet. Mouse, wheel and keys (as Android key codes) go to `NativeInputInterface` and `nativePassKeyEvent`.
- `web/thread.js`: one worker per guest thread.
- `web/net.js`: the network worker.
- `web/audio-out.js`: plays the FMOD emulation's commands on WebAudio.

`/webclient/web/config` gives the page the place, the player, the base and API URLs, the relay URL and a game session cookie for the engine. Content files are read on demand with synchronous requests from the workers (`out/content.json` lists them).

## The app

`/app` runs the same engine as Roblox's 2018 app: Home, Games, Avatar, Friends, Chat, More and Events are the engine's own LuaApp screens, and leaving a game returns to it. It's off unless the site has `SITE_AS_APP=on`; otherwise leaving a game opens the game's page. The rest are site pages in a frame over the canvas, where the app used web views.

- Game and app swap inside one engine, in Android's order (`nativeShutDownGraphics`, `nativeStopGame` or `nativeStopApp`, then the other start and `nativeStartUpGraphics`), so the page loads once. Leaving waits for the engine's `gameDidLeave`; stopping sooner crashes it. If a swap fails or takes over 25 seconds, the page reloads.
- `web/app.js` answers what the app tells Android (open a page, launch a game, log out), and `web/hub.js` keeps the live connection for chat and notifications.
- `app/AppFlags.lua` turns on the bottom bar and the Lua Home and Games pages. `app/NativePage.lua` tells the page which tab is a site page. `app/Events.lua` fixes the Events screen, whose 2018 script never sent its request.
- Finished threads give their stacks to new ones (`runtime/hostthread.c`), so memory stays level over many swaps.

## Checking the recompiler

`python3 test/insntest.py ['<mnemonic regex>'] [encodings per shape] [cases]` finds every distinct instruction shape in the engine, translates each one alone and compares registers, flags, vector registers and memory with the Unicorn emulator. The remaining differences are data decoded as code (`vmul.p8`, `vld4` with wrapped registers, unpredictable `ldrd`) and `adr`, whose result depends on where the test puts it.

## Voice chat

The 2018 engine has no voice chat, so Roblox's own from December 2021 is ported to it. `voice/VoiceChat.lua` is the interface, run by the engine as a core script like Roblox's: the bubbles over players, Mute All and the mute buttons in the player list, the mic button in the menu's bottom bar, and Input Device and Output Device in the Settings tab. `voice/fetch.mjs` gets its pictures from that release. The mic on the top bar is not from 2021, when Roblox had none there: it is a 2018 top bar button with Roblox's 2021 mic pictures.

`web/voice.js` does the sound: it records with the browser, sends Opus to the site's `/voice-relay`, and plays the others by distance (full volume up to 7 studs, silent from 80). Players always join muted. The script and the page talk through the engine's notification calls.

`settings/SavedSettings.lua` is a second core script, which keeps the in-game settings in the browser for each player.

`web/VoiceChat.rsb` and `web/SavedSettings.rsb` are the two scripts compiled by the 2018 RCC. The engine only runs those, so a change to a `.lua` file does nothing until it is compiled again. `host/scripts.mjs` puts them in place of two of the engine's core scripts, which they start themselves.

## Status

Working against the 2018 RCC, checked in a browser:

- joining, movement, camera, jumping, swimming and climbing, on keyboard and mouse and with the touch controls
- chat with bubbles, the game menu, the player list and in-game reports
- several players in one server, seeing each other move and talk
- R6 and R15 bodies, bundles, animation packs, accessories, tools, meshes, decals and terrain
- sounds, badge awards, and the purchase prompt for game passes and catalog items

- voice chat, the fullscreen setting and F11, and in-game settings that are kept for the next game

Limits:

- Sound effects such as reverb and echo, and `PlaybackLoudness`, have no effect.
- Most old user-uploaded audio can't be downloaded from Roblox any more, so it stays silent.
- The core interface scripts are compiled into the engine, so replacing the CoreScripts files has no effect. The engine shows its desktop interface when there is a keyboard and mouse.
- Phones have only been tested by emulating one in Chromium. The engine needs about 400 MB of memory and a browser with WebGL 2 in workers.
- Voice chat needs a browser with WebCodecs and AudioWorklet and an https address, or it won't give the page a microphone. Only Chromium has been tested.
