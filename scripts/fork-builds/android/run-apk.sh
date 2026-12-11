#!/usr/bin/env bash
# deps -> prebuild -> gradle -> verify in WSL; stops at the first failed step line (run from Git Bash).
# Usage: run-apk.sh <sha> [existing work folder]   (env: see build.sh; T3_APK_* are forwarded into WSL)
HERE="$(cd "$(dirname "$0")" && pwd -W)"
WSL_HERE="/mnt/c${HERE#C:}"
export MSYS2_ARG_CONV_EXCL='*'
source "$(dirname "$0")/wslenv.sh"
for step in deps prebuild gradle verify; do
  out="$(wsl.exe -e bash -l "$WSL_HERE/build.sh" "$step" "$1" $2)"
  echo "$out"
  # bash -l can return 1 on success; the step= line is authoritative.
  echo "$out" | grep -q "^step=$step exit=0 " || { echo "FAILED at $step"; exit 1; }
done
echo "APK DONE $(date +%H:%M)"
