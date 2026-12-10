#!/usr/bin/env python
"""Maxi's decisions, verbatim and dated, so no later agent, child or artifact loses them.

Every decision Maxi makes (survey answer, chat or voice message) is added the moment he makes it,
in his own words. Items belong to a workstream (title part before ":"), a project, or everything,
so successors inherit them. Before a brief, handoff, review, merge or anything linked to Maxi,
run `list` for your workstream + project and check the artifact against every line.

  python decisions.py add  --ws "T3 next features" --project "t3-code-hooks" --about "survey card" \
                           --said "the iOS version should be used for all Android" [--source survey|chat|voice] \
                           [--scope ws|project|global] [--when "2026-12-06 20:08"] [--supersedes 3]
  python decisions.py list --ws "T3 next features" [--project "t3-code-hooks"] [--about survey] [--all] [--full] [--grep WORD]
      # short by default (D257): one line each; every workstream and project decision, plus the newest
      # DECISIONS_GLOBAL (10) global ones. --full: every global one too; --grep: regex search over all that apply.
      # --all: also superseded/dropped. "If unsure, still print all" (Maxi): use --full when an older global may apply.
  python decisions.py set  4 --status superseded|dropped|active [--note "..."]
  python decisions.py json

`list` shows active decisions for that workstream, plus project-wide ones for --project, plus global ones.
State file: env DECISIONS_FILE or <CODEX_STATE_DIR>/decisions.json.
"""
import argparse, json, os, sys, time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR, Lock, load, save
from _short import matcher

PATH = os.environ.get("DECISIONS_FILE", os.path.join(STATE_DIR, "decisions.json"))
SCOPES = ["ws", "project", "global"]
STATUSES = ["active", "superseded", "dropped"]
GLOBAL_MAX = int(os.environ.get("DECISIONS_GLOBAL", "10"))
EMPTY = {"version": 1, "items": [], "next_id": 1}


def applies(i, a):
    if a.about and a.about.lower() not in (i.get("about") or "").lower():
        return False
    if i["scope"] == "global":
        return True
    if i["scope"] == "project":
        return bool(a.project) and i.get("project") == a.project
    return bool(a.ws) and i["ws"] == a.ws


def main():
    # Windows consoles default to cp1252; one non-cp1252 char in Maxi's words (e.g. "≈") crashed `list`.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["add", "list", "set", "json"])
    ap.add_argument("id", nargs="?", type=int)
    for k in ["ws", "project", "about", "said", "source", "when", "note", "by"]:
        ap.add_argument("--" + k)
    ap.add_argument("--scope", choices=SCOPES, default="ws")
    ap.add_argument("--status", choices=STATUSES)
    ap.add_argument("--supersedes", type=int)
    ap.add_argument("--all", action="store_true", help="list: include superseded/dropped")
    ap.add_argument("--full", action="store_true", help="list: every global decision too, not only the newest")
    ap.add_argument("--grep", help="list: regex search (case-insensitive) over id, about, words, note")
    a = ap.parse_args()
    with Lock(PATH):
        d = load(PATH, dict(EMPTY))
        items, t = d["items"], int(time.time())
        by = {i["id"]: i for i in items}
        if a.cmd == "json":
            print(json.dumps(d, ensure_ascii=False, indent=1))
            return
        if a.cmd == "list":
            if not (a.ws or a.project):
                sys.exit("list needs --ws and/or --project")
            hit = matcher(a.grep)
            show = [i for i in items if applies(i, a) and (a.all or i["status"] == "active")
                    and hit(f"D{i['id']} {i.get('about')} {i['said']} {i.get('note')}")]
            hidden = []
            if not (a.full or a.grep):
                glob = [i for i in show if i["scope"] == "global"]
                hidden = glob[:-GLOBAL_MAX] if GLOBAL_MAX > 0 else glob
                ids = {i["id"] for i in hidden}
                show = [i for i in show if i["id"] not in ids]
            for i in show:
                where = {"ws": i["ws"], "project": f"project {i.get('project')}", "global": "global"}[i["scope"]]
                extra = f" [{i['status']}]" if i["status"] != "active" else ""
                sup = f" (replaces D{i['supersedes']})" if i.get("supersedes") else ""
                note = f" note: {i['note']}" if i.get("note") else ""
                said = " ".join(i["said"].split())
                print(f"D{i['id']} {i['when'][5:10]} {where} | {i.get('about') or '-'}{extra}{sup}: \"{said}\"{note}")
            more = (f" {len(hidden)} older global decision(s) D{hidden[0]['id']}-D{hidden[-1]['id']} not shown"
                    f" (--full shows them, --grep WORD searches; if unsure, use --full)." if hidden else "")
            print(f"{len(show)} decision(s).{more} Check every brief, mockup, code change and review against each line.")
            return
        if a.cmd == "add":
            missing = [k for k in ["ws", "said"] if not getattr(a, k)]
            if a.scope == "project" and not a.project:
                missing.append("project")
            if missing:
                sys.exit("missing: " + ", ".join("--" + k for k in missing))
            if a.supersedes and a.supersedes not in by:
                sys.exit(f"no decision D{a.supersedes}")
            i = {"id": d["next_id"], "ws": a.ws, "project": a.project, "scope": a.scope, "about": a.about or "",
                 "said": a.said, "source": a.source or "", "note": a.note or "", "status": "active",
                 "when": a.when or datetime.now().strftime("%Y-%m-%d %H:%M"), "supersedes": a.supersedes,
                 "by": a.by or a.ws, "created": t, "updated": t}
            if a.supersedes:
                by[a.supersedes]["status"] = "superseded"
                by[a.supersedes]["updated"] = t
            items.append(i)
            d["next_id"] += 1
            print(f"added D{i['id']}" + (f" (D{a.supersedes} now superseded)" if a.supersedes else ""))
        else:
            if a.id not in by:
                sys.exit(f"no decision D{a.id}")
            i = by[a.id]
            for k in ["status", "note", "about"]:
                if getattr(a, k) is not None:
                    i[k] = getattr(a, k)
            i["updated"] = t
            print(f"updated D{a.id}: {i['status']}")
        save(PATH, d)


main()
