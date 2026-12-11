#!/usr/bin/env bash
# Wait until Resolve.exe is gone or the presence gate prints GO, then take the compute claim.
# Prints CLAIMED, or GIVEUP once GIVEUP_EPOCH (optional unix time) has passed.
# Env: GUIDANCE_TOOLS (folder with compute_claim.py and maxi_home.py, default under $USERPROFILE/.codex),
#   CLAIM_OWNER (default "T3 next features apk"), CLAIM_ETA_MIN (default 75).
set -u
G="${GUIDANCE_TOOLS:-$USERPROFILE/.codex/guidance/global/tools}"
owner="${CLAIM_OWNER:-T3 next features apk}"
while :; do
  if [ -n "${GIVEUP_EPOCH:-}" ] && [ "$(date +%s)" -ge "$GIVEUP_EPOCH" ]; then echo GIVEUP; exit 0; fi
  ok=0
  tasklist //FI "IMAGENAME eq Resolve.exe" | grep -qi resolve.exe || ok=1
  if [ $ok = 0 ]; then
    py -3.11 -B "$G/maxi_home.py" gate --away-min 20 > /dev/null 2>&1 && ok=1
  fi
  # Emulator needs ~6.5 GB commit; a free claim does not prove a free machine (11 Dec q23 crash).
  [ $ok = 1 ] && ! T3_GUARD_COMMIT_MIN_GB="${T3_GUARD_COMMIT_MIN_GB:-12}" python "$(dirname "$0")/machine-guard.py" && ok=0
  if [ $ok = 1 ]; then
    python "$G/compute_claim.py" try --owner "$owner" --what "emulator A/B (D232)" --eta-min "${CLAIM_ETA_MIN:-75}" --heavy
    if [ $? = 0 ]; then echo CLAIMED; exit 0; fi
  fi
  echo "waiting $(date +%H:%M)"
  sleep 180
done
