#!/usr/bin/env bash
# D232 timing on the emulator: t0 right before `open`, then a snapshot series named <run>-<n>-<elapsed ms>.txt.
# Usage: d232-timing.sh <out-dir> cold|reopen <run-name> [background-seconds]
# Env: AGENT_DEVICE (required, from device_open), ADB (default Android SDK adb.exe), ADB_SERIAL (default emulator-5554),
#   T3_APK_PACKAGE (default com.maximilian.t3code.mobile).
set -u
AD="${AGENT_DEVICE:?set AGENT_DEVICE to the agent-device command from device_open}"
ADB="${ADB:-$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe}"
SERIAL="${ADB_SERIAL:-emulator-5554}"
PKG="${T3_APK_PACKAGE:-com.maximilian.t3code.mobile}"
OUT="$1"; MODE="$2"; RUN="$3"; BG="${4:-180}"
mkdir -p "$OUT"
ms() { echo $(( $(date +%s%N) / 1000000 )); }
if [ "$MODE" = cold ]; then
  "$ADB" -s "$SERIAL" shell am force-stop "$PKG"
  sleep 2
else
  "$AD" home > /dev/null
  sleep "$BG"
fi
t0=$(ms)
"$AD" open "$PKG" > "$OUT/$RUN-open.txt" 2>&1
echo "open returned $(( $(ms) - t0 )) ms" >> "$OUT/$RUN-open.txt"
for i in 0 1 2 3 4 5 6 7; do
  "$AD" snapshot > "$OUT/$RUN-tmp.txt" 2>&1
  e=$(( $(ms) - t0 ))
  mv "$OUT/$RUN-tmp.txt" "$OUT/$RUN-0$i-${e}ms.txt"
  "$AD" screenshot "$OUT/$RUN-0$i-${e}ms.png" > /dev/null 2>&1
done
echo "$RUN done"
