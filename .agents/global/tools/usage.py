"""Read Claude subscription usage (same source as T3's Usage page / Claude Code /usage).
Read-only GET to Anthropic's OAuth usage endpoint with the local Claude Code login.
Never prints the token. Usage: python usage.py [--json] [--fresh] [--max-age SECONDS]
All threads share one cached reply in <state>/usage-cache.json (default 180 s): many threads
polling the endpoint got HTTP 429 (weekly review F8, 7 Dec 2026). After a 429 every caller skips
the live request for Retry-After seconds (default 300). When the live request fails or is skipped,
a cached reply up to 30 min old is shown, else T3's own usage log (statev2.sqlite, read-only);
the "source:" line always says which. Exit 1 with one line on stderr when none of them works."""
import json, os, sys, time, pathlib, urllib.request, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR, Lock, load, save

CACHE = os.path.join(STATE_DIR, "usage-cache.json")
MAX_AGE_S, STALE_OK_S = 180, 1800
WAIT_429_S = (60, 300, 3600)  # min, default (no Retry-After header), max pause after HTTP 429


def fetch():
    cred = json.loads(pathlib.Path.home().joinpath(".claude", ".credentials.json").read_text(encoding="utf-8"))
    tok = cred["claudeAiOauth"]["accessToken"]
    req = urllib.request.Request("https://api.anthropic.com/api/oauth/usage", headers={
        "Authorization": f"Bearer {tok}", "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": "claude-usage-reader", "Accept": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))


def t3_history():
    """Latest value per open window from T3's own usage log (read-only; T3 logs only changes)."""
    import sqlite3
    db = pathlib.Path.home().joinpath(".t3", "userdata", "statev2.sqlite").as_posix()
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5)
    try:
        rows = con.execute("SELECT window_id, used_percent, resets_at, recorded_at FROM usage_limit_history"
                           " WHERE provider = 'claudeAgent' ORDER BY id").fetchall()
    finally:
        con.close()
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    out = {w: {"utilization": u, "resets_at": r, "recorded_at": t} for w, u, r, t in rows if not r or r > now_iso}
    if not out:
        raise ValueError("no open usage window in T3's log")
    last = max(v["recorded_at"] for v in out.values())
    return out, dt.datetime.fromisoformat(last.replace("Z", "+00:00")).astimezone().strftime("%a %H:%M local")


max_age = 0 if "--fresh" in sys.argv else (
    float(sys.argv[sys.argv.index("--max-age") + 1]) if "--max-age" in sys.argv else MAX_AGE_S)
cached = load(CACHE, {})
age = time.time() - cached.get("fetched_at", 0)
wait_left = cached.get("blocked_until", 0) - time.time()
err = None
if cached.get("body") and age <= max_age:
    body, source = cached["body"], f"cache, {age:.0f} s old"
elif wait_left > 0:  # an earlier caller got HTTP 429: nobody asks again before the wait is over
    err = f"skipped, {cached.get('blocked_why')}, {wait_left:.0f} s of the wait left"
else:
    try:
        body, source = fetch(), "live"
        with Lock(CACHE):
            save(CACHE, {"fetched_at": time.time(), "body": body})
    except (OSError, ValueError) as e:  # HTTP 429/5xx and network errors are OSError
        code = getattr(e, "code", None)
        err = f"failed: HTTP {code}" if code else f"failed: {e}"
        if code == 429:
            ra = str((getattr(e, "headers", None) or {}).get("Retry-After") or "")
            wait = min(max(float(ra) if ra.isdigit() else WAIT_429_S[1], WAIT_429_S[0]), WAIT_429_S[2])
            with Lock(CACHE):
                cur = load(CACHE, {})
                cur.update(blocked_until=time.time() + wait, blocked_why=f"HTTP 429 at {time.strftime('%H:%M')}")
                save(CACHE, cur)
            err += f" (all callers pause {wait:.0f} s)"
if err:
    if cached.get("body") and age <= STALE_OK_S:
        body, source = cached["body"], f"cache, {age / 60:.0f} min old (live request {err})"
    else:
        try:
            body, last = t3_history()
        except Exception as e2:
            sys.exit(f"usage: live request {err}; no cache under 30 min; T3 usage log unreadable ({e2})")
        source = f"T3 usage log, last change {last} (T3 logs changes only; live request {err})"
if "--json" in sys.argv:
    print(json.dumps(body, indent=1))
    print(f"source: {source}", file=sys.stderr)
    sys.exit()
now = dt.datetime.now(dt.timezone.utc)
for k, v in body.items():
    if isinstance(v, dict) and "utilization" in v:
        r = v.get("resets_at"); line = f"{k}: {v['utilization']}% used"
        if r:
            rt = dt.datetime.fromisoformat(r.replace("Z", "+00:00"))
            line += f", resets {rt:%Y-%m-%d %H:%M} UTC ({(rt-now).total_seconds()/3600:.1f} h)"
        print(line)

# Weekly headroom (1.0 = even pace). Claude only; Codex is cancelled (Maxi, 4 Dec 2026).
def headroom(used, resets, mins):
    left_t = max((resets - now).total_seconds() / 60, 1) / mins
    return (100 - used) / 100 / left_t

# An early (credit) reset starts the budget again at 0% but keeps the window's end, so even pace
# runs from that reset to the window end, not over a full week. Without this, headroom read 1.56
# at 49% used on Wed 9 Dec 07:00 while the real pace headroom was 0.66 (weekly review, 9 Dec 2026).
def window_minutes(window_reset):
    start = window_reset - dt.timedelta(days=7)
    try:
        import sqlite3
        db = pathlib.Path.home().joinpath(".t3", "userdata", "statev2.sqlite").as_posix()
        c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        row = c.execute("select max(recorded_at) from usage_limit_history where provider='claudeAgent' "
                        "and window_id='seven_day' and early_reset=1 and recorded_at>? and recorded_at<=?",
                        (start.strftime("%Y-%m-%dT%H:%M:%S"), now.strftime("%Y-%m-%dT%H:%M:%S.999Z"))).fetchone()
        if row and row[0]:
            start = max(start, iso(row[0]))
    except Exception:
        pass
    return max((window_reset - start).total_seconds() / 60, 1), start

def iso(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))

# A reset credit Maxi scheduled in T3 (Settings > Usage > Limits > Reset credits) ends the
# weekly window early, so pace runs to that time (Maxi, 6 Dec 2026). Same rules as T3's
# plannedResetAt: only before the real reset, only for the window it was planned in (1 h slack).
def planned_reset(window_reset):
    try:
        settings = json.loads(pathlib.Path.home().joinpath(".t3", "userdata", "settings.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    for key, plan in (settings.get("usageResetPlans") or {}).items():
        if not key.endswith(":claudeAgent") or not isinstance(plan, dict) or not plan.get("plannedAt"):
            continue
        at = iso(plan["plannedAt"])
        if at <= now or at > window_reset:
            continue
        if plan.get("windowResetsAt") and abs((iso(plan["windowResetsAt"]) - window_reset).total_seconds()) > 3600:
            continue
        return at
    return None

# A planned reset whose time has passed while weekly usage is left is NOT done yet: Maxi resets
# only at 0% (D99, 8 Dec 2026: "you also wouldn't throw out a can of milk if it's half empty").
# Then nothing paces: agents work normally until the rest is used up.
def reset_done_since(t):
    # T3 logs an early (credit) reset in usage_limit_history; one after the plan means it is used.
    try:
        import sqlite3
        db = pathlib.Path.home().joinpath(".t3", "userdata", "statev2.sqlite").as_posix()
        c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        row = c.execute("select 1 from usage_limit_history where provider='claudeAgent' and window_id='seven_day' "
                        "and early_reset=1 and recorded_at>=? limit 1", (t.strftime("%Y-%m-%dT%H:%M:%S"),)).fetchone()
        return row is not None
    except Exception:
        return False

def overdue_reset(window_reset):
    try:
        settings = json.loads(pathlib.Path.home().joinpath(".t3", "userdata", "settings.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    for key, plan in (settings.get("usageResetPlans") or {}).items():
        if not key.endswith(":claudeAgent") or not isinstance(plan, dict) or not plan.get("plannedAt"):
            continue
        at = iso(plan["plannedAt"])
        if at > now or (plan.get("windowResetsAt") and abs((iso(plan["windowResetsAt"]) - window_reset).total_seconds()) > 3600):
            continue
        if reset_done_since(at - dt.timedelta(hours=1)):
            continue
        return at
    return None

wk = body.get("seven_day") or {}
if wk.get("resets_at"):
    rt = iso(wk["resets_at"])
    left = 100 - wk["utilization"]
    pr = planned_reset(rt)
    if pr:
        hours = (pr - now).total_seconds() / 3600
        try:
            from zoneinfo import ZoneInfo
            berlin = pr.astimezone(ZoneInfo("Europe/Berlin"))
        except Exception:  # no tzdata on this Python: local time is Berlin on Maxi's PC
            berlin = pr.astimezone()
        print(f"PLANNED weekly reset (Maxi): {berlin:%a %d %b %H:%M} Berlin ({hours:.1f} h); "
              f"{left:.0f}% left -> budget {left / max(hours, 0.1):.2f}%/h until then")
        print(f"claude weekly headroom: {headroom(wk['utilization'], pr, 10080):.2f} "
              f"(1.0 = even pace; counted to the planned reset, Fable weekly not reset)")
    elif left > 0 and overdue_reset(rt):
        print(f"PLANNED weekly reset time passed, {left:.0f}% still left: work at normal speed until 0%, "
              f"then Maxi resets (D99). No slowdown.")
        print("claude weekly headroom: 99.00 (planned reset overdue: use the rest, no pacing)")
    else:
        mins, start = window_minutes(rt)
        note = "" if mins >= 10079 else f"; pace counted from the early reset {start:%a %d %b %H:%M} UTC"
        hours_left = max((rt - now).total_seconds() / 3600, 0.1)
        print(f"claude weekly headroom: {headroom(wk['utilization'], rt, mins):.2f} (1.0 = even pace{note}); "
              f"even pace = {100 * 60 / mins:.2f}%/h, {left:.0f}% left = {left / hours_left:.2f}%/h to the reset")
print(f"source: {source}")
