#!/bin/sh
# Production entrypoint: PocketBase and the server together.
set -eu
HOME_DIR="${CODEOTTER_HOME:-$(cd "$(dirname "$0")/.." && pwd)}"
DATA="$HOME_DIR/pb_data"
RUN_AS="${CODEOTTER_USER:-codeotter}"
if [ "$(id -u)" = 0 ] && [ "$RUN_AS" != root ] && id "$RUN_AS" >/dev/null 2>&1; then
  if ! command -v setpriv >/dev/null 2>&1; then
    echo "setpriv not found; cannot drop root for $RUN_AS" >&2
    exit 1
  fi
  mkdir -p "$DATA"
  for d in "$DATA" ${CODEOTTER_SANDBOX_DIR:-}; do
    if [ -d "$d" ]; then find "$d" \! -user "$RUN_AS" -exec chown -h "$RUN_AS:$RUN_AS" {} +; fi
  done
  SOCK="${DOCKER_HOST:-unix:///var/run/docker.sock}"
  SOCK="${SOCK#unix://}"
  if [ -S "$SOCK" ]; then GROUPS_ARG="--groups=$(stat -c %g "$SOCK")"; else GROUPS_ARG="--clear-groups"; fi
  export HOME="$(getent passwd "$RUN_AS" | cut -d: -f6)"
  exec setpriv --reuid="$RUN_AS" --regid="$RUN_AS" "$GROUPS_ARG" --inh-caps=-all --bounding-set=-all --no-new-privs sh "$0" "$@"
fi
PB="$(command -v pocketbase || ls "$HOME_DIR"/.pb/pocketbase* 2>/dev/null | head -1)"
if [ -z "$PB" ]; then
  echo "PocketBase binary not found (expected on PATH or in $HOME_DIR/.pb/)" >&2
  exit 1
fi
PB_ADMIN_EMAIL="${PB_ADMIN_EMAIL:-admin@codeotter.local}"
if [ -z "${PB_ADMIN_PASSWORD:-}" ]; then
  mkdir -p "$DATA"
  PW_FILE="$DATA/.pb_admin_password"
  if [ ! -s "$PW_FILE" ]; then
    (umask 077 && od -An -N24 -tx1 /dev/urandom | tr -d ' \n' > "$PW_FILE")
  fi
  PB_ADMIN_PASSWORD="$(cat "$PW_FILE")"
fi
export PB_ADMIN_EMAIL PB_ADMIN_PASSWORD
export PB_URL="${PB_URL:-http://127.0.0.1:8090}"
"$PB" superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD" --dir "$DATA" --migrationsDir "$HOME_DIR/core/pb_migrations"
"$PB" serve --http="${PB_HTTP:-127.0.0.1:8090}" --dir "$DATA" --migrationsDir "$HOME_DIR/core/pb_migrations" &
PB_PID=$!
node "$HOME_DIR/core/server.ts" &
NODE_PID=$!

forward() {
  kill -TERM "$NODE_PID" 2>/dev/null || true
  kill -TERM "$PB_PID" 2>/dev/null || true
}
trap forward TERM INT

CODE=0
while :; do
  if wait "$NODE_PID"; then CODE=0; else CODE=$?; fi
  kill -0 "$NODE_PID" 2>/dev/null || break
done

kill -TERM "$PB_PID" 2>/dev/null || true
wait "$PB_PID" 2>/dev/null || true
exit "$CODE"
