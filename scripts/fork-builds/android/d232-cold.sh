#!/usr/bin/env bash
# Cold open timing: force-stop, open, then time until "Home" (interface) and the synced header marker
# (default "NIGHTLY"; "Syncing threads..." replaces it while syncing).
# Usage: d232-cold.sh <out-dir> <run-name>
# Env: AGENT_DEVICE (required), ADB, ADB_SERIAL, T3_APK_PACKAGE (as in d232-timing.sh), SYNC_MARKER (default NIGHTLY).
set -u
AD="${AGENT_DEVICE:?set AGENT_DEVICE to the agent-device command from device_open}"
ADB="${ADB:-$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe}"
SERIAL="${ADB_SERIAL:-emulator-5554}"
PKG="${T3_APK_PACKAGE:-com.maximilian.t3code.mobile}"
MARK="${SYNC_MARKER:-NIGHTLY}"
OUT="$1"; RUN="$2"
mkdir -p "$OUT"
ms() { echo $(( $(date +%s%N) / 1000000 )); }
"$ADB" -s "$SERIAL" shell am force-stop "$PKG"
"$ADB" -s "$SERIAL" logcat -c
sleep 2
t0=$(ms)
"$AD" open "$PKG" > "$OUT/$RUN-open.txt" 2>&1
echo "open returned $(( $(ms) - t0 )) ms" | tee -a "$OUT/$RUN-times.txt"
"$AD" wait text "Home" 60000 > /dev/null 2>&1
echo "Home visible $(( $(ms) - t0 )) ms" | tee -a "$OUT/$RUN-times.txt"
"$AD" wait text "$MARK" 180000 > "$OUT/$RUN-wait-nightly.txt" 2>&1
echo "$MARK (synced) exit $? at $(( $(ms) - t0 )) ms" | tee -a "$OUT/$RUN-times.txt"
"$AD" screenshot "$OUT/$RUN-synced.png" > /dev/null 2>&1
"$ADB" -s "$SERIAL" logcat -d -s ActivityTaskManager:I | grep -i "Displayed.*$PKG" | tee -a "$OUT/$RUN-times.txt"
