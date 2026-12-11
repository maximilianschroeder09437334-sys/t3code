#!/usr/bin/env bash
# Unit tests at the build SHA, in the WSL build folder (runs under WSL). Logs to <work root>/logs/test.log.
# Usage: test.sh <40-char sha> [work folder (default: first 10 chars of the sha)] [vp test paths...]
# Default test paths: the mobile update label + ready-APK manifest tests.
set -Eeuo pipefail
COMMIT="$1"; WORK="${2:-${COMMIT:0:10}}"; shift; [ $# -gt 0 ] && shift
BASE="${T3_APK_TOOLCHAIN:-$HOME/.local/share/t3code-maxi-build-20261101}"
ROOT="$HOME/.local/share/t3code-mobile-$WORK"
SRC="$ROOT/source"
LOG="$ROOT/logs/test.log"
if [ $# -eq 0 ]; then
  set -- apps/mobile/src/features/updates scripts/write-ready-apk-manifest.test.ts apps/server/src/safeUpdate/SafeUpdateReadyApk.test.ts
fi
export PATH="$BASE/node/bin:$PATH" CI=1
cd "$SRC"
test "$(git rev-parse HEAD)" = "$COMMIT"
mkdir -p "$ROOT/logs"
{
  pnpm install --frozen-lockfile --child-concurrency=8 --filter '@t3tools/mobile...' --filter '@t3tools/scripts...' --filter 't3...' 2>&1 | tail -3
  set +e
  node node_modules/vite-plus/bin/vp test run "$@"
  echo "tests exit=$?"
} > "$LOG" 2>&1
tail -25 "$LOG"
