#!/usr/bin/env bash
# End of any emulator work under a compute claim: shut the emulator, wait until qemu is gone, then release.
# 11 Dec 2026: an emulator (6.5 GB) kept running after its claim was released; with other leftovers it pushed
# Windows out of commit memory and a Pipeline leg died (WinError 1455). Never release with the emulator up.
# Usage: emulator-release.sh   Env: ADB, ADB_SERIAL (default emulator-5554), COMPUTE_CLAIM, CLAIM_OWNER.
# Exit 0 = emulator gone + claim released; 1 = qemu still running after 60 s (claim kept, close it first).
set -u
ADB="${ADB:-$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe}"
SERIAL="${ADB_SERIAL:-emulator-5554}"
tool="${COMPUTE_CLAIM:-$USERPROFILE/.codex/guidance/global/tools/compute_claim.py}"
owner="${CLAIM_OWNER:-T3 next features apk}"
qemu_up() { MSYS2_ARG_CONV_EXCL= tasklist //FO CSV //NH | grep -qi '"qemu-system'; }
if qemu_up; then
  "$ADB" -s "$SERIAL" emu kill > /dev/null 2>&1
  for _ in $(seq 1 30); do qemu_up || break; sleep 2; done
fi
if qemu_up; then
  echo "EMULATOR STILL RUNNING: claim kept; close it (device_close, then adb emu kill) and run this again"
  exit 1
fi
echo "emulator gone"
python "$tool" release --owner "$owner"
