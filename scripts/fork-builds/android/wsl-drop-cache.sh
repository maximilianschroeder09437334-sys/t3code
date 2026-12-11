#!/bin/sh
# Run as root in WSL after a build: drop the page cache so vmmemWSL gives its memory back to Windows
# (11 Dec 2026: WSL kept 16 GB after an APK build while a Pipeline leg needed it).
sync
echo 3 > /proc/sys/vm/drop_caches
echo 1 > /proc/sys/vm/compact_memory 2>/dev/null
echo "wsl page cache dropped"
