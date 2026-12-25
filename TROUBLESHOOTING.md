# Troubleshooting

Start with the check. Every line should say `ok`, and a `MISSING` line says what to do:

```bash
cd site2018 && npm run -s check
```

Then read the logs:

```bash
journalctl -u ryzon-site -u ryzon-game -u ryzon-pictures -n 100
```

If nothing here fits, run `./setup.sh` again. It redoes only what is missing or changed.

## Setting up

| What you see | Why, and what to do |
| --- | --- |
| It downloads a lot of files | Roblox's files are not in the repository, so setup fetches them. It is meant to do that |
| `sha256 mismatch` or `checksum mismatch` | The download broke, or the archive changed the file. Run setup again. If it keeps failing on the same file, open an issue with its name. Don't edit the checksum |
| `N assets unavailable` | Normal. Nobody has those old images any more, and the site works without them |
| `Could not resolve host`, timeouts or 429 while fetching | The server's network or the archive is busy. Wait a few minutes and run setup again |
| The engine build stops with `Killed` | Not enough memory. Run `JOBS=1 ./setup.sh`. Finished files are kept |
| `something else already uses port ...` | An older copy of the site, or another web server, is running. The line above it names the program |
| `Let's Encrypt could not reach this server` | The DNS records or the firewall. See steps 1 and 2 of [ONLINE.md](ONLINE.md) |
| `the site domain must be at most 14 characters` | The name has to fit in the game server's file. Use a shorter domain |
| `EACCES` when the website starts by hand | Ports 80 and 443 need permission. Use `./run.sh` or the services, which ask for it |

## The site

| What you see | Why, and what to do |
| --- | --- |
| The page has no styles or pictures | The `cdn` names don't reach the server. `nslookup static.cdn.example.com` must give its address. On Cloudflare, the cloud must be grey |
| "Internal Server Error" | A bug. `journalctl -u ryzon-site -n 50` shows it; include that text when you report it |
| Pages look old after an update | Run `./setup.sh` after `git pull`. The pages are built from templates, so pulling alone is not enough |

## Pictures of avatars, items and places

| What you see | Why, and what to do |
| --- | --- |
| Grey placeholders everywhere | The picture server is not running. `systemctl status ryzon-pictures` |
| `ECONNREFUSED 127.0.0.1:64990` in the site's log | The same. RCCService closes itself when it is idle ("Lease expired"), and `run.sh` starts it again within seconds. If it stays away, somebody started `RCCService.exe` directly instead of with `run.sh` |
| Avatars are plain blue | The game server has no shaders for Linux. Run `rcc2018/tools/shaders.py` as in [MANUAL.md](MANUAL.md), then clear the pictures as below |
| An R15 avatar is only a floating head, or its body is missing | The body parts could not be downloaded. Run `patch.py` again: it makes them load from your own site instead of `assetgame.roblox.com`. Then clear the pictures |
| Games don't start and pictures stay placeholders, and the site's log shows 401 for `Roblox/WinInet` | The game servers' key doesn't match. `RCC_ACCESS_KEY` in `site2018/.env` must be the one they were started with: run `./setup.sh` again |
| Full-body pictures fail with `OpenJobEx: HTTP 404`, while headshots work | The pose, asset 532421348, is being asked for at `www.roblox.com`, which no longer gives it out. Run `patch.py` again: it makes poses load from your own site |
| Old wrong pictures stay | Clear them |

To clear the pictures, so that all of them are drawn again:

```bash
rm -rf site2018/data/thumbnails && sudo systemctl restart ryzon-site ryzon-pictures
```

## Playing

| What you see | Why, and what to do |
| --- | --- |
| `This game could not be started`, and the game server's log says `Malformed data (-6 != ...)` | The game server got a place packed the way today's Studio does it, which the 2018 engine can't read. The website unpacks those places, so its code is older than December 25, 2026, or it wasn't restarted after the update. The game server and the web client are fine. Run `git pull` (see below if it complains), then `sudo systemctl restart ryzon-site`. The check's `place files` line names any file that can't be read at all |
| `git pull` says `Your local changes would be overwritten` | Files were edited on this machine. Run `git stash push -- . ':!site2018/game'`, then `git pull` again. That sets the edits aside but leaves your places alone. `git stash show -p` shows them |
| "The web client has not been built on this server yet." | The engine build did not finish. Run `./setup.sh` |
| "Browsers only run the game over https, or with this address marked as secure." | Use the `https` address. For local testing, do step 2 of [SETUP.md](SETUP.md); the address must match exactly, with `www` |
| "Failed to connect to the Game. (ID = 17)" | The game did not start, or the place could not load. `journalctl -u ryzon-game -n 50` |
| `MemoryInputStream::read offset is out of bounds` | A place saved by a newer Studio. The site converts those by itself since December 2026, so update, then start the game again |
| "Roblox version is out of date. (ID = 148)" | The game server started before the website answered on https. Restart `ryzon-site`, then `ryzon-game` |
| The game returns to Home at once | Something between the browser and the site blocks WebSockets, such as a proxy or an extension |
| `OpenJobEx` says "method not implemented" | Somebody replaced every `roblox.com` in `RCCService.exe` or in `site2018/src/rcc.js`. Put `rcc.js` back with `git checkout site2018/src/rcc.js`, delete `rcc2018/vendor/.stamp` and run `./setup.sh` |
| `assetgame...:443 refused` | The names in `/etc/hosts` are missing, or nothing answers https. Run `./setup.sh`; it checks both |
| `SSL connect error (35)` about monitoring | Harmless. RCCService reports statistics to a Roblox address that is gone |
| Messages about ALSA or `fixme:` | Harmless. They come from Wine |

RCCService's own logs are in `~/.ryzon-rcc/drive_c/users/<you>/AppData/Local/Roblox/logs`.
