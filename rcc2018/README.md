# RCCService 2018

The 2018 game server is Roblox's own RCCService 0.366.0.264966 (gametest2, `version-3cc378f13f3e4400`, 4 Dec 2018), the same week as the 2.366 Android build the web client runs.

`python3 tools/fetch.py` downloads it into `vendor/RCCService` from archive.roblonium.com, checked against `reference/package.json`:

- the RCCService package itself (`RCCService.exe`, `OPENGL32.dll`, `Win32.366.1348.gsi`, `internalscripts/`)
- the files that package leaves out, taken from the archive's unlisted 2018 RCC (0.347.1.225742): `VMProtectSDK32.dll`, `content/`, `platformcontent/`, `shaders/`, `ssl/`

`RCCService.exe` is 32-bit Windows and links its C runtime statically, so `VMProtectSDK32.dll` is the only DLL it needs beside the system ones. Nothing under `vendor/` is committed.

## Running it

1. `python3 tools/fetch.py`
2. `python3 tools/patch.py ../site2018/data/keys <site domain>` puts the site's join keys in place of Roblox's ticket keys and makes the RCC trust the site's domain in place of robloxlabs.com (14 characters at most). It always starts from the RCCService.exe in `vendor/rcc.zip`, so it can be run again.
3. Beside `RCCService.exe`, `AppSettings.xml`:

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <Settings>
   	<ContentFolder>content</ContentFolder>
   	<BaseUrl>http://www.<site domain></BaseUrl>
   	<SettingsKey>RCCService</SettingsKey>
   </Settings>
   ```

4. The settings key is also read from the registry: `HKLM\Software\ROBLOX Corporation\Roblox`, values `SettingsKey` (`RCCService`) and `AccessKey`.
5. `RCCService.exe -Console -Verbose -Port 64989` serves SOAP on that port. Its own log is in `%LOCALAPPDATA%\Roblox\logs`.

It also runs under Wine (32-bit, `wine32`) on Linux. Start Wine with a clean environment (`env -i PATH=/usr/bin:/bin HOME=$HOME WINEPREFIX=… wine …`): with some environments `wine` aborts with `free(): invalid pointer` before it starts.
