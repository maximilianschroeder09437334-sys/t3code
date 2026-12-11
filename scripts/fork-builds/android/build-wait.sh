#!/usr/bin/env bash
# Retry all.sh every 3 min while the compute claim is refused (exit 2) or DaVinci Resolve runs; Pipeline goes first (D28).
# Usage: build-wait.sh <sha> [work folder]   Env: GIVEUP_EPOCH (optional unix time to give up, exit 3), plus all.sh env.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
while :; do
  if [ -n "${GIVEUP_EPOCH:-}" ] && [ "$(date +%s)" -ge "$GIVEUP_EPOCH" ]; then echo GIVEUP; exit 3; fi
  if ! tasklist //FI "IMAGENAME eq Resolve.exe" | grep -qi resolve.exe; then
    bash "$HERE/all.sh" "$@"
    code=$?
    [ "$code" != 2 ] && exit "$code"
  fi
  echo "waiting $(date +%H:%M)"
  sleep 180
done
