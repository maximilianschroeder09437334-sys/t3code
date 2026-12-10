#!/usr/bin/env python
"""Shared build checklist: everything Maxi asked to have built, who is on it and how far it is.

Items belong to a workstream (the part before ":" in a thread title), never to a thread id, so
successors take items over automatically; the current thread comes from board.py owners.
Items nest (main task -> subtasks), up to CHECKLIST_MAX_DEPTH (default 4) levels.

  python checklist.py add  --ws "T3 next features" --project "T3 Code Hooks" --title "..." [--parent 12] [--status doing] [--note "..."]
  python checklist.py set  12 [--status todo|doing|done|dropped] [--ws ...] [--project ...] [--parent N|0] [--title ...] [--note ...] [--hide|--unhide]
  python checklist.py list [--ws ...] [--project ...] [--done] [--hidden] [--full] [--grep WORD]
      # open items as a tree. Short by default (D257): the CHECKLIST_LIST_MAX (30) most recently changed items
      # (plus their parents), notes cut, owners once at the end. --full: every item, whole notes, owner per line.
      # --grep: regex search over title, note, workstream and project (all matches shown).
  python checklist.py json                                                     # raw data (for apps)

State file: env CHECKLIST_FILE or <CODEX_STATE_DIR>/checklist.json.
"""
import argparse, os, sys, time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR, Lock, load, save
from _short import clip, matcher

PATH = os.environ.get("CHECKLIST_FILE", os.path.join(STATE_DIR, "checklist.json"))
BOARD = os.environ.get("BOARD_FILE", os.path.join(STATE_DIR, "board.json"))
MAX_DEPTH = int(os.environ.get("CHECKLIST_MAX_DEPTH", "4"))
LIST_MAX = int(os.environ.get("CHECKLIST_LIST_MAX", "30"))
NOTE_CHARS = int(os.environ.get("CHECKLIST_NOTE_CHARS", "80"))
STATUSES = ["todo", "doing", "done", "dropped"]
MARK = {"todo": "[ ]", "doing": "[~]", "done": "[x]", "dropped": "[-]"}
EMPTY = {"version": 1, "items": [], "next_id": 1}


def depth(items, pid):
    by = {i["id"]: i for i in items}
    n = 0
    while pid:
        n += 1
        pid = by.get(pid, {}).get("parent")
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["add", "set", "list", "json"])
    ap.add_argument("id", nargs="?", type=int)
    for k in ["ws", "project", "title", "note", "by"]:
        ap.add_argument("--" + k)
    ap.add_argument("--status", choices=STATUSES)
    ap.add_argument("--parent", type=int)
    ap.add_argument("--hide", action="store_true")
    ap.add_argument("--unhide", action="store_true")
    ap.add_argument("--done", action="store_true", help="list: include done/dropped")
    ap.add_argument("--hidden", action="store_true", help="list: include hidden")
    ap.add_argument("--full", action="store_true", help="list: every item, whole notes, owner per line")
    ap.add_argument("--grep", help="list: regex search (case-insensitive) over title, note, ws, project")
    a = ap.parse_args()
    with Lock(PATH):
        d = load(PATH, dict(EMPTY))
        items, t = d["items"], int(time.time())
        by = {i["id"]: i for i in items}
        if a.cmd == "json":
            print(__import__("json").dumps(d, ensure_ascii=False, indent=1))
            return
        if a.cmd == "list":
            owners = load(BOARD, {}).get("owners", {})
            show = [i for i in items
                    if (a.done or i["status"] not in ("done", "dropped"))
                    and (a.hidden or not i.get("hidden"))
                    and (not a.ws or i["ws"] == a.ws)
                    and (not a.project or i.get("project") == a.project)]
            total, hidden = len(show), 0
            if a.grep:
                hit = matcher(a.grep)
                show = [i for i in show if hit(f"#{i['id']} {i['title']} {i.get('note')} {i['ws']} {i.get('project')}")]
                total = len(show)
            elif not a.full and len(show) > LIST_MAX > 0:
                keep = {i["id"] for i in sorted(show, key=lambda i: i["updated"])[-LIST_MAX:]}
                by_show = {i["id"]: i for i in show}
                for k in list(keep):
                    pid = by_show[k].get("parent")
                    while pid in by_show and pid not in keep:
                        keep.add(pid)
                        pid = by_show[pid].get("parent")
                hidden = len(show) - len(keep)
                show = [i for i in show if i["id"] in keep]
            ids = {i["id"] for i in show}
            long = a.full or bool(a.grep) and len(show) <= LIST_MAX

            def walk(kids, lvl):
                for i in kids:
                    own = owners.get(i["ws"], {}).get("thread", "no owner")
                    when = datetime.fromtimestamp(i["updated"]).strftime("%d.%m %H:%M")
                    if long:
                        note = f" ({i['note']})" if i.get("note") else ""
                        print(f"{'  ' * lvl}{MARK[i['status']]} #{i['id']} {i['title']}{note} | {i['ws']} -> {own} | {i.get('project') or '-'} | {when}")
                    else:
                        note = f" ({clip(i['note'], NOTE_CHARS)})" if i.get("note") else ""
                        ws = "" if a.ws else f" | {i['ws']}"
                        print(f"{'  ' * lvl}{MARK[i['status']]} #{i['id']} {i['title']}{note}{ws} | {when[:5]}")
                    walk([x for x in show if x.get("parent") == i["id"]], lvl + 1)

            walk([x for x in show if x.get("parent") not in ids], 0)
            if not long:
                wss = sorted({i["ws"] for i in show})
                print("owners: " + "; ".join(f"{w} -> {owners.get(w, {}).get('thread', 'no owner')}" for w in wss))
            more = f"; {hidden} older item(s) not shown (--full, or --grep WORD)" if hidden else ""
            cut = "; notes cut, --full for whole notes" if not long else ""
            print(f"{total} item(s){more}{cut}")
            return
        if a.cmd == "add":
            missing = [k for k in ["ws", "title"] if not getattr(a, k)]
            if missing:
                sys.exit("missing: " + ", ".join("--" + k for k in missing))
            if a.parent and a.parent not in by:
                sys.exit(f"no item #{a.parent}")
            if a.parent and depth(items, a.parent) + 1 > MAX_DEPTH:
                sys.exit(f"too deep (max {MAX_DEPTH} levels)")
            parent = by.get(a.parent) if a.parent else None
            i = {"id": d["next_id"], "parent": a.parent or None, "title": a.title, "ws": a.ws,
                 "project": a.project or (parent or {}).get("project"), "status": a.status or "todo",
                 "note": a.note or "", "hidden": False, "by": a.by or a.ws, "created": t, "updated": t}
            items.append(i)
            d["next_id"] += 1
            print(f"added #{i['id']}")
        else:
            if a.id not in by:
                sys.exit(f"no item #{a.id}")
            i = by[a.id]
            if a.parent is not None:
                if a.parent and (a.parent not in by or a.parent == a.id):
                    sys.exit(f"bad parent #{a.parent}")
                i["parent"] = a.parent or None
            for k in ["ws", "project", "title", "note", "status"]:
                if getattr(a, k) is not None:
                    i[k] = getattr(a, k)
            if a.hide or a.unhide:
                i["hidden"] = a.hide
            i["updated"] = t
            print(f"updated #{a.id}: {MARK[i['status']]} {i['title']}")
        save(PATH, d)


main()
