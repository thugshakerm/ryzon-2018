# RCCService 2018

The 2018 game server is Roblox's own RCCService 0.366.0.264966 (gametest2, `version-3cc378f13f3e4400`, 4 Dec 2018), the same week as the 2.366 Android build the web client runs.

`python3 tools/fetch.py` downloads it into `vendor/RCCService` from archive.roblonium.com, checked against `reference/package.json`:

- the RCCService package itself (`RCCService.exe`, `OPENGL32.dll`, `Win32.366.1348.gsi`, `internalscripts/`)
- the files that package leaves out, taken from the archive's unlisted 2018 RCC (0.347.1.225742): `VMProtectSDK32.dll`, `content/`, `platformcontent/`, `shaders/`, `ssl/`

`RCCService.exe` is 32-bit Windows and links its C runtime statically, so `VMProtectSDK32.dll` is the only DLL it needs beside the system ones. Nothing under `vendor/` is committed.

## Running it

1. `python3 tools/fetch.py`
2. `python3 tools/patch.py ../site2018/data/keys <site domain>` puts the site's join keys in place of Roblox's ticket keys and makes the RCC trust the site's domain in place of robloxlabs.com (14 characters at most). It also makes the picture scripts load their poses and rigs from the site. It always starts from the RCCService.exe in `vendor/rcc.zip`, so it can be run again. It also turns off the RCC's client-version allowlist (two bytes in the security-key check), since the 2.366 Android client's key is SHA-1 of a version string we don't have; the ticket, protocol and other checks stay.
3. On Linux, `python3 tools/shaders.py ../webclient2018/out/content/shaders` converts the 2.366 client's shaders to desktop OpenGL. Without them the pictures are plain blue.
4. `tools/run.sh game` (port 64989) runs games, and `tools/run.sh pictures` (port 64990, on a virtual screen) draws avatars and places. Both use Wine and read `SITE_DOMAIN` and `RCC_ACCESS_KEY` from `../site2018/.env`. Start the website first: the RCC asks it for its settings and allowed versions once, when it starts, and later refuses every client with error 148 if that failed.

`run.sh` does the following, which has to be done by hand on Windows:

- It writes `AppSettings.xml` beside `RCCService.exe`:

  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <Settings>
  	<ContentFolder>content</ContentFolder>
  	<BaseUrl>http://www.<site domain></BaseUrl>
  	<SettingsKey>RCCService</SettingsKey>
  </Settings>
  ```

  The file needs Windows line endings, or every place fails with "Trust check failed". The base URL must have no port: the RCC builds its API hosts from it (`versioncompatibility.api.<env>.<domain>` for `www.<env>.<domain>`). With `www.<domain>` it asks `versioncompatibility.api.<domain>.<domain>`, so that name has to resolve to the site too, and the site has to answer on both port 80 and port 443.
- It sets `SettingsKey` (`RCCService`) and `AccessKey` (the site's `RCC_ACCESS_KEY`) in the registry, under `HKLM\Software\ROBLOX Corporation\Roblox`.
- It runs `RCCService.exe -Console -Verbose -Port <port>` with a clean environment. With some environments Wine aborts with `free(): invalid pointer` before it starts.

The SOAP ports take commands from anyone who can reach them, so keep them closed to the internet. The RCC's own log is in `%LOCALAPPDATA%\Roblox\logs`.

## What the join needs from the site

- `DFFlagCLI120342` on: the 2.366 client ends its join hash with a flags byte, and without this flag the RCC reads an optional string the client never sends. The site adds it to `/Setting/QuietGet/RCCServiceRCCService` by default.
- Client tickets of four parts, `timestamp;sig1;sig2;2`, both signatures RSA-2048 with SHA-1 (CryptoAPI's RSA_FULL provider): `sig2` over `userId\njobId\ntimestamp` (checked on connect) and `sig1` over `userId\nuserName\ncharacterAppearanceId\njobId\ntimestamp` (checked when the player is installed).
- The client's ticket packet (0x8A) is encrypted with RakNet's old DataBlockEncryptor (AES-128, key byte i = 7i xor 0xFE), so a dump of it can be read for debugging.

