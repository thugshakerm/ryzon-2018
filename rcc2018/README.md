# RCCService 2018

The 2018 game server is Roblox's own RCCService 0.366.0.264966 (gametest2, `version-3cc378f13f3e4400`, 4 Dec 2018), the same week as the 2.366 Android build the web client runs.

`python3 tools/fetch.py` downloads it into `vendor/RCCService` from archive.roblonium.com, checked against `reference/package.json`:

- the RCCService package itself (`RCCService.exe`, `OPENGL32.dll`, `Win32.366.1348.gsi`, `internalscripts/`)
- the files that package leaves out, taken from the archive's unlisted 2018 RCC (0.347.1.225742): `VMProtectSDK32.dll`, `content/`, `platformcontent/`, `shaders/`, `ssl/`

`RCCService.exe` is 32-bit Windows and links its C runtime statically, so `VMProtectSDK32.dll` is the only DLL it needs beside the system ones. Nothing under `vendor/` is committed.
