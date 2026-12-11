#!/usr/bin/env bash
# Offer a built desktop version via the ready-update folder (README desktop steps 5-6). Never installs.
# Usage: offer.sh <build stage dir> <version, e.g. 0.1.14-nightly.20261207.50> <fork checkout with deps> [previous NN to drop]
# Env: READY_DIR (default $USERPROFILE/.t3/ready-update). NN = the last dot part of the version.
set -euo pipefail
S="$1"; VERSION="$2"; CHECKOUT="$3"; PREV="${4:-}"
NN="${VERSION##*.}"
R="${READY_DIR:-$USERPROFILE/.t3/ready-update}"
EXE="$S/windows-release/T3-Code-$VERSION-x64.exe"
cd "$CHECKOUT"
node scripts/write-ready-update-manifest.ts --installer "$EXE" --dir "$R"
rm -rf "$R/win-unpacked"
cp -r "$S/win-unpacked" "$R/win-unpacked"
cp "$S/artifact-verification.json" "$R/artifact-verification-$NN.json"
[ -n "$PREV" ] && rm -f "$R/artifact-verification-$PREV.json"
for f in "T3 Code (Nightly).exe" "resources/app.asar" "resources/server.asar"; do
  h=$(sha256sum "$R/win-unpacked/$f" | cut -d' ' -f1 | tr a-f A-F)
  if grep -q "\"$f\": \"$h\"" "$R/artifact-verification-$NN.json"; then echo "MATCH $f"; else echo "MISMATCH $f $h"; fi
done
ls "$R"
cat "$R/ready-update.json"
