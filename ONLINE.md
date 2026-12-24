# Putting it online

This runs a public site on your own domain, on one server.

## What you need

- **A server** with a fresh 64-bit Ubuntu 24.04, 4 cores, 8 GB of memory and 6 GB of free disk. 16 GB is better with many players. Not Windows Server.
- **A domain of at most 14 characters**, dots included. The name has to fit inside the game server's file. `ryzon.wtf` is 9.

## 1. Point the domain at the server

Make two **A** records with the server's IPv4 address:

| Type | Name | Value |
| --- | --- | --- |
| A | `@` (or `example.com`) | the server's address |
| A | `*` | the server's address |

- Remove other A, AAAA and CNAME records for the domain, unless you know you need them. A left-over one sends some names to the wrong place.
- **On Cloudflare, the cloud must be grey ("DNS only") on both.** Behind the orange cloud, Cloudflare's free certificate covers `www.example.com` but not names with two parts, such as `static.cdn.example.com`, so pictures, styles and scripts would not load.

Check from your own computer. Both should answer with the server's address:

```bash
nslookup www.example.com
```

```bash
nslookup static.cdn.example.com
```

## 2. Open the firewall

Open ports **80** and **443**, and your SSH port. Nothing else.

Never open 64989 and 64990: anyone who can reach them can run code on the game server. The game ports, 53640 to 53700, stay closed too. Players don't need them, because the website carries the game over https.

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

## 3. Run the setup

```bash
git clone https://github.com/thugshakerm/ryzon-2018.git && cd ryzon-2018
```

The build takes about 45 minutes, so run it inside `tmux`. It then keeps going if your connection drops; `tmux attach` brings it back.

```bash
tmux
```

```bash
./setup.sh --domain example.com --email you@example.com
```

Besides everything in [SETUP.md](SETUP.md), this gets two certificates from Let's Encrypt, sets up Caddy for https, and renews the certificates by itself. The email address is only for Let's Encrypt's warnings.

It ends with a list of checks that should all say `ok`.

## 4. Make your account

Open `https://www.example.com` and sign up straight away. The first account gets id 1. Then:

```bash
./setup.sh --owner YourName
```

## Moving an older copy

If the site already runs on this server in another way, stop that copy first, including any restart loops and forwarders somebody made for it. Setup refuses to start when the ports are taken, and shows what holds them.

To keep the accounts, copy the old `site2018/data`, `site2018/game` and `site2018/.env` into the new folder before running the setup. The keys are in `data`, and setup patches the game server for them.

## What is worth knowing

- **Always use `rcc2018/tools/patch.py` for the domain.** Replacing every `roblox.com` in `RCCService.exe` also changes the names in its control protocol, and it then answers "method not implemented" to everything. Leave `site2018/src/rcc.js` alone too: `roblox.com` belongs there.
- **Don't redirect http to https.** The game server asks for some files over plain http. Browsers are fine: set the address people get to `https://www.example.com`.
- **The server reaches itself directly.** Setup puts the site's names in `/etc/hosts` as `127.0.0.1`, so the game server doesn't go out to the internet and back.
- **Settings** are in `site2018/.env`. Restart the services after changing them.

Updating, backups and the services are in [SETUP.md](SETUP.md).
