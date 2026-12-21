"""Which test failures from tests.py are new, i.e. absent from both baseline checkouts?

Runs the failing files in each baseline (installed build and upstream nightly, both installed with
pnpm). A package that failed without any FAIL line (crash, unhandled error) counts as new.
Exit 1 when anything is new."""

import argparse
import json
import re
import sys
from pathlib import Path

from tests import fail_lines, vitest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, help="the log folder tests.py used")
    parser.add_argument("--label", default="merged")
    parser.add_argument("--ours", required=True, help="checkout of the installed build")
    parser.add_argument("--theirs", required=True, help="checkout of the upstream nightly")
    args = parser.parse_args()
    out = Path(args.out).resolve()
    results = json.loads((out / f"{args.label}-results.json").read_text(encoding="utf-8"))
    any_new = False
    for package, code in results.items():
        if code == 0:
            continue
        name = package.replace("/", "_")
        merged = fail_lines((out / f"test-{args.label}-{name}.log").read_text(encoding="utf-8", errors="replace"))
        if not merged:
            print(f"{package}: exit {code} without FAIL lines, read the log")
            any_new = True
            continue
        pattern = re.compile(r"FAIL\s+(?:\|[^|]+\|\s+)?(\S+\.(?:test|story)\.\w+)")
        files = sorted({m.group(1) for line in merged for m in [pattern.search(line)] if m})
        base = set()
        for side, root in (("ours", args.ours), ("theirs", args.theirs)):
            root = Path(root).resolve().as_posix()
            present = [f for f in files if Path(root, package, f).is_file()]
            if present:
                log = out / f"base-{side}-{name}.log"
                vitest(root, package, present, log)
                base |= fail_lines(log.read_text(encoding="utf-8", errors="replace"))
        new = sorted(merged - base)
        any_new = any_new or bool(new)
        print(f"{package}: merged {len(merged)} | baselines {len(base)} | NEW {len(new)}", flush=True)
        for line in new:
            print("   ", line[:260])
    sys.exit(1 if any_new else 0)


if __name__ == "__main__":
    main()
