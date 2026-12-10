#!/usr/bin/env python
"""Shared compute status: one file says who occupies the machine, until when, and when it was last used.

  python compute_claim.py status
  python compute_claim.py claim --owner NAME --what "wide tests" --eta-min 25 [--heavy] [--kind K]
  (claim by a non-Pipeline owner is gated like try: exit 2 = wait, it holds nothing yet)
  python compute_claim.py release --owner NAME
  python compute_claim.py try --owner NAME --what X --eta-min N --kind K [--priority P] [--need-vram-gb G] [--writes PATH]

Kinds (D511, 1 Dec 2026). Default (D543, Maxi 1 Dec ~11:58: "run non speed tests side by side if we have compute
headroom ... only do that when they wouldn't interfere"): no --kind = "correctness"; --heavy without --kind = "exclusive".
Speed receipts must say --kind timing; full Pipeline runs --heavy or --kind exclusive.
  exclusive    whole machine (old claims, Pipeline full runs). Nothing runs beside it.
  timing       speed receipts. Whole machine, so receipts stay uncontended.
  correctness  tests / proof clips that may use the GPU. May run beside other correctness or cpu
               legs while measured headroom allows (GPU util, free VRAM, CPU load).
  cpu          CPU-only, non-timing tiers (unit/focused/core tests). May run beside correctness
               and cpu legs while CPU load allows. Must not touch the GPU.
A side-by-side leg also needs free RAM >= RAM_FREE_MIN_GB, and no live claim may name the same --writes path
(output folder / worktree). Every try (any kind) refuses to start while C: free < DISK_FREE_MIN_GB.

"try" is the queue: it enqueues you (FIFO, higher --priority first), and claims atomically only when
(a) your kind fits beside the live claims and measured headroom, and (b) no exclusive/timing waiter is
ahead of you (D538: correctness/cpu waiters older than AGE_MIN rank ahead of
exclusive/timing waiters; a running timing leg still runs alone). D28 (7 Dec 2026, global AGENTS.md "Pipeline runs get
the machine first, except when the other job needs only a few minutes"): that aging applies only to FIRST_PREFIX
(Pipeline) waiters and to short jobs (--eta-min <= SHORT_JOB_MIN), and a long non-Pipeline waiter ranks after all
Pipeline waiters even if it queued first (it may still run beside Pipeline correctness/cpu legs when headroom allows). Exit 0 = claimed (go now), exit 2 = wait (call try again in a few minutes; a waiter that
stops calling try for QUEUE_STALE_MIN drops out). Old "claim" still works and bypasses the queue.

State file: env COMPUTE_STATUS_FILE or C:/Users/maximilian/.codex/state/compute-status.json.
A claim past its ETA + grace counts as STALE (probably crashed), not as busy.

Status wording (D28): "BUSY: ..." lines are LIVE claims (the holder is using the machine now); "QUEUED n (waiter, holds
nothing yet)" lines hold no machine and no emulator. Every line names the holder's T3 thread (env T3CODE_THREAD_ID at
claim/try time) so a warning goes to the thread that holds it, not to its parent. Keep the "CLEAR" and
"BUSY: <owner> (" prefixes: queue scripts parse them.
"""
import argparse, os, subprocess, sys, time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _state

PATH = os.environ.get("COMPUTE_STATUS_FILE", os.path.join(_state.STATE_DIR, "compute-status.json"))
BOOST = os.environ.get("COMPUTE_BOOST_FILE", os.path.join(_state.STATE_DIR, "compute-priority-boost.json"))
# Weekly review R23 (D258, 10 Dec 2026): the status file kept only the current state, so 3 weeks of queue waits
# could not be measured. One jsonl line per claim and release; thread_review.py sums queued -> claimed.
HISTORY = os.environ.get("COMPUTE_HISTORY_FILE", os.path.join(_state.STATE_DIR, "compute-history.jsonl"))
GRACE_MIN = int(os.environ.get("COMPUTE_GRACE_MIN", "10"))
QUEUE_STALE_MIN = int(os.environ.get("COMPUTE_QUEUE_STALE_MIN", "15"))
GPU_UTIL_MAX = int(os.environ.get("COMPUTE_GPU_UTIL_MAX", "70"))      # % above which no new GPU leg joins
CPU_LOAD_MAX = int(os.environ.get("COMPUTE_CPU_LOAD_MAX", "60"))      # % above which no new leg joins
VRAM_FREE_MIN_GB = float(os.environ.get("COMPUTE_VRAM_FREE_MIN_GB", "6"))
RAM_FREE_MIN_GB = float(os.environ.get("COMPUTE_RAM_FREE_MIN_GB", "8"))     # D543 side-by-side RAM floor
DISK_FREE_MIN_GB = float(os.environ.get("COMPUTE_DISK_FREE_MIN_GB", "100"))  # D543 C: floor (global rule)
DISK_PATH = os.environ.get("COMPUTE_DISK_PATH", "C:/")
AGE_MIN = int(os.environ.get("COMPUTE_CORRECTNESS_AGE_MIN", "15"))  # D538 waiter aging for correctness/cpu
SHORT_JOB_MIN = int(os.environ.get("COMPUTE_SHORT_JOB_MIN", "10"))  # D28 "only a few minutes": may age past Pipeline legs
FIRST_PREFIX = os.environ.get("COMPUTE_FIRST_OWNER_PREFIX", "Pipeline")  # D28 owners that get the machine first
KINDS = ["exclusive", "timing", "correctness", "cpu"]
SOLO = {"exclusive", "timing"}
FMT = "%H:%M on %d.%m.%y"


def now():
    return int(time.time())


def fmt(ts):
    return datetime.fromtimestamp(ts).strftime(FMT)


def load():
    d = _state.load(PATH, {"claims": [], "last_used": None})
    d.setdefault("queue", [])
    return d


def save(d):
    _state.save(PATH, d)


def kind(c):
    return c.get("kind") or "exclusive"


def live_claims(d):
    return [c for c in d["claims"] if now() <= c["eta"] + GRACE_MIN * 60]


def live_queue(d):
    return [q for q in d["queue"] if now() <= q["seen"] + QUEUE_STALE_MIN * 60]


def holder(c):
    return f" | thread {c['thread']}" if c.get("thread") else ""


def first(q):
    return q.get("owner", "").startswith(FIRST_PREFIX)


def state_line(d):
    live = live_claims(d)
    stale = [c for c in d["claims"] if c not in live]
    out = []
    if live:
        for c in live:
            k = "" if kind(c) == "exclusive" else f", {kind(c)}"
            out.append(f"BUSY: {c['owner']} ({c['what']}{', heavy' if c.get('heavy') else ''}{k}) since {fmt(c['start'])}, expects clear {fmt(c['eta'])} | LIVE claim{holder(c)}")
    else:
        lu = d.get("last_used")
        out.append("CLEAR" + (f" (last used by {lu['owner']} at {fmt(lu['at'])})" if lu else ""))
    for c in stale:
        out.append(f"STALE claim ignored: {c['owner']} ({c['what']}) was due {fmt(c['eta'])}")
    for i, q in enumerate(ordered(live_queue(d)), 1):
        out.append(f"QUEUED {i} (waiter, holds nothing yet): {q['owner']} ({q['what']}, {q['kind']}, prio {q['priority']}, ~{q['eta_min']} min) waiting since {fmt(q['since'])}{holder(q)}")
    return "\n".join(out)


def ordered(queue):
    # D538: a correctness/cpu waiter that has waited AGE_MIN ranks ahead of whole-machine waiters, so it gets the
    # next free slot (beside other aged correctness/cpu legs) instead of starving behind back-to-back timing legs.
    # A running timing leg still keeps the machine to itself, so speed receipts stay uncontended.
    # D28: only Pipeline waiters and short jobs age ahead; a long non-Pipeline waiter never jumps a Pipeline leg.
    t = now()
    # A long non-Pipeline waiter ranks after every Pipeline waiter even if it queued earlier.
    ok = lambda q: first(q) or q.get("eta_min", 0) <= SHORT_JOB_MIN
    aged = lambda q: q.get("kind") not in SOLO and t - q["since"] >= AGE_MIN * 60 and ok(q)
    return sorted(queue, key=lambda q: (not aged(q), not ok(q), -q["priority"], q["since"]))


def norm(p):
    return os.path.normcase(os.path.abspath(p)).rstrip("\/") if p else ""


def free_gb():
    """Return (free RAM GB, free disk GB on DISK_PATH); None for what can't be measured."""
    ram = disk = None
    try:
        import psutil
        ram = psutil.virtual_memory().available / 2**30
    except Exception:
        pass
    try:
        import shutil
        disk = shutil.disk_usage(DISK_PATH).free / 2**30
    except Exception:
        pass
    return ram, disk


def measure():
    """Return (gpu_util %, free VRAM GB, cpu load %); None for what can't be measured."""
    gpu = vram = cpu = None
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        r = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.free", "--format=csv,noheader,nounits"],
                           capture_output=True, text=True, timeout=15, creationflags=flags)
        u, f = r.stdout.strip().splitlines()[0].split(",")
        gpu, vram = int(u), int(f) / 1024
    except Exception:
        pass
    try:
        import psutil
        cpu = psutil.cpu_percent(interval=2)
    except Exception:
        pass
    return gpu, vram, cpu


def blocked_reason(d, me, need_vram_gb):
    """Why `me` (a queue entry) cannot start now, or None if it can."""
    live = [c for c in live_claims(d) if c["owner"] != me["owner"]]
    k = me["kind"]
    ram, disk = free_gb()
    if disk is not None and disk < DISK_FREE_MIN_GB:
        return f"{DISK_PATH} free {disk:.0f} GB < {DISK_FREE_MIN_GB:.0f} GB"
    w = norm(me.get("writes"))
    clash = [c for c in live if w and norm(c.get("writes")) == w]
    if clash:
        return f"same output/worktree as live claim: {clash[0]['owner']}"
    if k in SOLO and live:
        return f"{k} leg needs the whole machine; live: " + ", ".join(c["owner"] for c in live)
    solo_live = [c for c in live if kind(c) in SOLO]
    if solo_live:
        return f"exclusive/timing leg running: {solo_live[0]['owner']}"
    for q in ordered(live_queue(d)):
        if q["owner"] == me["owner"]:
            break
        if q["kind"] in SOLO or k in SOLO:  # D529: a whole-machine leg also waits for any waiter ranked ahead
            return f"{q['kind']} waiter ahead: {q['owner']}"
    if not live:
        return None
    gpu, vram, cpu = measure()
    if cpu is None or (k == "correctness" and (gpu is None or vram is None)):
        return "headroom not measurable; waiting for a free machine"
    if ram is None or ram < RAM_FREE_MIN_GB:
        return "free RAM not measurable" if ram is None else f"free RAM {ram:.1f} GB < {RAM_FREE_MIN_GB:.1f} GB"
    if cpu > CPU_LOAD_MAX:
        return f"CPU load {cpu:.0f}% > {CPU_LOAD_MAX}%"
    if k == "correctness":
        if gpu > GPU_UTIL_MAX:
            return f"GPU util {gpu}% > {GPU_UTIL_MAX}%"
        if vram < max(VRAM_FREE_MIN_GB, need_vram_gb):
            return f"free VRAM {vram:.1f} GB < {max(VRAM_FREE_MIN_GB, need_vram_gb):.1f} GB"
    return None


THREAD = os.environ.get("T3CODE_THREAD_ID", "")


def log_event(ev, owner, t, **kw):
    try:
        import json
        with open(HISTORY, "a", encoding="utf-8") as f:
            f.write(json.dumps({"ev": ev, "owner": owner, "t": round(t), "thread": THREAD, **kw}) + "\n")
    except OSError:
        pass  # history is best effort; never block a claim on it


def add_claim(d, a, t):
    d["claims"].append({"owner": a.owner, "what": a.what, "heavy": a.heavy, "kind": a.kind, "writes": a.writes,
                        "start": t, "eta": t + a.eta_min * 60, "thread": THREAD})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["status", "claim", "release", "try"])
    ap.add_argument("--owner")
    ap.add_argument("--what", default="")
    ap.add_argument("--eta-min", type=int, default=10)
    ap.add_argument("--heavy", action="store_true")
    ap.add_argument("--kind", choices=KINDS, default=None)
    ap.add_argument("--writes", default="")
    ap.add_argument("--priority", type=int, default=0)
    ap.add_argument("--need-vram-gb", type=float, default=0.0)
    a = ap.parse_args()
    if a.kind is None:  # D543: unlabelled legs run side by side; only --heavy (full runs) stays whole-machine
        a.kind = "exclusive" if a.heavy else "correctness"
    with _state.Lock(PATH):
        d = load()
        if a.cmd == "status":
            print(state_line(d))
            return
        if not a.owner:
            sys.exit("--owner required")
        t = now()
        d["queue"] = [q for q in live_queue(d)]
        # Weekly review R17 (D217, 9 Dec 2026): T3 side lanes used plain `claim` overnight and took the machine three
        # times while Pipeline legs were queued. `claim` by a non-Pipeline owner now goes through the same gate as `try`.
        gated = a.cmd == "try" or (a.cmd == "claim" and not a.owner.startswith(FIRST_PREFIX))
        if gated:
            mine = next((q for q in d["queue"] if q["owner"] == a.owner), None)
            if mine is None:
                mine = {"owner": a.owner, "since": t}
                d["queue"].append(mine)
            # D529: an owner may raise a running queue member's priority without restarting it
            # (BOOST file {owner: min_priority}); the caller's own --priority still wins if higher.
            boost = _state.load(BOOST, {}).get(a.owner, a.priority)
            mine.update({"what": a.what, "kind": a.kind, "writes": a.writes, "priority": max(a.priority, int(boost)), "eta_min": a.eta_min, "seen": t, "thread": THREAD})
            why = blocked_reason(d, mine, a.need_vram_gb)
            if why:
                save(d)
                print(f"WAIT: {why}\n{state_line(d)}")
                sys.exit(2)
        skipped = [q for q in d["queue"] if q["owner"] != a.owner and first(q)]
        held = [c for c in d["claims"] if c["owner"] == a.owner]
        queued_since = next((q.get("since", t) for q in d["queue"] if q["owner"] == a.owner), t)
        d["claims"] = [c for c in d["claims"] if c["owner"] != a.owner]
        d["queue"] = [q for q in d["queue"] if q["owner"] != a.owner]
        if a.cmd in ("claim", "try"):
            add_claim(d, a, t)
            log_event("claim", a.owner, t, what=a.what, kind=a.kind, wait_s=round(t - queued_since))
            if gated:
                print("GO")
        else:
            d["last_used"] = {"owner": a.owner, "at": t}
            if held:
                log_event("release", a.owner, t, held_s=round(t - min(c["start"] for c in held)))
        save(d)
        print(state_line(d))
        if a.cmd == "claim" and skipped and not a.owner.startswith(FIRST_PREFIX) and a.eta_min > SHORT_JOB_MIN:
            print(f"NOTE: this claim skipped queued {FIRST_PREFIX} waiter(s): " + ", ".join(q["owner"] for q in skipped)
                  + f". {FIRST_PREFIX} runs get the machine first unless your job needs <= {SHORT_JOB_MIN} min: "
                  f"release now (compute_claim.py release --owner \"{a.owner}\") and queue with try.")


main()
