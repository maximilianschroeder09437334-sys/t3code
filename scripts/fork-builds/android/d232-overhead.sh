#!/usr/bin/env bash
# Harness overhead: app already in the foreground, time `open` and the first `snapshot` (no app work to wait for).
# Env: AGENT_DEVICE (required, the agent-device command from device_open), T3_APK_PACKAGE (default com.maximilian.t3code.mobile).
set -u
AD="${AGENT_DEVICE:?set AGENT_DEVICE to the agent-device command from device_open}"
PKG="${T3_APK_PACKAGE:-com.maximilian.t3code.mobile}"
ms() { echo $(( $(date +%s%N) / 1000000 )); }
for i in 1 2 3; do
  t0=$(ms); "$AD" open "$PKG" > /dev/null 2>&1; t1=$(ms); "$AD" snapshot --force-full > /dev/null 2>&1; t2=$(ms)
  echo "foreground run $i: open $((t1 - t0)) ms, open+snapshot $((t2 - t0)) ms"
done
