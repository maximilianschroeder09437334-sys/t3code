"""Is Maxi editing right now? Reads the Edit Timer's status file (resolve-tools/edit-timer/editing_status.py).

Prints "EDITING for N min" and exits 1 while an Edit Timer runs; prints "FREE" (exit 0)
otherwise, or "UNKNOWN ..." (exit 0) when the file is missing or older than 5 minutes.
Threads run this before asking Maxi anything (AGENTS.md "Maxi is editing").
"""
import json
import os
import sys
from datetime import datetime, timezone

PATH = os.path.join(os.environ.get("LOCALAPPDATA", ""), "EditTimer", "editing.json")
STALE_SECONDS = 300

try:
    with open(PATH, encoding="utf-8") as f:
        data = json.load(f)
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(data["updated"])).total_seconds()
except (OSError, ValueError, KeyError):
    print("UNKNOWN (no Edit Timer status)")
    sys.exit(0)
if data.get("editing") and age <= STALE_SECONDS:
    minutes = int((datetime.now(timezone.utc) - datetime.fromisoformat(data["since"])).total_seconds() // 60)
    print(f"EDITING for {minutes} min")
    sys.exit(1)
print("FREE" if age <= STALE_SECONDS or not data.get("editing") else "UNKNOWN (status older than 5 min)")
sys.exit(0)
