#!/usr/bin/env bash
# Signed release APK of the fork at a pushed commit, built in WSL. Ships nothing.
# Usage: apk-build.sh <all|fetch|deps|prebuild|gradle|verify|clean> <40-char sha> <label e.g. i41> <out dir under /mnt>
# Toolchain and signing key: T3_APK_TOOLCHAIN (java/, sdk/, gradle/, node/, signing/).
set -Eeuo pipefail
STEP="$1"
COMMIT="$2"
LABEL="$3"
OUT="$4"
BASE="${T3_APK_TOOLCHAIN:-$HOME/.local/share/t3code-maxi-build-20261101}"
FIREBASE="${T3_APK_GOOGLE_SERVICES:-$HOME/.local/share/t3code-maxi-build-20261109/google-services.json}"
REPO="${T3_APK_REPO:-https://github.com/maximilianschroeder09437334-sys/t3code.git}"
# The installed app only accepts updates signed with this certificate.
CERT_PREFIX=47571e61
PACKAGE=com.maximilian.t3code.mobile
ROOT="$HOME/.local/share/t3code-mobile-${COMMIT:0:10}"
SRC="$ROOT/source"
MOBILE="$SRC/apps/mobile"
ANDROID="$MOBILE/android"
HERE="$(cd "$(dirname "$0")" && pwd)"

export JAVA_HOME="$BASE/java" ANDROID_HOME="$BASE/sdk" GRADLE_USER_HOME="$BASE/gradle"
export PATH="$BASE/node/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
export APP_VARIANT=preview T3CODE_MAXI_ANDROID=1 T3CODE_APK_BUILD_LABEL="$LABEL" T3CODE_IOS_PERSONAL_TEAM=0 T3CODE_MOBILE_UPDATES_ENABLED=0
export T3CODE_ANDROID_GOOGLE_SERVICES_FILE="$ROOT/google-services.json" EXPO_NO_GIT_STATUS=1 CI=1 MOBILE_VERSION_POLICY=appVersion
export NODE_OPTIONS=--max-old-space-size=6144
export T3_MAXI_KEYSTORE="$BASE/signing/release.jks"

version_code() { sed -n 's/^const MAXI_ANDROID_VERSION_CODE = \([0-9]*\);.*/\1/p' "$MOBILE/app.config.ts"; }
load_public_config() {
  local name
  for name in T3CODE_CLERK_PUBLISHABLE_KEY T3CODE_CLERK_JWT_TEMPLATE T3CODE_RELAY_URL; do
    export "$name=$(sed -n "s/^$name=//p" "$SRC/.env.example" | head -n 1)"
    test -n "${!name}"
  done
}
step_fetch() {
  if [ ! -d "$SRC/.git" ]; then
    mkdir -p "$SRC"; git -C "$SRC" init -q; git -C "$SRC" remote add origin "$REPO"
  fi
  # Shallow fetch from GitHub; cloning the Windows checkout through /mnt takes over 10 minutes.
  git -C "$SRC" fetch --depth 1 origin "$COMMIT"
  git -C "$SRC" checkout -q --detach FETCH_HEAD
  test "$(git -C "$SRC" rev-parse HEAD)" = "$COMMIT"
}
step_deps() {
  cd "$SRC"
  pnpm install --frozen-lockfile --child-concurrency=8 --filter '@t3tools/mobile...' --filter '@t3tools/scripts...'
}
step_prebuild() {
  install -m 600 "$FIREBASE" "$ROOT/google-services.json"
  load_public_config
  cd "$MOBILE"
  node node_modules/expo/bin/cli config --type public --json > "$ROOT/expo-config.json"
  python3 "$HERE/apk_checks.py" config "$ROOT/expo-config.json" "$PACKAGE" "$(version_code)"
  rm -rf "$ANDROID"
  node node_modules/expo/bin/cli prebuild --platform android --no-install
  python3 "$HERE/apk_checks.py" signing "$ANDROID/app/build.gradle"
  grep -q 'com.google.gms.google-services' "$ANDROID/app/build.gradle"
  cmp "$ANDROID/app/google-services.json" "$ROOT/google-services.json"
}
step_gradle() {
  load_public_config
  T3_MAXI_KEY_PASSWORD="$(cat "$BASE/signing/password.txt")"
  export T3_MAXI_KEY_PASSWORD
  cd "$ANDROID"
  ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64 --no-daemon --parallel --max-workers=4 --console=plain
}
step_verify() {
  local apk="$ANDROID/app/build/outputs/apk/release/app-release.apk" tools dest
  tools="$(ls -d "$BASE"/sdk/build-tools/* | sort -V | tail -1)"
  "$tools/apksigner" verify --print-certs "$apk" > "$ROOT/certs.txt"
  grep -q "certificate SHA-256 digest: $CERT_PREFIX" "$ROOT/certs.txt"
  "$tools/aapt2" dump badging "$apk" | grep "^package: name='$PACKAGE' versionCode='$(version_code)'"
  python3 "$HERE/apk_checks.py" apk "$apk" "$COMMIT" "$LABEL"
  dest="$OUT/T3-Code-Maxi-mobile-$LABEL-${COMMIT:0:10}.apk"
  cp "$apk" "$dest"
  cmp "$apk" "$dest"
  echo "apk $dest"
}

if [ "$STEP" = clean ]; then rm -rf "$ROOT"; echo "removed $ROOT"; exit 0; fi
if [ "$STEP" = all ]; then
  for step in fetch deps prebuild gradle verify; do bash "$0" "$step" "$COMMIT" "$LABEL" "$OUT"; done
  exit 0
fi
mkdir -p "$ROOT" "$OUT"
LOG="$OUT/apk-$STEP.log"
started=$(date +%s)
# A subshell with its own set -e, so a failing command inside a step still stops it.
set +e
( set -Eeuo pipefail; "step_$STEP" ) > "$LOG" 2>&1
code=$?
set -e
echo "step=$STEP exit=$code seconds=$(( $(date +%s) - started ))"
if [ "$code" -ne 0 ]; then tail -n 30 "$LOG"; else tail -n 3 "$LOG"; fi
exit "$code"
