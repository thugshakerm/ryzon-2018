# Setup guide

This sets up everything on one machine: the website, the browser client and the game server. At the end you sign up, press **Play** on a game, and the 2018 client opens in the browser and joins.

| Part | Folder | What it does |
| --- | --- | --- |
| Website | `site2018` | Pages, accounts, economy, and the APIs the game uses |
| Web client | `webclient2018` | The 2018 engine as WebAssembly. The website serves it, so it has no process of its own |
| Game server | `rcc2018` | Roblox's 2018 RCCService. One copy runs games, a second one draws avatar and place pictures |

Roblox's files are not in this repository. The steps below download them from public archives and check every file against a fixed checksum.

## What you need

- Ubuntu 24.04 with 4 cores, 8 GB of memory and 5 GB of free disk.
- On Windows, use WSL 2 with Ubuntu 24.04 and run every command inside it. This guide was tested on Ubuntu itself, not on WSL.
- Chrome or Edge to play.

Do the steps in order. Each one needs the one before it.

## 1. Install the tools

```bash
sudo dpkg --add-architecture i386
```

```bash
sudo apt update && sudo apt install -y git curl openssl clang lld python3-venv xvfb xauth wine wine32:i386 libgl1:i386 libgl1-mesa-dri:i386
```

Node 22.13 or later is needed. Ubuntu's own package is older, so install it from [nodejs.org](https://nodejs.org/en/download), then check:

```bash
node --version
```

## 2. Get the code

```bash
git clone https://github.com/thugshakerm/ryzon-2018.git && cd ryzon-2018
```

Every step below starts from this `ryzon-2018` folder.

## 3. Build the website

```bash
cd site2018 && npm run fetch && npm run build
```

This takes a minute or two. `npm run fetch` ends with a list of old images nobody has any more; that is normal.

Then make your settings file:

```bash
cd site2018 && cp .env.example .env && sed -i "s/^SITE_SECRET=.*/SITE_SECRET=$(openssl rand -hex 32)/; s/^RCC_ACCESS_KEY=.*/RCC_ACCESS_KEY=$(openssl rand -hex 16)/" .env
```

The website and the game server both read `site2018/.env`, so the domain and the key are only set here.

## 4. Point the test domain at your machine

`ryzon18.test` is not a real domain, so your computer has to be told where it is:

```bash
cd site2018 && npm run -s hosts | sudo tee -a /etc/hosts
```

On WSL, the browser runs in Windows and needs the same lines. Print them with `npm run -s hosts` and paste them at the end of `C:\Windows\System32\drivers\etc\hosts`, opened in Notepad as administrator.

## 5. Build the web client

```bash
cd webclient2018 && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

```bash
cd webclient2018 && .venv/bin/python tools/fetch.py && .venv/bin/python tools/gen.py vendor/lib/armeabi-v7a/libroblox.so out && .venv/bin/python tools/build.py && .venv/bin/python tools/content.py
```

This is the slow step: about 45 minutes on 4 cores. It downloads the 2018 Android app, translates its engine to C and compiles that to WebAssembly. If the last part stops, run it again; finished files are kept. It compiles 3 files at a time, each needing up to 2 GB of memory. Put `JOBS=1` before the `tools/build.py` command on a small machine, or a higher number on a big one.

## 6. Start the website

Linux only lets root use ports 80 and 443. Allow it for your user, once per boot:

```bash
sudo sysctl -w net.ipv4.ip_unprivileged_port_start=80
```

```bash
cd site2018 && npm start
```

Leave it running and open a second terminal. The first start also makes the keys the next step needs.

## 7. Set up the game server

```bash
cd rcc2018 && python3 tools/fetch.py && python3 tools/patch.py ../site2018/data/keys ryzon18.test && python3 tools/shaders.py ../webclient2018/out/content/shaders
```

- `patch.py` makes the server trust your site and your keys. Run it again if you change the domain or delete `site2018/data/keys`.
- `shaders.py` gives it shaders that work on Linux. Without it, avatar pictures come out plain blue.

Start the server that runs games, and leave it running:

```bash
cd rcc2018 && tools/run.sh game
```

In a third terminal, start the one that draws pictures:

```bash
cd rcc2018 && tools/run.sh pictures
```

Both wait until the website is up. The first start takes about 20 seconds while Wine sets itself up. Messages about ALSA only mean the machine has no sound card.

## 8. Check it

```bash
cd site2018 && npm run -s check
```

Every line should say `ok`. A `MISSING` line says what to do.

## 9. Let the browser run the game

Browsers only run the engine on a secure address, and `http://www.ryzon18.test` isn't one. For testing on your own machine:

1. Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` (in Edge, `edge://flags/...`).
2. Type `http://www.ryzon18.test` in the box, choose **Enabled** and relaunch.

A public site uses https instead, and its players don't have to do this. See [Putting it online](#putting-it-online).

## 10. Play

1. Open <http://www.ryzon18.test> and sign up.
2. Open <http://www.ryzon18.test/games/1/place> and press **Play**.

The web client opens by itself and joins the game. It is about 200 MB, so the first load takes a moment. The same happens from every other way in: **Join Game** on a friend's profile, **Join** in the server list, and games started by a party leader.

Make yourself the owner to get the Admin panel:

```bash
cd site2018 && npm run -s staff YourName owner
```

## Adding games

Use **Develop** on the site, or put `<id>.rbxlx` or `<id>.rbxl` in `site2018/game/places` with an `<id>.json` beside it:

```json
{ "name": "My Game", "description": "What it is about", "creatorId": 1, "creatorName": "YourName" }
```

## Putting it online

You need a server, and a domain of at most 14 characters, dots included (the name has to fit in the game server's file).

1. **DNS.** Point these names at the server: `example.com`, `*.example.com`, `*.api.example.com`, `*.cdn.example.com` and `versioncompatibility.api.example.com.example.com`. The last one looks odd, but the game server really asks for it.
2. **Certificate.** Get one certificate for all of those names. Wildcards need a DNS check, for example with [certbot](https://certbot.eff.org/). Save it as `/etc/caddy/site.crt` and `/etc/caddy/site.key`, readable by Caddy.
3. **Proxy.** Install Caddy, copy `site2018/Caddyfile.example` to `/etc/caddy/Caddyfile`, put your domain in it and reload Caddy. Keep both blocks: the game server uses plain http, so don't redirect http to https.
4. **Settings.** In `site2018/.env`, remove `TLS_PORT` and set:

   ```ini
   SITE_DOMAIN=example.com
   SITE_SCHEME=https
   PORT=8080
   PUBLIC_PORT=443
   TRUST_PROXY=1
   ```

5. **Game server.** Run `patch.py` again with your domain, then restart the website and both game servers.
6. **Firewall.** Open only ports 80 and 443. Ports 64989 and 64990 accept commands from anyone who can reach them, so they must stay closed. Players don't need the game ports (53640 to 53700): the website relays the game over https.

Back up `site2018/data`. It holds the accounts, the keys and everything people upload.

## When something goes wrong

Run `npm run -s check` first. Then:

| What you see | Why, and what to do |
| --- | --- |
| "The web client has not been built on this server yet." | Step 5 did not finish. Run its second command again |
| "Browsers only run the game over https, or with this address marked as secure." | Step 9. The address must match exactly, with `www` |
| "Failed to connect to the Game. (ID = 17)" | The game server is not running, or could not load the place. Look at its terminal |
| "Roblox version is out of date. (ID = 148)" | The game server started without the website on port 443. Set `TLS_PORT=443`, then restart the website and then the game server |
| The game returns to Home at once | Something blocks WebSockets between the browser and the site, such as a proxy or an extension |
| Avatars are plain blue | `shaders.py` in step 7 was skipped. Run it, delete `site2018/data/thumbnails` and restart the picture server |
| Pictures are grey placeholders | The picture server is not running |
| `EACCES` when the website starts | Run the `sysctl` line in step 6 |
| `sha256 mismatch` in a fetch step | The archive changed or the download broke. Run the step again |

The game server's own logs are in `~/.ryzon-rcc/drive_c/users/<you>/AppData/Local/Roblox/logs`.

More detail on each part: [`site2018`](site2018/README.md), [`webclient2018`](webclient2018/README.md), [`rcc2018`](rcc2018/README.md).
