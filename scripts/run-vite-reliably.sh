#!/usr/bin/env bash
set -u

PORT=3000
MAX_RESTARTS=10
RESTART_DELAY=2
restart_count=0
VITE_PID=""

cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    echo "Stopping Vite process $VITE_PID..."
    kill "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

if ! command -v npx >/dev/null 2>&1; then
  echo "Error: npx is not installed."
  exit 1
fi

if ! command -v lsof >/dev/null 2>&1; then
  echo "Error: lsof is required. Install it before running this script."
  exit 1
fi

while true; do
  existing_pid="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)"

  if [[ -n "$existing_pid" ]]; then
    echo "Port $PORT is already in use by PID(s): $existing_pid"
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN
    exit 1
  fi

  echo "Starting Vite on port $PORT..."

  npx --no-install vite \
    --host 0.0.0.0 \
    --port "$PORT" &
  VITE_PID=$!

  start_time="$(date +%s)"

  wait "$VITE_PID"
  exit_code=$?
  VITE_PID=""

  if [[ "$exit_code" -eq 0 ]]; then
    echo "Vite exited normally."
    exit 0
  fi

  now="$(date +%s)"
  runtime=$((now - start_time))

  # A long successful run means the server was stable;
  # start counting crashes over again.
  if [[ "$runtime" -ge 60 ]]; then
    restart_count=0
  fi

  restart_count=$((restart_count + 1))
  echo "Vite exited with code $exit_code."

  if [[ "$restart_count" -ge "$MAX_RESTARTS" ]]; then
    echo "Maximum restart count reached. Stopping."
    exit "$exit_code"
  fi

  echo "Restarting in ${RESTART_DELAY}s..."
  sleep "$RESTART_DELAY"
done
