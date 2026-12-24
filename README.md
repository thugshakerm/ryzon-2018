# ryzon-2018

A recreation of 2018 Roblox: the website, a browser client and the setup for the official game server.

| Folder | What it is |
| --- | --- |
| [`site2018`](site2018/README.md) | The website, its APIs, the economy and trading |
| [`webclient2018`](webclient2018/README.md) | The 2018 Android client recompiled to WebAssembly, for playing in the browser |
| [`rcc2018`](rcc2018/README.md) | Setup and patches for the 2018 RCCService |

## Running it

On Ubuntu 24.04, or WSL 2 on Windows:

```bash
git clone https://github.com/thugshakerm/ryzon-2018.git && cd ryzon-2018 && ./setup.sh
```

| Guide | For |
| --- | --- |
| [SETUP.md](SETUP.md) | Setting it up, playing, updating and backups |
| [ONLINE.md](ONLINE.md) | Running it on a server with your own domain |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | What each problem means and how to fix it |
| [MANUAL.md](MANUAL.md) | Every step by hand |

Roblox's own files are not in this repository. The setup downloads them from public archives and checks them.
