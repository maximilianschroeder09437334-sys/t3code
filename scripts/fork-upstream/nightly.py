"""Find the newest official nightly and dry-merge it into the installed branch. Touches no files.

Exit 0 = there is something to merge, 3 = nothing new. Prints a JSON summary (also --out)."""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

UPSTREAM_URL = "https://github.com/pingdotgg/t3code"
TAG = re.compile(r"^refs/tags/(v(\d+\.\d+\.\d+)-nightly\.(\d{8})\.(\d+))(\^\{\})?$")
MIGRATIONS = "apps/server/src/persistence/Migrations"
AREAS = ("apps/server", "apps/web", "apps/mobile")


def git(repo, *args, ok=(0,)):
    result = subprocess.run(
        ["git", "-C", repo, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode not in ok:
        sys.exit(f"git {' '.join(args)} failed ({result.returncode}): {result.stderr.strip()}")
    return result.returncode, result.stdout.strip()


def newest_nightly(repo, remote):
    _, refs = git(repo, "ls-remote", "--tags", remote, "refs/tags/v*-nightly.*")
    found = {}
    for line in refs.splitlines():
        match = TAG.match(line.split("\t")[1])
        if match:
            tag, base_version, date, run, _ = match.groups()
            found[(date, int(run))] = (tag, base_version, date)
    if not found:
        sys.exit(f"no nightly tag on {remote}")
    return found[max(found)]


def next_counter(ready_dir):
    manifest = Path(ready_dir) / "ready-update.json"
    if not manifest.is_file():
        return None
    version = json.loads(manifest.read_text(encoding="utf-8-sig"))["version"]
    return int(version.rsplit(".", 1)[1]) + 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=".")
    parser.add_argument("--remote", default="upstream")
    parser.add_argument("--base-ref", default="origin/main", help="what is installed")
    parser.add_argument("--ready-dir", default=str(Path.home() / ".t3" / "ready-update"))
    parser.add_argument("--out")
    args = parser.parse_args()

    if git(args.repo, "remote", "get-url", args.remote, ok=(0, 2, 128))[0]:
        git(args.repo, "remote", "add", args.remote, UPSTREAM_URL)
    git(args.repo, "fetch", "--no-tags", "origin")
    tag, base_version, date = newest_nightly(args.repo, args.remote)
    git(args.repo, "fetch", "--no-tags", args.remote, f"refs/tags/{tag}")
    _, sha = git(args.repo, "rev-parse", "FETCH_HEAD^{commit}")
    _, ours = git(args.repo, "rev-parse", args.base_ref)
    summary = {"tag": tag, "sha": sha, "ours": ours}
    nothing = git(args.repo, "merge-base", "--is-ancestor", sha, ours, ok=(0, 1))[0] == 0
    if nothing:
        summary["nothingToDo"] = True
    else:
        _, base = git(args.repo, "merge-base", ours, sha)
        _, commits = git(args.repo, "rev-list", "--count", f"{base}..{sha}")
        code, tree = git(
            args.repo, "merge-tree", "--write-tree", "--name-only", "--no-messages", ours, sha, ok=(0, 1)
        )
        conflicts = tree.splitlines()[1:] if code else []
        areas = {}
        for file in conflicts:
            area = next((a for a in AREAS if file.startswith(a + "/")), "other")
            areas.setdefault(area, []).append(file)
        _, added = git(args.repo, "diff", "--name-only", "--diff-filter=A", base, sha, "--", MIGRATIONS)
        counter = next_counter(args.ready_dir)
        summary.update(
            base=base,
            upstreamCommits=int(commits),
            conflictFiles=len(conflicts),
            conflicts=areas,
            newMigrations=[Path(f).name for f in added.splitlines() if ".test." not in f],
            counter=counter,
            desktopVersion=f"{base_version}-nightly.{date}.{counter}" if counter else None,
        )
    text = json.dumps(summary, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(text)
    sys.exit(3 if nothing else 0)


if __name__ == "__main__":
    main()
