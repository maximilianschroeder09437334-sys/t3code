"""Typecheck packages; with --ours and --theirs only errors that neither baseline has count.

No package dirs = every workspace package with a typecheck script or tsconfig. Exit 1 on (new) errors."""

import argparse
import collections
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tests import packages

ERROR = re.compile(r"^(.+?)\(\d+,\d+\): error (TS\d+)", re.M)


def check(root, package, log):
    manifest = json.loads(Path(root, package, "package.json").read_text(encoding="utf-8"))
    script = manifest.get("scripts", {}).get("typecheck", "")
    projects = re.findall(r"(?:-p|--project)\s+(\S+)", script) or ["."]
    output, code = "", 0
    for project in projects:
        result = subprocess.run(
            ["node", f"{root}/node_modules/@effect/tsgo/dist/effect-tsgo.cjs", "tsrs", "--noEmit", "-p", project],
            cwd=f"{root}/{package}",
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        output += result.stdout + result.stderr
        code = code or result.returncode
    log.write_text(output, encoding="utf-8")
    return code, collections.Counter(ERROR.findall(output))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".")
    parser.add_argument("--out", required=True, help="log folder outside the checkout")
    parser.add_argument("--ours")
    parser.add_argument("--theirs")
    parser.add_argument("packages", nargs="*")
    args = parser.parse_args()
    root = Path(args.root).resolve().as_posix()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    baselines = [(s, Path(d).resolve().as_posix()) for s, d in (("ours", args.ours), ("theirs", args.theirs)) if d]

    def run(package):
        name = package.replace("/", "_")
        code, errors = check(root, package, out / f"tsc-{name}.log")
        known = collections.Counter()
        if code:
            for side, base in baselines:
                if Path(base, package, "package.json").is_file():
                    known |= check(base, package, out / f"tsc-{side}-{name}.log")[1]
        # A failure with no parsable error line is a broken run, never a known error.
        new = errors - known if errors else collections.Counter({("(no error lines)", "exit"): 1} if code else {})
        return package, code, errors, new

    failed = False
    with ThreadPoolExecutor(max_workers=4) as pool:
        for package, code, errors, new in pool.map(run, args.packages or packages(root, "typecheck")):
            print(f"{package}: exit {code} errors {sum(errors.values())} new {sum(new.values())}", flush=True)
            for (file, kind), count in sorted(new.items())[:20]:
                print(f"    {file} {kind} x{count}")
            failed = failed or bool(new)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
