#!/usr/bin/env bash
# Start the game server and Vite for verification. Refuse if those ports are already taken.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
RUN=/tmp/verify-bip
mkdir -p "$RUN/evidence"

port_busy() {
  node -e '
    const net = require("net");
    const port = Number(process.argv[1]);
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.end(); process.exit(0); });
    socket.once("error", () => process.exit(1));
    socket.setTimeout(300, () => { socket.destroy(); process.exit(1); });
  ' "$1"
}

if [[ -f "$RUN/server.pid" ]] && kill -0 "$(cat "$RUN/server.pid")" 2>/dev/null; then
  echo "already running pid $(cat "$RUN/server.pid")"
  exit 0
fi

if port_busy 5173 || port_busy 8787; then
  echo "refuse: 5173 or 8787 is already in use. This skill will not attach to a shared instance." >&2
  exit 1
fi

cd "$ROOT"
set -m
HOST=127.0.0.1 PORT=8787 npm run dev >"$RUN/dev.log" 2>&1 &
echo $! >"$RUN/server.pid"

for _ in $(seq 1 50); do
  if curl -sf -m 1 http://127.0.0.1:8787/health >/dev/null && curl -sf -m 1 -o /dev/null http://127.0.0.1:5173/; then
    echo "ready pid $(cat "$RUN/server.pid")"
    exit 0
  fi
  sleep 0.2
done

echo "server did not become ready. log: $RUN/dev.log" >&2
exit 1
