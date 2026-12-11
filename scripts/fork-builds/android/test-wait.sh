#!/usr/bin/env bash
# Take the compute claim (retry every 3 min, Pipeline first), run test.sh in WSL, release (run from Git Bash).
# Usage: test-wait.sh <40-char sha> [work folder] [vp test paths...]
# Env: GIVEUP_EPOCH (optional unix time to give up, exit 3), COMPUTE_CLAIM, CLAIM_OWNER (as in all.sh).
set -u
HERE="$(cd "$(dirname "$0")" && pwd -W)"
export MSYS2_ARG_CONV_EXCL='*'
source "$(dirname "$0")/wslenv.sh"
tool="${COMPUTE_CLAIM:-$USERPROFILE/.codex/guidance/global/tools/compute_claim.py}"
owner="${CLAIM_OWNER:-T3 next features apk}"
while :; do
  if [ -n "${GIVEUP_EPOCH:-}" ] && [ "$(date +%s)" -ge "$GIVEUP_EPOCH" ]; then echo GIVEUP; exit 3; fi
  if ! MSYS2_ARG_CONV_EXCL= tasklist //FI "IMAGENAME eq Resolve.exe" | grep -qi resolve.exe \
    && T3_GUARD_COMMIT_MIN_GB="${T3_GUARD_COMMIT_MIN_GB:-16}" python "$HERE/machine-guard.py"; then
    python "$tool" try --owner "$owner" --what "APK unit tests" --eta-min 10 --heavy > /dev/null && break
  fi
  echo "waiting $(date +%H:%M)"
  sleep 180
done
trap 'wsl.exe -u root -e sh "/mnt/c${HERE#C:}/wsl-drop-cache.sh"; python "$tool" release --owner "$owner"' EXIT
wsl.exe -e bash -l "/mnt/c${HERE#C:}/test.sh" "$@"
