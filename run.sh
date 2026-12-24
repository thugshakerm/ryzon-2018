#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")" && pwd)
cd "$root/site2018"
[ -f .env ] || { echo 'Run ./setup.sh first.' >&2; exit 1; }
port=$(sed -n 's/^PORT=//p' .env | tail -n 1)
lowest=$(cat /proc/sys/net/ipv4/ip_unprivileged_port_start)
if [ "$(id -u)" != 0 ] && [ "$port" -lt "$lowest" ]; then
  echo "allowing this user to listen on port $port"
  sudo sysctl -q -w "net.ipv4.ip_unprivileged_port_start=$port"
fi
pids=()
stop() {
  trap - EXIT INT TERM
  kill "${pids[@]}" 2> /dev/null || true
  wait || true
}
trap stop EXIT
trap 'exit 0' INT TERM
node --env-file-if-exists=.env src/server.js &
pids+=($!)
"$root/rcc2018/tools/run.sh" game &
pids+=($!)
"$root/rcc2018/tools/run.sh" pictures &
pids+=($!)
echo 'Running. Press Ctrl+C to stop everything.'
wait -n
echo 'One part stopped, so the rest is stopping too. Its message is above.' >&2
exit 1
