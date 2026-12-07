#!/usr/bin/env bash
# Stop only the processes this verification run started. Evidence under /tmp/verify-bip/evidence stays.
set -euo pipefail
RUN=/tmp/verify-bip

stop_pid() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  local pid
  pid="$(cat "$file")"
  if kill -0 "$pid" 2>/dev/null; then
    local pgid
    pgid="$(ps -o pgid= -p "$pid" | tr -d ' ')"
    kill -TERM -- "-$pgid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    sleep 0.3
    kill -KILL -- "-$pgid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$file"
}

stop_pid "$RUN/chrome.pid"
stop_pid "$RUN/preview.pid"
stop_pid "$RUN/cloudflared.pid"
stop_pid "$RUN/playtest-server.pid"
stop_pid "$RUN/server.pid"
echo "cleaned processes. evidence remains in $RUN/evidence"
