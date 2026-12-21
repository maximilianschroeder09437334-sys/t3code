"""Run each package's tests, one log per package, plus <label>-results.json for basecmp.py.

No package dirs = every workspace package with a test script. Exit 1 when any package failed."""

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ANSI = re.compile(r"\x1b\[[0-9;]*m")


def fail_lines(text):
    return {line.strip() for line in ANSI.sub("", text).splitlines() if re.match(r"\s*FAIL\s", line)}


def packages(root, script):
    found = []
    for manifest in glob.glob(f"{root}/*/*/package.json") + glob.glob(f"{root}/*/package.json"):
        path = Path(manifest)
        if {"node_modules", ".repos"} & set(path.parts):
            continue
        if script in json.loads(path.read_text(encoding="utf-8")).get("scripts", {}) or (
            script == "typecheck" and path.with_name("tsconfig.json").is_file()
        ):
            found.append(path.parent.relative_to(root).as_posix())
    return sorted(set(found))


def vitest(root, package, args, log):
    with open(log, "w", encoding="utf-8") as out:
        return subprocess.run(
            ["node", f"{root}/node_modules/vite-plus/bin/vp", "test", "run", *args],
            cwd=f"{root}/{package}",
            stdout=out,
            stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            env={**os.environ, "CI": "1", "NO_COLOR": "1"},
        ).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".")
    parser.add_argument("--out", required=True, help="log folder outside the checkout")
    parser.add_argument("--label", default="merged")
    parser.add_argument("packages", nargs="*")
    args = parser.parse_args()
    root = Path(args.root).resolve().as_posix()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    results_file = out / f"{args.label}-results.json"
    results = json.loads(results_file.read_text(encoding="utf-8")) if results_file.is_file() else {}
    failed = False
    for package in args.packages or packages(root, "test"):
        log = out / f"test-{args.label}-{package.replace('/', '_')}.log"
        started = time.time()
        code = vitest(root, package, [], log)
        results[package] = code
        results_file.write_text(json.dumps(results, indent=2), encoding="utf-8")
        failed = failed or code != 0
        text = ANSI.sub("", log.read_text(encoding="utf-8", errors="replace"))
        totals = [s.strip() for s in text.splitlines() if re.match(r"\s*(Test Files|Tests)\s+\d", s)]
        print(f"{package}: exit {code} {int(time.time() - started)}s | " + " | ".join(totals), flush=True)
        fails = sorted(fail_lines(text))
        for line in fails[:30]:
            print("   ", line[:230])
        if len(fails) > 30:
            print(f"    ... {len(fails) - 30} more in {log}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
