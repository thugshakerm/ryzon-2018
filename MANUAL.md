# Setting it up by hand

[`./setup.sh`](SETUP.md) does all of this. Use this page to understand it, or to redo one step.

Run every command from the `ryzon-2018` folder: each block starts there and goes into the folder it needs. Do the steps in order, because each one needs the one before it.

## 1. Install the tools

```bash
sudo dpkg --add-architecture i386
```

```bash
sudo apt update && sudo apt install -y git curl openssl clang lld python3-venv xvfb xauth wine wine32:i386 libgl1:i386 libgl1-mesa-dri:i386
```

Node 22.15 or later is needed (an older one starts the site but can't convert places saved by today's Studio, and games then stop with `Malformed data (-6 != ...)`). Ubuntu's own package is older, so install it from [nodejs.org](https://nodejs.org/en/download), then check:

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

This takes a minute or two. `npm run fetch` ends with a number of old images nobody has any more; that is normal.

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

Then pack the files, so browsers download about half as much:

```bash
node webclient2018/tools/compress.mjs
```

## 6. Start the website

Linux only lets root use ports 80 and 443. Allow it for your user, once per boot:

```bash
sudo sysctl -w net.ipv4.ip_unprivileged_port_start=80
```

```bash
cd site2018 && npm start
```

Leave it running and open a second terminal.

## 7. Set up the game server

```bash
cd site2018 && npm run -s keys
```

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
