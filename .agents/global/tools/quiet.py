#!/usr/bin/env python
"""Run a command, keep its full output in a log, print only what an agent needs (D257, 9 Dec 2026).

    python C:/Users/maximilian/.codex/guidance/global/tools/quiet.py [options] <command> [args...]
    python .../quiet.py --sh "npm test | tee x"     # run one string through the shell
    python .../quiet.py --all <command>              # print everything (still logged)
    python .../quiet.py python .../fast.py <command> # heavy run: wrap fast.py

Prints: exit code, time, line count, result lines (e.g. "12 passed, 1 failed"), every error/warning line
(up to QUIET_MAX_HITS, default 40) and on failure the last --tail lines (default QUIET_TAIL, 30), plus the log path.
Read the log with Grep / Read offset+limit when you need more. Exit code is passed through.
Logs: env QUIET_LOG_DIR or <CODEX_STATE_DIR>/quiet-logs, deleted after QUIET_KEEP_DAYS (default 3).
"""
import argparse, os, re, shutil, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _state import STATE_DIR
from _short import clip

LOG_DIR = os.environ.get("QUIET_LOG_DIR", os.path.join(STATE_DIR, "quiet-logs")).replace("\\", "/")
KEEP_S = float(os.environ.get("QUIET_KEEP_DAYS", "3")) * 86400
MAX_HITS = int(os.environ.get("QUIET_MAX_HITS", "40"))
LINE_CHARS = int(os.environ.get("QUIET_LINE_CHARS", "300"))
CREATE_NO_WINDOW = 0x08000000

ISSUE = re.compile(r"\b(error|errors|err!|failed|failure|failures|fatal|exception|traceback|panic|warn|warning|warnings"
                   r"|assertionerror|cannot find|not found|denied)\b", re.I)
ZERO = re.compile(r"\b0 (errors?|warnings?|failed|failures?)\b", re.I)
CLASS = re.compile(r"\b[A-Z]\w*(Error|Warning|Exception)\b")
RESULT = re.compile(r"\b\d+ (passed|failed|tests?|errors?|warnings?|skipped|files?|suites?|problems?|checks?)\b"
                    r"|\b(tests?|test files|suites?):\s+\d+|\bexit(ed)? (with )?code\b", re.I)


def prune():
    now = time.time()
    try:
        for f in os.listdir(LOG_DIR):
            p = os.path.join(LOG_DIR, f)
            if f.endswith(".log") and now - os.path.getmtime(p) > KEEP_S:
                os.remove(p)
    except OSError:
        pass


def label(cmd):
    base = os.path.basename(cmd[0] if isinstance(cmd, list) else cmd.split()[0] if cmd.split() else "cmd")
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", base)[:30] or "cmd"


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="print the whole output too")
    ap.add_argument("--tail", type=int, default=int(os.environ.get("QUIET_TAIL", "30")), help="last lines on failure")
    ap.add_argument("--sh", help="command string run through the shell")
    ap.add_argument("--name", help="log file label")
    ap.add_argument("cmd", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    cmd = a.cmd[1:] if a.cmd[:1] == ["--"] else a.cmd
    if not cmd and not a.sh:
        ap.error("give a command")
    run = a.sh if a.sh else [shutil.which(cmd[0]) or cmd[0]] + cmd[1:]
    os.makedirs(LOG_DIR, exist_ok=True)
    prune()
    log = LOG_DIR + "/" + (f"{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}-{a.name or label(a.sh or cmd)}.log")
    t0 = time.time()
    flags = CREATE_NO_WINDOW if os.name == "nt" else 0
    try:
        p = subprocess.run(run, shell=bool(a.sh), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           stdin=subprocess.DEVNULL, creationflags=flags)
        out, code = p.stdout.decode("utf-8", errors="replace"), p.returncode
    except OSError as e:
        out, code = f"quiet.py: could not start {run!r}: {e}\n", 127
    secs = time.time() - t0
    with open(log, "w", encoding="utf-8", newline="\n") as f:
        f.write(out)
    lines = out.splitlines()
    if a.all:
        print(out, end="" if out.endswith("\n") else "\n")
    else:
        issues = [l for l in lines if (ISSUE.search(l) or CLASS.search(l)) and not ZERO.search(l) and "://" not in l]
        results = [l for l in lines if RESULT.search(l) and l not in issues][-8:]
        for l in results:
            print(clip(l, LINE_CHARS))
        tail = lines[-a.tail:] if code != 0 and a.tail > 0 else []
        seen = {l.strip() for l in tail}
        uniq = [l for l in issues if not (l.strip() in seen or seen.add(l.strip()))]
        for l in uniq[:MAX_HITS]:
            print(clip(l, LINE_CHARS))
        if len(uniq) > MAX_HITS:
            print(f"... {len(uniq) - MAX_HITS} more error/warning lines in the log")
        if tail:
            print(f"--- last {len(tail)} lines ---")
            for l in tail:
                print(clip(l, LINE_CHARS))
    n_err = sum(1 for l in lines if re.search(r"\b(error|failed|fatal|exception|traceback)\b", l, re.I) and not ZERO.search(l))
    n_warn = sum(1 for l in lines if re.search(r"\bwarn(ing)?s?\b", l, re.I) and not ZERO.search(l))
    print(f"exit {code} | {secs:.1f}s | {len(lines)} lines | {n_err} error, {n_warn} warning lines | log: {log}")
    sys.exit(code)


main()
