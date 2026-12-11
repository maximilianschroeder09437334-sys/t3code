#!/usr/bin/env bash
# fetch -> deps -> prebuild -> gradle -> verify under one compute claim, released on every exit (run from Git Bash).
# Usage: all.sh <40-char sha> [existing work folder]
# Env: build.sh settings (T3_APK_VERSION_CODE, T3_APK_LABEL, ...); COMPUTE_CLAIM (compute_claim.py path,
#   default under $USERPROFILE/.codex), CLAIM_OWNER (default "T3 next features apk"), CLAIM_ETA_MIN (default 35).
HERE="$(cd "$(dirname "$0")" && pwd -W)"
WSL_HERE="/mnt/c${HERE#C:}"
export MSYS2_ARG_CONV_EXCL='*'
source "$(dirname "$0")/wslenv.sh"
tool="${COMPUTE_CLAIM:-$USERPROFILE/.codex/guidance/global/tools/compute_claim.py}"
owner="${CLAIM_OWNER:-T3 next features apk}"
# A free claim does not prove a free machine (11 Dec q23 crash): measure commit memory before and after claiming.
guard="$HERE/machine-guard.py"
python "$guard" || { echo "GUARD REFUSED"; exit 2; }
python "$tool" try --owner "$owner" --what "${T3_APK_LABEL:-} APK build" --eta-min "${CLAIM_ETA_MIN:-35}" --heavy || { echo "CLAIM REFUSED"; exit 2; }
trap 'kill "${dropper:-}" 2> /dev/null; wsl.exe -u root -e sh "$WSL_HERE/wsl-drop-cache.sh"; python "$tool" release --owner "$owner"' EXIT
python "$guard" || { echo "GUARD REFUSED"; exit 2; }
# Keep vmmemWSL small during the build: drop the WSL page cache every 2 min (it grew to 31 GB on 11 Dec).
(while :; do sleep 120; wsl.exe -u root -e sh "$WSL_HERE/wsl-drop-cache.sh" > /dev/null 2>&1; done) &
dropper=$!
out="$(wsl.exe -e bash -l "$WSL_HERE/build.sh" fetch "$1" $2)"
echo "$out"
echo "$out" | grep -q "^step=fetch exit=0 " || { echo "FAILED at fetch"; exit 1; }
bash "$(dirname "$0")/run-apk.sh" "$1" $2
