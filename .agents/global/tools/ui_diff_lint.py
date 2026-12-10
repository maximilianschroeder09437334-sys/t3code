"""ui_diff_lint: advisory check of a UI change against its mockup parts list (Maxi D56, design guide G7a).

Why: mockup style rounds came from raw values, files changed without being listed and untouched
Android twins, and nothing checked them mechanically (rework-real-ui design-method.md M7, design-review.md).
It lists (a) changed UI files the parts list does not mention (by file name), (b) raw values in ADDED
lines only (hex, colour functions, Tailwind arbitrary values, inline style, setStyleSheet/QColor
literals; token files skipped), (c) a changed X.tsx / X.ios.tsx / X.shared.tsx whose X.android.tsx
exists unchanged, and the reverse. Untracked files count as fully added.
Never blocks: exit 0 with any number of items. Exit 2 only when it could not check (bad repo, base,
parts or config path), because unknown is not clean. Settings: ui_diff_lint.json next to this file.
Usage: python ui_diff_lint.py --repo <repo> --base <base> [--parts <mockup>.parts.md]
"""
import argparse, fnmatch, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def git(repo, *args):
    p = subprocess.run(["git", "-C", repo, "-c", "core.quotepath=off", *args], capture_output=True,
                       encoding="utf-8", errors="replace", creationflags=NOWIN)
    if p.returncode:
        raise RuntimeError("git %s: %s" % (" ".join(args[:2]), p.stderr.strip()[:200]))
    return p.stdout


def match(path, globs):
    return any(fnmatch.fnmatchcase(path, g) for g in globs)


def is_ui(repo, path, cfg):
    if not match(path, cfg["ui_globs"]) or match(path, cfg["skip_globs"]):
        return False
    for glob, marker in cfg["content_markers"].items():
        if fnmatch.fnmatchcase(path, glob):
            try:
                with open(os.path.join(repo, path), encoding="utf-8", errors="replace") as f:
                    return re.search(marker, f.read()) is not None
            except OSError:  # deleted: content unknown, not counted
                return False
    return True


def listed(path, text):
    name = path.rsplit("/", 1)[-1]
    return re.search(r"(?<![\w.-])" + re.escape(name) + r"(?![\w-]|\.\w)", text) is not None


def added_lines(repo, base, paths, untracked):
    """(path, line, text) for every line added since base, limited to paths."""
    cur, ln = None, 0
    for row in git(repo, "diff", "-U0", "--no-color", "--no-ext-diff", base).splitlines():
        if row.startswith("+++ "):
            cur = row[6:] if row.startswith("+++ b/") and row[6:] in paths else None
        elif row.startswith("@@"):
            ln = int(re.match(r"@@ -\S+ \+(\d+)", row).group(1))
        elif row.startswith("+") and cur:
            yield cur, ln, row[1:]
            ln += 1
    for p in sorted(paths & untracked):
        with open(os.path.join(repo, p), encoding="utf-8", errors="replace") as f:
            for i, text in enumerate(f, 1):
                yield p, i, text.rstrip("\n")


def twin_items(repo, ui, changed, cfg):
    tw, found = cfg["twins"], {}
    tags = [tw["android"]] + [o for o in tw["others"] if o]
    for p in ui:
        d, name = p.rsplit("/", 1) if "/" in p else ("", p)
        ext = next((e for e in tw["exts"] if name.endswith(e)), None)
        if not ext:
            continue
        stem = name[:-len(ext)]
        tag = next((t for t in tags if stem.endswith(t)), "")
        stem = stem[:-len(tag)] if tag else stem
        android = tag == tw["android"]
        wants = [stem + o + ext for o in tw["others"]] if android else [stem + tw["android"] + ext]
        for w in wants:
            q = d + "/" + w if d else w
            if q not in changed and os.path.isfile(os.path.join(repo, q)):
                found.setdefault((q, android), []).append(name)
    return ["twin: %s untouched: %s (changed: %s)" % ("iOS/shared twin" if a else "Android twin", q, ", ".join(c))
            for (q, a), c in sorted(found.items())]


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--repo", required=True)
    ap.add_argument("--base", required=True, help="commit or branch to diff against (working tree included)")
    ap.add_argument("--parts", help="the mockup's parts list; without it the unlisted-file check is skipped")
    ap.add_argument("--config", default=os.path.join(HERE, "ui_diff_lint.json"))
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        with open(a.config, encoding="utf-8") as f:
            cfg = json.load(f)
        parts = None
        if a.parts:
            with open(a.parts, encoding="utf-8") as f:
                parts = f.read()
        untracked = set(git(a.repo, "ls-files", "--others", "--exclude-standard").splitlines())
        changed = set(git(a.repo, "diff", "--name-only", a.base).splitlines()) | untracked
        ui = sorted(p for p in changed if is_ui(a.repo, p, cfg))
        items = [] if parts is None else ["unlisted: %s (changed, not in the parts list)" % p
                                          for p in ui if not listed(p, parts)]
        pats = [(r["id"], re.compile(r["re"])) for r in cfg["raw_values"]]
        skip = tuple(cfg["comment_prefixes"])
        scan = {p for p in ui if not match(p, cfg["token_files"])}
        raw = {}
        for p, ln, text in added_lines(a.repo, a.base, scan, untracked):
            if not text.lstrip().startswith(skip):
                raw.setdefault(p, []).extend("raw value: %s:%d %s `%s`" % (p, ln, pid, m.group(0))
                                             for pid, rx in pats for m in [rx.search(text)] if m)
        items += twin_items(a.repo, ui, changed, cfg)
    except (OSError, ValueError, RuntimeError) as e:
        print("ui_diff_lint: could not check (%s); this is not a clean result" % e)
        return 2
    cap, shown = cfg["max_raw_lines_per_file"], list(items)
    for p, rows in sorted(raw.items()):
        items += rows
        shown += rows[:cap] + (["raw value: %s: %d more like these" % (p, len(rows) - cap)] if len(rows) > cap else [])
    print("ui_diff_lint: %d items in %d changed UI files%s (advisory; answer each: fix it or give a one-line "
          "reason in the parts list)" % (len(items), len(ui), "" if parts is not None else ", no --parts: unlisted check skipped"))
    for it in shown:
        print("- " + it)
    return 0


if __name__ == "__main__":
    sys.exit(main())
