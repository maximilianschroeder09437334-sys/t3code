"""Block until compute_claim.py status stops reporting BUSY (checks every 60 s). Exit 1 on timeout."""

import argparse
import subprocess
import sys
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tool", default=str(Path.home() / ".codex/guidance/global/tools/compute_claim.py"))
    parser.add_argument("--max-min", type=int, default=90)
    args = parser.parse_args()
    deadline = time.time() + args.max_min * 60
    while True:
        status = subprocess.run(
            [sys.executable, args.tool, "status"],
            capture_output=True,
            text=True,
            check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout.strip()
        if not status.startswith("BUSY"):
            print(status)
            return
        if time.time() > deadline:
            sys.exit(f"gave up after {args.max_min} min: {status}")
        time.sleep(60)


if __name__ == "__main__":
    main()
