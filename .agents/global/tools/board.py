#!/usr/bin/env python
"""Shared notice board: who owns each workstream now, plus notes that would otherwise be thread messages.

Workstream names stay stable across handoffs (the part before ":" in a thread title), so nobody
has to broadcast a new thread id. Reading never wakes anyone.

  python board.py owner  --ws "Usage savings" --thread mcp:...      # successor registers itself
  python board.py owners                                             # current owner of every workstream
  python board.py post   --from "Usage savings" --to "Pipeline rebuild" --text "..."   # --to all for everyone
  python board.py read   --ws "Usage savings" [--peek] [--all] [--full] [--grep WORD]
      # new notes since your last read. Short by default (D257): notes to you in full (older ones beyond
      # BOARD_READ_DIRECT, 15, as one line), only the newest BOARD_READ_BROADCAST (5) notes to "all" as one line.
      # --all: every new note, --full: whole text, --grep: search all kept notes to you or "all" (read or not).

State file: env BOARD_FILE or <CODEX_STATE_DIR>/board.json. Notes older than BOARD_KEEP_DAYS (7) are dropped on write.
After a post to one workstream it says when the owner cannot read it soon (no owner, owner waits on Maxi's
survey, owner idle), read-only from T3's state DB (env T3_STATE_DB); weekly review R8, 7 Dec 2026.
"""
import argparse, os, sqlite3, sys, time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR, Lock, load, save
from _short import clip, matcher

PATH = os.environ.get("BOARD_FILE", os.path.join(STATE_DIR, "board.json"))
KEEP_S = int(os.environ.get("BOARD_KEEP_DAYS", "7")) * 86400
FMT = "%d.%m %H:%M"
T3_DB = os.environ.get("T3_STATE_DB", os.path.join(os.path.expanduser("~"), ".t3", "userdata", "statev2.sqlite"))
READ_DIRECT = int(os.environ.get("BOARD_READ_DIRECT", "15"))
READ_BROADCAST = int(os.environ.get("BOARD_READ_BROADCAST", "5"))
LINE_CHARS = int(os.environ.get("BOARD_LINE_CHARS", "200"))
ACTIVE_RUN = ("queued", "preparing", "starting", "running", "waiting")


def fmt(ts):
    return datetime.fromtimestamp(ts).strftime(FMT)


def iso_fmt(s):
    return fmt(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())


def line(n, full):
    text = n["text"] if full else clip(n["text"], LINE_CHARS)
    return f"#{n['id']} {fmt(n['at'])} from {n['from']} to {n['to']}: {text}"


def owner_hint(owners, ws):
    """Why a note to ws may sit unread, or None. Never fails the post."""
    o = owners.get(ws)
    if not o:
        return f"no owner registered for {ws}: nobody reads this until one registers (board.py owners)"
    tid = o["thread"]
    try:
        con = sqlite3.connect("file:%s?mode=ro" % T3_DB.replace("\\", "/"), uri=True, timeout=2)
        try:
            survey = con.execute(
                "select min(created_at) from orchestration_v2_projection_runtime_requests"
                " where thread_id = ? and status = 'pending' and kind = 'user_input'", (tid,)).fetchone()[0]
            run = con.execute(
                "select status, completed_at from orchestration_v2_projection_runs where thread_id = ?"
                " order by ordinal desc limit 1", (tid,)).fetchone()
        finally:
            con.close()
    except Exception:
        return None
    if survey:
        return (f"owner {tid} waits on Maxi's survey since {iso_fmt(survey)} and reads this only after he answers. "
                "If it holds something that blocks you, follow AGENTS.md 'Free the machine' (holder rule) "
                "instead of waiting for it")
    if run and run[0] not in ACTIVE_RUN:
        since = f" since {iso_fmt(run[1])}" if run[1] else ""
        return (f"owner {tid} is idle{since} and reads this on its next run. "
                "Message it (t3_thread_send) only if it must act now")
    return None


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["owner", "owners", "post", "read"])
    ap.add_argument("--ws")
    ap.add_argument("--thread")
    ap.add_argument("--from", dest="sender")
    ap.add_argument("--to")
    ap.add_argument("--text")
    ap.add_argument("--peek", action="store_true")
    ap.add_argument("--all", action="store_true", help="read: every new note, not only the newest")
    ap.add_argument("--full", action="store_true", help="read: whole note text")
    ap.add_argument("--grep", help="read: search all kept notes to you or all (regex, case-insensitive)")
    a = ap.parse_args()
    need = {"owner": ["ws", "thread"], "post": ["sender", "to", "text"], "read": ["ws"]}.get(a.cmd, [])
    missing = [k for k in need if not getattr(a, k)]
    if missing:
        sys.exit("missing: " + ", ".join("--" + ("from" if k == "sender" else k) for k in missing))
    with Lock(PATH):
        d = load(PATH, {"owners": {}, "notes": [], "read": {}, "next_id": 1})
        t = int(time.time())
        if a.cmd == "owners":
            for ws, o in sorted(d["owners"].items()):
                print(f"{ws}: {o['thread']} (since {fmt(o['since'])})")
            return
        if a.cmd == "read":
            last = d["read"].get(a.ws, 0)
            mine = [n for n in d["notes"] if n["to"] in (a.ws, "all") and n["from"] != a.ws]
            if a.grep:
                hit = matcher(a.grep)
                found = [n for n in mine if hit(f"#{n['id']} {n['from']} {n['to']} {n['text']}")]
                for n in found:
                    print(line(n, a.full))
                print(f"{len(found)} note(s) to {a.ws} or all match {a.grep!r} (last {KEEP_S // 86400} days, read or not)")
                return
            new = [n for n in mine if n["id"] > last]
            direct = [n for n in new if n["to"] == a.ws]
            bcast = [n for n in new if n["to"] == "all"]
            full_ids = {n["id"] for n in (direct if a.all or a.full else direct[-READ_DIRECT:])}
            shown = new if a.all else direct + bcast[-READ_BROADCAST:]
            for n in sorted(shown, key=lambda n: n["id"]):
                print(line(n, a.full or n["id"] in full_ids))
            hidden = len(new) - len(shown)
            tail = (f"; {hidden} older note(s) to all not shown (--all, or --grep WORD later)" if hidden else "")
            cut = "; one-line notes are cut, --full or --grep '#<id>' for the whole text" if not a.full and len(shown) > len(full_ids) else ""
            print(f"{len(new)} new note(s) for {a.ws}{tail}{cut}")
            if a.peek or not new:
                return
            d["read"][a.ws] = max(n["id"] for n in new)
        elif a.cmd == "owner":
            d["owners"][a.ws] = {"thread": a.thread, "since": t}
            print(f"{a.ws}: owner is now {a.thread}")
        else:
            d["notes"].append({"id": d["next_id"], "at": t, "from": a.sender, "to": a.to, "text": a.text})
            print(f"posted #{d['next_id']} to {a.to}")
            d["next_id"] += 1
        d["notes"] = [n for n in d["notes"] if t - n["at"] <= KEEP_S]
        save(PATH, d)
    if a.cmd == "post" and a.to != "all":
        hint = owner_hint(d["owners"], a.to)
        if hint:
            print("note: " + hint)


main()
