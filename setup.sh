#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")" && pwd)
site=$root/site2018
client=$root/webclient2018
rcc=$root/rcc2018
domain=
email=
owner=

usage() {
  cat <<TEXT
Sets up the website, the browser client and the game server on this machine.
Run it again at any time: finished steps are skipped, and changed ones are redone.

  ./setup.sh                                          test on this computer, as http://www.ryzon18.test
  ./setup.sh --domain example.com --email you@x.com   run a public site on your own domain

  --owner NAME   after signing up as NAME, run ./setup.sh --owner NAME to get the Admin panel
TEXT
}
fail() { printf '\nSTOPPED: %s\n' "$1" >&2; exit 1; }
step() { printf '\n== %s\n' "$1"; }
trap 'printf "\nSTOPPED at line %s. Fix the message above, then run the same command again; finished steps are kept.\n" "$LINENO" >&2' ERR

while [ $# -gt 0 ]; do
  case $1 in
    --domain) domain=${2:?--domain needs a name}; shift 2 ;;
    --email) email=${2:?--email needs an address}; shift 2 ;;
    --owner) owner=${2:?--owner needs a username}; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 1 ;;
  esac
done

sudo=
[ "$(id -u)" = 0 ] || sudo=sudo
setting() { [ -f "$site/.env" ] && sed -n "s/^$1=//p" "$site/.env" | tail -n 1 | tr -d '\r' || true; }
put() {
  if grep -q "^$1=" "$site/.env"; then sed -i "s|^$1=.*|$1=$2|" "$site/.env"; else echo "$1=$2" >> "$site/.env"; fi
}
drop() { sed -i "/^$1=/d" "$site/.env"; }

if [ -n "$owner" ]; then
  cd "$site"
  exec npm run -s staff "$owner" owner
fi

[ -r /etc/os-release ] && . /etc/os-release
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || fail 'this needs 64-bit Linux on an Intel or AMD processor. On Windows, use WSL 2 with Ubuntu 24.04.'
command -v apt-get > /dev/null || fail 'this script installs its tools with apt, so it needs Ubuntu or Debian.'
[ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 24.04 ] || echo "Note: this was tested on Ubuntu 24.04, and this is ${PRETTY_NAME:-something else}."
current=$(setting SITE_DOMAIN)
domain=${domain:-${current:-ryzon18.test}}
domain=${domain,,}
[[ $domain =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail "$domain is not a domain name"
[ "${#domain}" -le 14 ] || fail "$domain is ${#domain} characters. The name has to fit in the game server's file, so it can be at most 14, dots included."
online=
[[ $domain == *.test ]] || online=1
free=$(df -Pm "$root" | awk 'NR == 2 { print $4 }')
[ -f "$client/out/roblox.wasm" ] || [ "$free" -ge 6000 ] || fail "only $free MB of disk is free, and the build needs about 6000."

step 'Tools'
packages=(git curl openssl clang lld python3-venv xvfb xauth wine wine32:i386 libgl1:i386 libgl1-mesa-dri:i386)
[ -z "$online" ] || packages+=(caddy certbot)
missing=()
for p in "${packages[@]}"; do dpkg-query -W -f '${Status}' "$p" 2> /dev/null | grep -q 'ok installed' || missing+=("$p"); done
if [ ${#missing[@]} -gt 0 ]; then
  echo "installing ${missing[*]}"
  $sudo dpkg --add-architecture i386
  $sudo apt-get update -q
  $sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -q "${missing[@]}"
fi
node_ok() { command -v node > /dev/null && node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'; }
if ! node_ok; then
  echo 'installing Node 22 from nodejs.org'
  folder=$(mktemp -d)
  base=https://nodejs.org/dist/latest-v22.x
  curl -fsSL "$base/SHASUMS256.txt" -o "$folder/sums"
  file=$(awk '/linux-x64\.tar\.xz$/ { print $2 }' "$folder/sums")
  curl -fsSL "$base/$file" -o "$folder/$file"
  (cd "$folder" && grep " $file\$" sums | sha256sum -c -)
  $sudo tar -xJf "$folder/$file" -C /usr/local --strip-components=1 --exclude='*/README.md' --exclude='*/LICENSE' --exclude='*/CHANGELOG.md'
  hash -r
  node_ok || fail "node is still $(node --version 2> /dev/null || echo missing). Another copy comes first in your PATH: $(command -v node)"
fi
echo "node $(node --version), all tools installed"

step 'Settings'
if [ ! -f "$site/.env" ]; then
  cp "$site/.env.example" "$site/.env"
  put SITE_SECRET "$(openssl rand -hex 32)"
  put RCC_ACCESS_KEY "$(openssl rand -hex 16)"
fi
chmod 600 "$site/.env"
put SITE_DOMAIN "$domain"
drop APP_SITE
if [ -n "$online" ]; then
  drop TLS_PORT
  put SITE_SCHEME https
  put PORT 8080
  put PUBLIC_PORT 443
  put TRUST_PROXY 1
fi
echo "domain $domain, in site2018/.env"

step 'Website files'
(cd "$site" && npm run -s fetch && npm run -s build)

step 'Names on this machine'
names=$(cd "$site" && npm run -s hosts)
if printf '%s\n' "$names" | grep -vxFf /etc/hosts > /dev/null; then
  { echo "$names" | grep -vxFf /etc/hosts || true; } | $sudo tee -a /etc/hosts > /dev/null
  echo 'added to /etc/hosts'
else
  echo 'already in /etc/hosts'
fi

step 'Web client'
cd "$client"
[ -x .venv/bin/pip ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
.venv/bin/python tools/fetch.py
stamp=$(cat tools/*.py reference/* 2> /dev/null | sha256sum | cut -d' ' -f1)
if [ "$(cat out/gen/.stamp 2> /dev/null)" != "$stamp" ]; then
  echo 'translating the engine to C, a few minutes'
  .venv/bin/python tools/gen.py vendor/lib/armeabi-v7a/libroblox.so out
  echo "$stamp" > out/gen/.stamp
fi
if [ -z "${JOBS:-}" ]; then
  cores=$(nproc)
  memory=$(awk '/MemTotal/ { print int($2 / 2200000) }' /proc/meminfo)
  JOBS=$((cores < memory ? cores : memory))
  [ "$JOBS" -ge 1 ] || JOBS=1
fi
export JOBS
[ -f out/roblox.wasm ] || echo "compiling the engine with $JOBS at a time: about 30 minutes on 4 cores, longer on fewer"
.venv/bin/python tools/build.py

step 'Game server files'
cd "$rcc"
(cd "$site" && npm run -s keys)
stamp=$({ echo "$domain"; cat "$site"/data/keys/rbxsig*.pem tools/*.py reference/* "$client"/reference/*.json "$client"/tools/content.py; } 2> /dev/null | sha256sum | cut -d' ' -f1)
if [ "$(cat vendor/.stamp 2> /dev/null)" != "$stamp" ] || [ ! -f vendor/RCCService/RCCService.exe ]; then
  python3 tools/fetch.py
  python3 tools/patch.py "$site/data/keys" "$domain"
  (cd "$client" && .venv/bin/python tools/content.py)
  python3 tools/shaders.py "$client/out/content/shaders"
  rm -rf "$site/data/thumbnails"
  echo "$stamp" > vendor/.stamp
else
  echo "already set up for $domain"
fi

step 'Voice chat pictures'
node "$client/voice/fetch.mjs"

step 'Packing the client for faster downloads'
node "$client/tools/compress.mjs"

if [ -n "$online" ]; then
  step 'Certificates'
  first=$(printf '%s\n' "$names" | cut -d' ' -f2- | tr ' ' '\n' | head -n 60 | paste -sd,)
  second=$(printf '%s\n' "$names" | cut -d' ' -f2- | tr ' ' '\n' | tail -n +61 | paste -sd,)
  $sudo tee /usr/local/bin/ryzon-certificates > /dev/null <<'HOOK'
#!/bin/sh
set -e
domain=$1
for i in 1 2; do
  live=/etc/letsencrypt/live/$domain-$i
  [ -f "$live/fullchain.pem" ] || continue
  install -o caddy -g caddy -m 644 "$live/fullchain.pem" "/etc/caddy/ryzon-$i.crt"
  install -o caddy -g caddy -m 600 "$live/privkey.pem" "/etc/caddy/ryzon-$i.key"
done
HOOK
  $sudo chmod 755 /usr/local/bin/ryzon-certificates
  for i in 1 2; do
    if $sudo test -f "/etc/letsencrypt/live/$domain-$i/fullchain.pem"; then
      echo "certificate $i is there"
      continue
    fi
    [ -n "$email" ] || fail "the first run for a domain needs --email, which Let's Encrypt uses for expiry warnings"
    [ "$i" = 1 ] && list=$first || list=$second
    $sudo certbot certonly --standalone --non-interactive --agree-tos -m "$email" --cert-name "$domain-$i" -d "$list" \
      --pre-hook 'systemctl stop caddy' --post-hook 'systemctl start caddy' --deploy-hook "/usr/local/bin/ryzon-certificates $domain" \
      || fail "Let's Encrypt could not reach this server. $domain and *.$domain must be A records with this server's address (in Cloudflare, with the cloud grey, not orange), there must be no AAAA records, and port 80 must be open."
  done
  $sudo /usr/local/bin/ryzon-certificates "$domain"
  wanted=$(sed "s/example\.com/$domain/g" "$site/Caddyfile.example")
  if [ "$($sudo cat /etc/caddy/Caddyfile 2> /dev/null)" != "$wanted" ]; then
    [ ! -f /etc/caddy/Caddyfile ] || $sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.$(date +%Y%m%d%H%M%S)"
    echo "$wanted" | $sudo tee /etc/caddy/Caddyfile > /dev/null
    echo 'wrote /etc/caddy/Caddyfile; the one that was there is kept beside it'
  fi
  $sudo systemctl enable -q caddy
  $sudo systemctl restart caddy
fi

if [ ! -d /run/systemd/system ]; then
  step 'Done'
  echo 'systemd is not running here, so start everything with ./run.sh and leave it open.'
  exit 0
fi

step 'Services'
user=$(id -un)
group=$(id -gn)
unit() { $sudo tee "/etc/systemd/system/$1.service" > /dev/null; }
unit ryzon-site <<UNIT
[Unit]
Description=Ryzon 2018 website
After=network-online.target
Wants=network-online.target

[Service]
User=$user
Group=$group
WorkingDirectory=$site
ExecStart=$(command -v node) --env-file-if-exists=.env src/server.js
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
for kind in game pictures; do
  unit "ryzon-$kind" <<UNIT
[Unit]
Description=Ryzon 2018 RCCService ($kind)
After=ryzon-site.service
Wants=ryzon-site.service

[Service]
User=$user
Group=$group
Environment=HOME=$HOME
WorkingDirectory=$rcc
ExecStart=/bin/bash $rcc/tools/run.sh $kind
Restart=always
RestartSec=5
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
UNIT
done
$sudo systemctl daemon-reload
$sudo systemctl stop ryzon-game ryzon-pictures ryzon-site
for port in $(setting PORT) $(setting TLS_PORT) 64989 64990; do
  if (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then
    $sudo ss -ltnp "sport = :$port" || true
    fail "something else already uses port $port (shown above). Stop it, for example an older copy of this site, then run this again."
  fi
done
$sudo systemctl enable -q ryzon-site ryzon-game ryzon-pictures
$sudo systemctl start ryzon-site ryzon-game ryzon-pictures

step 'Check'
echo 'waiting for everything to start'
ready=
for _ in $(seq 24); do
  sleep 5
  if (cd "$site" && npm run -s check) > /tmp/ryzon-check.$$ 2>&1; then ready=1; break; fi
done
cat /tmp/ryzon-check.$$
rm -f /tmp/ryzon-check.$$
[ -n "$ready" ] || fail 'some parts are not ready. Look at "journalctl -u ryzon-site -u ryzon-game -u ryzon-pictures -n 80", and at TROUBLESHOOTING.md.'
if [ -n "$online" ]; then
  echo "Open https://www.$domain and sign up. The first account gets id 1."
else
  echo 'Open http://www.ryzon18.test and sign up. For testing without https, do "Let the browser run the game" in SETUP.md first.'
fi
echo 'Then run ./setup.sh --owner YourName to get the Admin panel.'
