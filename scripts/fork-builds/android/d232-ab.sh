#!/usr/bin/env bash
# D232 A/B: blocks baseline x3, candidate x3, baseline x3, candidate x3 reopens (3 min background each),
# install over with -r -d (keeps data). Summarise with: python d232-ab-table.py <out-dir> <base-label> <cand-label>
# Usage: d232-ab.sh <out-dir> <base-label> <base.apk> <base-versionCode> <cand-label> <cand.apk> <cand-versionCode>
#   e.g. d232-ab.sh ab i50 i50.apk 27 i51 i51.apk 28
# Env: AGENT_DEVICE (required, see d232-timing.sh), ADB, ADB_SERIAL, T3_APK_PACKAGE, COMPUTE_CLAIM,
#   BLOCKS (optional, resumes a stopped run, e.g. BLOCKS="b4:<cand-label>").
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ADB="${ADB:-$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe}"
SERIAL="${ADB_SERIAL:-emulator-5554}"
CLAIM_TOOL="${COMPUTE_CLAIM:-$USERPROFILE/.codex/guidance/global/tools/compute_claim.py}"
PKG="${T3_APK_PACKAGE:-com.maximilian.t3code.mobile}"
OUT="$1"; LA="$2"; APK_A="$3"; VC_A="$4"; LB="$5"; APK_B="$6"; VC_B="$7"
mkdir -p "$OUT"
LOG="$OUT/blocks.txt"
bash "$HERE/d232-overhead.sh" > "$OUT/overhead.txt" 2>&1
n=0
for spec in ${BLOCKS:-b1:$LA b2:$LB b3:$LA b4:$LB}; do
  spec=${spec/:/ }
  blk=${spec% *}; build=${spec#* }
  if [ "$build" = "$LA" ]; then apk="$APK_A"; want=versionCode=$VC_A; else apk="$APK_B"; want=versionCode=$VC_B; fi
  "$ADB" -s "$SERIAL" install -r -d "$apk" > "$OUT/$blk-install.txt" 2>&1 || { echo "$blk install FAILED" >> "$LOG"; exit 1; }
  vc=$("$ADB" -s "$SERIAL" shell dumpsys package "$PKG" | grep -m1 -o 'versionCode=[0-9]*')
  [ "$vc" = "$want" ] || { echo "$blk wrong build installed: $vc, want $want" >> "$LOG"; exit 1; }
  res=no; tasklist //FI "IMAGENAME eq Resolve.exe" | grep -qi resolve.exe && res=yes
  cpu=$(wmic cpu get loadpercentage 2>/dev/null | grep -o '[0-9]\+' | head -1)
  claim=$(python "$CLAIM_TOOL" status 2>&1 | head -3 | tr '\n' ' ')
  echo "$blk $build $vc resolve=$res cpu=${cpu:-?}% claim: $claim" >> "$LOG"
  # warm-up cold open so the reinstalled app is running and paired before the timed reopens
  bash "$HERE/d232-timing.sh" "$OUT" cold "$blk-warm" > /dev/null 2>&1
  for r in 1 2 3; do
    n=$((n + 1))
    bash "$HERE/d232-timing.sh" "$OUT" reopen "$blk-$build-r$r" 180
  done
done
echo "AB done" >> "$LOG"
