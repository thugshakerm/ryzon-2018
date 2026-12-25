# Setup guide

This sets up everything on one machine: the website, the browser client and the game server. At the end you sign up, press **Play** on a game, and the 2018 client opens in the browser and joins.

| Part | Folder | What it does |
| --- | --- | --- |
| Website | `site2018` | Pages, accounts, economy, and the APIs the game uses |
| Web client | `webclient2018` | The 2018 engine as WebAssembly. The website serves it, so it has no process of its own |
| Game server | `rcc2018` | Roblox's 2018 RCCService. One copy runs games, a second one draws avatar and place pictures |

Roblox's own files are not in this repository, and that is on purpose: they belong to Roblox, and some are bigger than GitHub accepts. The setup script downloads them from public archives and checks every file against a fixed checksum. That is the "fetching" you see.

- Putting it on a server with a domain: [ONLINE.md](ONLINE.md)
- Something went wrong: [TROUBLESHOOTING.md](TROUBLESHOOTING.md)
- Doing each step by hand: [MANUAL.md](MANUAL.md)

## What you need

- 64-bit Ubuntu 24.04 with 4 cores, 8 GB of memory and 6 GB of free disk. The game server is a Windows program, but it runs under Wine, so **don't use Windows Server**.
- On a Windows PC, use WSL 2 with Ubuntu 24.04 and run every command inside it. This guide was tested on Ubuntu itself, not on WSL.
- Chrome or Edge to play.

## 1. Set it up

```bash
git clone https://github.com/thugshakerm/ryzon-2018.git && cd ryzon-2018
```

```bash
./setup.sh
```

The script installs the tools, downloads and builds everything, makes the keys and passwords, patches the game server, and starts three services. The first run takes about 45 minutes on 4 cores, nearly all of it compiling the engine. It ends with a list of checks that should all say `ok`.

If it stops, it says why. Fix that and run the same command again: finished steps are kept.

On a machine without systemd (some WSL setups), the script says so at the end. Start everything with this instead and leave it open:

```bash
./run.sh
```

## 2. Let the browser run the game

Browsers only run the engine on a secure address, and `http://www.ryzon18.test` isn't one. For testing on your own machine:

1. Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` (in Edge, `edge://flags/...`).
2. Type `http://www.ryzon18.test` in the box, choose **Enabled** and relaunch.

A site with a real domain uses https, and its players don't have to do this.

On WSL, the browser runs in Windows, which doesn't know `ryzon18.test`. Print the names with the command below, and paste them at the end of `C:\Windows\System32\drivers\etc\hosts`, opened in Notepad as administrator.

```bash
cd site2018 && npm run -s hosts
```

## 3. Play

1. Open <http://www.ryzon18.test> and sign up.
2. Open <http://www.ryzon18.test/games/1/place> and press **Play**. The web client opens by itself and joins.
3. Make yourself the owner to get the Admin panel:

```bash
./setup.sh --owner YourName
```

## The app

Signing in opens the site as Roblox's 2018 app, on phones and computers. The admin panel stays at `/admin`. For the classic website, open `/home?classic=1`; to turn the app off for everyone, put `APP_SITE=off` in `site2018/.env` and restart the site.

## Voice chat

Players turn it on under **Settings › Privacy** on the site (13 or older). In a game they press the microphone on the top bar, in the menu or over their own head. The browser asks for the microphone the first time, and only on an `https` address, or on this computer after step 2. To turn it off for everyone, put `VOICE_CHAT=off` in `site2018/.env` and restart the site.

## The services

| Service | What it runs |
| --- | --- |
| `ryzon-site` | The website |
| `ryzon-game` | The RCCService that runs games |
| `ryzon-pictures` | The RCCService that draws avatars, items and places |

They start with the machine and restart when they stop. RCCService closes itself now and then, so never start `RCCService.exe` directly; `rcc2018/tools/run.sh` keeps it running.

```bash
sudo systemctl restart ryzon-site ryzon-game ryzon-pictures
```

```bash
journalctl -u ryzon-site -u ryzon-game -u ryzon-pictures -n 100
```

## Forgot Password emails

The site needs a mail account to send reset links. Any provider that offers SMTP works. Fill these lines in `site2018/.env`, then restart the site:

```
MAIL_HOST=smtp.example.com
MAIL_PORT=587
MAIL_USER=your-user
MAIL_PASSWORD=your-password
MAIL_FROM=noreply@your-domain
```

If the lines are missing, add them. Use port 465 if your provider says so.

Without them, Forgot Password still takes requests, and they show up in the admin panel under **Password Resets**. Open the user there and press **Make Password Reset Link** to get a link you can send them yourself.

Players are found by the email they saved in Settings. Sign-up doesn't ask for one, so tell them to add it.

## Updating

```bash
git pull && ./setup.sh
```

This redoes only what changed. When the engine changed, that includes compiling it again, about 30 minutes; the site stays up meanwhile. If `git pull` complains about local changes, somebody edited the files on this machine. Set the edits aside first with `git stash push -- . ':!site2018/game'`, which leaves your places alone.

## Backups

Back up `site2018/data`, `site2018/game` and `site2018/.env`. They hold the accounts, the keys, the uploads and the places. Everything else can be made again.

## Adding games

Use **Develop** on the site, or put `<id>.rbxlx` or `<id>.rbxl` in `site2018/game/places` with an `<id>.json` beside it:

```json
{ "name": "My Game", "description": "What it is about", "creatorId": 1, "creatorName": "YourName" }
```

More detail on each part: [`site2018`](site2018/README.md), [`webclient2018`](webclient2018/README.md), [`rcc2018`](rcc2018/README.md).
