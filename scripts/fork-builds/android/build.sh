#!/usr/bin/env bash
# Signed release APK at a pinned SHA, one step per call (runs under WSL). Builds only; ships nothing.
# Usage: build.sh <fetch|deps|prebuild|gradle|verify|clean> <40-char sha> [existing work folder]
# Required env (not for clean): T3_APK_VERSION_CODE (Android versionCode), T3_APK_LABEL (e.g. i51, names the APK).
# Optional env: T3_APK_OUT (APK output dir, default $T3_APK_TOOLCHAIN/apk-out), T3_APK_TOOLCHAIN (java/, sdk/, gradle/,
#   node/, signing/release.jks, signing/password.txt), T3_APK_GOOGLE_SERVICES + T3_APK_GOOGLE_SERVICES_SHA256,
#   T3_APK_REPO, T3_APK_CERT_PREFIX, T3_APK_MARKERS_PRESENT / T3_APK_MARKERS_ABSENT (see check-apk.py).
# Each step logs to <work root>/logs/<step>.log; the last stdout line is `step=<step> exit=<code> seconds=<n>`.
set -Eeuo pipefail
STEP="$1"
COMMIT="$2"
SHORT="${COMMIT:0:10}"
BASE="${T3_APK_TOOLCHAIN:-$HOME/.local/share/t3code-maxi-build-20261101}"
FIREBASE="${T3_APK_GOOGLE_SERVICES:-$HOME/.local/share/t3code-maxi-build-20261109/google-services.json}"
FIREBASE_SHA="${T3_APK_GOOGLE_SERVICES_SHA256:-594b8713393fe23a3171da77862aeecddd4987d35c2c5af756a3b604767ea435}"
REPO="${T3_APK_REPO:-https://github.com/maximilianschroeder09437334-sys/t3code.git}"
# The installed app only accepts updates signed with this certificate.
CERT_PREFIX="${T3_APK_CERT_PREFIX:-47571e61}"
# Optional 3rd argument: an existing work folder to rebuild in (keeps native intermediates).
WORK="${3:-$SHORT}"
ROOT="$HOME/.local/share/t3code-mobile-$WORK"
SRC="$ROOT/source"
MOBILE="$SRC/apps/mobile"
ANDROID="$MOBILE/android"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${T3_APK_OUT:-$BASE/apk-out}"
LOG="$ROOT/logs/$STEP.log"
if [ "$STEP" != clean ]; then
  VERSION_CODE="${T3_APK_VERSION_CODE:?set T3_APK_VERSION_CODE (Android versionCode)}"
  LABEL="${T3_APK_LABEL:?set T3_APK_LABEL (e.g. i51)}"
fi

export JAVA_HOME="$BASE/java" ANDROID_HOME="$BASE/sdk" GRADLE_USER_HOME="$BASE/gradle"
export PATH="$BASE/node/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
export APP_VARIANT=preview T3CODE_MAXI_ANDROID=1 T3CODE_IOS_PERSONAL_TEAM=0 T3CODE_MOBILE_UPDATES_ENABLED=0
export T3CODE_ANDROID_GOOGLE_SERVICES_FILE="$ROOT/google-services.json" EXPO_NO_GIT_STATUS=1 CI=1 MOBILE_VERSION_POLICY=appVersion
export NODE_OPTIONS=--max-old-space-size=6144
export T3_MAXI_KEYSTORE="$BASE/signing/release.jks"

load_public_config() {
  # load-public-config.sh reads $build_root/source/.env.example
  build_root="$ROOT"
  source "$HERE/load-public-config.sh"
}
step_fetch() {
  if [ ! -d "$SRC/.git" ]; then
    mkdir -p "$SRC"; cd "$SRC"; git init -q
    git remote add origin "$REPO"
  fi
  cd "$SRC"
  git fetch --depth 1 origin "$COMMIT"
  git checkout -q -f --detach FETCH_HEAD
  test "$(git rev-parse HEAD)" = "$COMMIT"
  echo "fetched $COMMIT"
}
step_deps() {
  cd "$SRC"
  node --version
  pnpm --version
  pnpm install --frozen-lockfile --child-concurrency=8 --filter '@t3tools/mobile...' --filter '@t3tools/scripts...'
}
step_prebuild() {
  echo "$FIREBASE_SHA  $FIREBASE" | sha256sum -c -
  install -m 600 "$FIREBASE" "$ROOT/google-services.json"
  load_public_config
  cd "$MOBILE"
  node node_modules/expo/bin/cli config --type public --json > "$ROOT/expo-config.json"
  python3 "$HERE/check-config.py" "$ROOT/expo-config.json" "$VERSION_CODE"
  rm -rf "$ANDROID"
  node node_modules/expo/bin/cli prebuild --platform android --no-install
  python3 "$HERE/patch-signing.py" "$ANDROID/app/build.gradle"
  grep -q 'com.google.gms.google-services' "$ANDROID/app/build.gradle"
  cmp "$ANDROID/app/google-services.json" "$ROOT/google-services.json"
}
step_gradle() {
  load_public_config
  # Read from the toolchain folder outside the repo; never printed.
  export T3_MAXI_KEY_PASSWORD="$(cat "$BASE/signing/password.txt")"
  cd "$ANDROID"
  ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64 --no-daemon --parallel --max-workers=4 --console=plain
}
step_verify() {
  local apk="$ANDROID/app/build/outputs/apk/release/app-release.apk"
  local tools
  tools="$(ls -d "$BASE"/sdk/build-tools/* | sort -V | tail -1)"
  test -s "$apk"
  "$tools/apksigner" verify --print-certs "$apk" > "$ROOT/certs.txt"
  grep 'certificate SHA-256 digest' "$ROOT/certs.txt"
  grep -q "certificate SHA-256 digest: $CERT_PREFIX" "$ROOT/certs.txt"
  "$tools/aapt2" dump badging "$apk" | grep "^package: name='com.maximilian.t3code.mobile' versionCode='$VERSION_CODE'"
  python3 "$HERE/check-apk.py" "$apk" "$COMMIT"
  mkdir -p "$OUT"; local dest="$OUT/T3-Code-Maxi-mobile-$LABEL-$SHORT.apk"
  cp "$apk" "$dest"
  test "$(sha256sum "$apk" | cut -d' ' -f1)" = "$(sha256sum "$dest" | cut -d' ' -f1)"
  sha256sum "$dest" | cut -d' ' -f1 > "$dest.sha256"
  echo "apk $dest"
  echo "sha256 $(cat "$dest.sha256")"
}
step_clean() {
  case "$ROOT" in
    "$HOME/.local/share/t3code-mobile-$WORK") rm -rf "$ROOT" ;;
    *) echo "refusing $ROOT"; exit 1 ;;
  esac
  test ! -e "$ROOT"
  echo "removed $ROOT"
}

if [ "$STEP" = clean ]; then step_clean; exit 0; fi
mkdir -p "$ROOT/logs"
started=$(date +%s)
# A subshell with its own set -e, so a failing command inside a step still stops it.
set +e
( set -Eeuo pipefail; "step_$STEP" ) > "$LOG" 2>&1
code=$?
set -e
echo "step=$STEP exit=$code seconds=$(( $(date +%s) - started ))"
if [ "$code" -ne 0 ]; then tail -n 30 "$LOG"; else tail -n 6 "$LOG"; fi
exit "$code"
