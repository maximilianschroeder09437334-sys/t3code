#!/usr/bin/env bash
# Usage proof: press a Usage segment by its label, then screenshot + snapshot top and N scrolls.
# Usage: usage-walk.sh <out-dir> <prefix> <segment label> <scrolls>
# Env: AGENT_DEVICE = the agent-device command device_open returned for the emulator (required).
set -u
AD="${AGENT_DEVICE:?set AGENT_DEVICE to the agent-device command from device_open}"
OUT="$1"; PRE="$2"; SEG="$3"; N="$4"
ref=$("$AD" snapshot -i 2>&1 | grep -m1 -E "\[(button|tab|group|radio)[^]]*\] \"$SEG\"" | grep -o '@e[0-9]*')
[ -n "$ref" ] && "$AD" press "$ref" --settle > /dev/null 2>&1
for i in $(seq 0 "$N"); do
  [ "$i" -gt 0 ] && "$AD" scroll down > /dev/null 2>&1
  sleep 1
  "$AD" snapshot > "$OUT/$PRE-$i.txt" 2>&1
  "$AD" screenshot "$OUT/$PRE-$i.png" > /dev/null 2>&1
done
echo "segment '$SEG' ref=${ref:-none}"
grep -l -i -E "5.hour|5h |five.hour" "$OUT/$PRE"-*.txt || echo "no 5-hour text in $PRE"
