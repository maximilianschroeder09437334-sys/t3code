"""Before asking Maxi anything: is it already decided or on record? (Weekly review R28)

Maxi D209/D215/D216 (9 Dec 2026): "why ask me questions that you alr should know? ffs. check notion and all".
AGENTS.md already says "never ask what is already recorded"; on 9 Dec three surveys still asked recorded
facts and two threads asked the same approval twice (R20). This tool makes the check one command.

  python ask_precheck.py "USt|Kleinunternehmer" ["invoice"]   # one or more regexes (case-insensitive)

Searches, across ALL workstreams: active decisions (about, Maxi's words, note), board notes of the last
7 days (a twin question another thread already asked or got answered), and checklist titles/notes.
Prints at most --max hits per source. Exit 0 = nothing found (ask, if it is a real product/money choice);
exit 1 = hits found: read them first; ask only if they do not answer the question.
Notion and the project's STATE are not searched here: check them too when the topic lives there.
"""
import argparse
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR  # noqa: E402

FILES = {
    "decisions": os.environ.get("DECISIONS_FILE", os.path.join(STATE_DIR, "decisions.json")),
    "board": os.environ.get("BOARD_FILE", os.path.join(STATE_DIR, "board.json")),
    "checklist": os.environ.get("CHECKLIST_FILE", os.path.join(STATE_DIR, "checklist.json")),
}


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def rx_all(patterns):
    out = []
    for p in patterns:
        try:
            out.append(re.compile(p, re.I))
        except re.error:
            out.append(re.compile(re.escape(p), re.I))
    return out


def hits(patterns, text):
    return any(r.search(text or "") for r in patterns)


def day(ts):
    return time.strftime("%d.%m %H:%M", time.localtime(ts)) if isinstance(ts, (int, float)) else str(ts or "")[:10]


def search(patterns, limit=5, width=180):
    found = {}
    d = load(FILES["decisions"])
    rows = []
    for i in d.get("items", []):
        if i.get("status", "active") != "active":
            continue
        text = " | ".join(str(i.get(k) or "") for k in ("about", "said", "note"))
        if hits(patterns, text):
            rows.append(f"D{i.get('id')} {str(i.get('when') or '')[:10]} {i.get('ws') or i.get('scope')}: {text}"[:width])
    found["decisions"] = rows[-limit:]
    b = load(FILES["board"])
    rows = [f"#{n.get('id')} {day(n.get('at'))} {n.get('from')} -> {n.get('to')}: {n.get('text')}"[:width]
            for n in b.get("notes", []) if hits(patterns, n.get("text"))]
    found["board"] = rows[-limit:]
    c = load(FILES["checklist"])
    rows = []
    for it in c.get("items", []):
        text = f"{it.get('title') or ''} | {it.get('note') or it.get('notes') or ''}"
        if hits(patterns, text):
            rows.append(f"#{it.get('id')} [{it.get('status')}] {it.get('ws')}: {text}"[:width])
    found["checklist"] = rows[-limit:]
    return found


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Search decisions, board and checklist before asking Maxi.")
    ap.add_argument("pattern", nargs="+", help="regex(es), case-insensitive; any match counts")
    ap.add_argument("--max", type=int, default=5, help="hits per source (newest last)")
    a = ap.parse_args(argv)
    found = search(rx_all(a.pattern), a.max)
    total = 0
    for src, rows in found.items():
        total += len(rows)
        for r in rows:
            print(f"{src}: {r}")
    if total:
        print(f"{total} hit(s): read them first; ask Maxi only if they do not answer it (D209/D215/D216).")
        return 1
    print("no hits in decisions/board/checklist; also check Notion and the project STATE before asking.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
