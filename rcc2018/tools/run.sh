#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
settings=${ENV_FILE:-$root/../site2018/.env}
rcc=$root/vendor/RCCService
prefix=${WINEPREFIX:-$HOME/.ryzon-rcc}

fail() { echo "$1" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" "$settings" | tail -n 1 | tr -d '\r'; }

case ${1:-} in
  game) port=${2:-64989} ;;
  pictures) port=${2:-64990} ;;
  *) fail 'usage: run.sh game|pictures [port]' ;;
esac
[ -f "$settings" ] || fail "$settings is missing: copy .env.example to .env first"
[ -f "$rcc/RCCService.exe" ] || fail 'RCCService is missing: run python3 tools/fetch.py first'
domain=$(setting SITE_DOMAIN)
key=$(setting RCC_ACCESS_KEY)
[ -n "$domain" ] && [ -n "$key" ] || fail "SITE_DOMAIN and RCC_ACCESS_KEY must be set in $settings"

run() { env -i PATH=/usr/bin:/bin HOME="$HOME" WINEPREFIX="$prefix" WINEARCH=win32 WINEDEBUG=-all "$@"; }

sed 's/$/\r/' > "$rcc/AppSettings.xml" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<Settings>
	<ContentFolder>content</ContentFolder>
	<BaseUrl>http://www.$domain</BaseUrl>
	<SettingsKey>RCCService</SettingsKey>
</Settings>
XML

mkdir -p "$prefix"
exec 9> "$prefix/setup.lock"
flock 9
[ -d "$prefix/drive_c" ] || run wineboot -i > /dev/null 2>&1 9>&-
registry='HKLM\Software\ROBLOX Corporation\Roblox'
run wine reg add "$registry" /v SettingsKey /d RCCService /f > /dev/null 9>&-
run wine reg add "$registry" /v AccessKey /d "$key" /f > /dev/null 9>&-
flock -u 9
exec 9>&-

for address in "www.$domain/80" "versioncompatibility.api.$domain.$domain/443"; do
  until (exec 3<> "/dev/tcp/$address") 2> /dev/null; do
    echo "waiting for the website on ${address/\//:}"
    sleep 5
  done
done

cd "$rcc"
echo "RCCService ($1) for $domain on port $port"
if [ "$1" = pictures ]; then
  exec xvfb-run -a -s '-screen 0 1024x768x24' bash -c 'exec env -i PATH=/usr/bin:/bin HOME="$HOME" DISPLAY="$DISPLAY" XAUTHORITY="$XAUTHORITY" WINEPREFIX="$0" WINEARCH=win32 WINEDEBUG=-all WINEDLLOVERRIDES="opengl32=n,b" wine RCCService.exe -Console -Verbose -Port "$1"' "$prefix" "$port"
fi
run wine RCCService.exe -Console -Verbose -Port "$port"
