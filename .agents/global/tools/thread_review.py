#!/usr/bin/env python3
"""Weekly thread review scanner (Maxi D21, 7 Dec 2026: a weekly check of what threads did
wrong, stupid or wasteful in time or usage, why, and what fixes it).

A cheap mechanical pass over the last N days of agent work, so the review agent reads a
short digest instead of gigabytes of transcripts. Every source is read-only:
  T3 state DB      threads, runs, Maxi's typed messages, usage % history
  Claude sessions  ~/.claude/projects/**/*.jsonl: tokens, API-price cost, tool calls, waste
  shared state     decisions.json (Maxi's words), board.json ('Cause:' posts)
  reviews ledger   past findings; their check ids show whether a fix held

Writes <out_dir>/<date>/scan.json + digest.md and appends <reviews_dir>/metrics.jsonl.
Config: thread_review.json next to this file. Skill: weekly-thread-review.

  python fast.py python thread_review.py [--days 7] [--until 2026-12-07T09:00]
         [--workers N] [--out DIR] [--no-history] [--limit-files N]
(--until without an offset is PC local time.)
"""
import argparse
import json
import os
import re
import sqlite3
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from berlin_time import berlin  # noqa: E402

SHELL_TOOLS = ("Bash", "PowerShell")
EDIT_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")


# ---------------------------------------------------------------- helpers
def xp(path):
    return os.path.normpath(os.path.expanduser(os.path.expandvars(path)))


def load_cfg():
    with open(os.path.join(HERE, "thread_review.json"), encoding="utf-8") as f:
        return json.load(f)


def ts_epoch(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def iso(ep):
    return datetime.fromtimestamp(ep, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def bt(ep, fmt="%a %d.%m %H:%M"):
    return berlin(datetime.fromtimestamp(ep, timezone.utc)).strftime(fmt) if ep else "?"


def snip(s, n):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def load_rates(cfg):
    """model -> (input, output, cache_write_5m, cache_write_1h, cache_read) in USD/token."""
    out = {}
    try:
        with open(xp(cfg["paths"]["t3_rates"]), encoding="utf-8") as f:
            doc = json.load(f).get("document") or {}
    except (OSError, ValueError):
        return out
    for name, r in doc.items():
        if isinstance(r, dict) and r.get("input_cost_per_token"):
            i = r["input_cost_per_token"]
            out[name] = (i, r.get("output_cost_per_token") or 5 * i,
                         r.get("cache_creation_input_token_cost") or 1.25 * i,
                         r.get("cache_creation_input_token_cost_above_1hr") or 2 * i,
                         r.get("cache_read_input_token_cost") or 0.1 * i)
    return out


def rate_for(model, rates, fallback):
    if model in rates:
        return rates[model]
    m = (model or "").lower()
    for fam, r in fallback.items():
        if fam in m:
            return tuple(x / 1e6 for x in r)
    return tuple(x / 1e6 for x in fallback["opus"])


# ---------------------------------------------------------------- transcript worker
_COMPILED = None


def _checks(checks):
    """Compile config checks. Optional fields: unless (regex on the raw input), requires (regex on the
    command without heredoc bodies), match "segment" (pattern must match at the start of a shell
    command segment, quoted text blanked), since (rule date: older hits don't count), unless_recent
    (tool names; no hit when one ran in the previous recent_n calls), background (true/false: count only
    calls whose run_in_background matches), repeat_key (input field: count only a call whose value of
    that field already came up earlier in the session, e.g. the same taskId polled again)."""
    global _COMPILED
    if _COMPILED is None:
        rx = lambda p: re.compile(p, re.I) if p else None
        _COMPILED = [{"id": c["id"], "tools": set(c.get("tools") or ["*"]), "pat": rx(c["pattern"]),
                      "unless": rx(c.get("unless")), "requires": rx(c.get("requires")),
                      "segment": c.get("match") == "segment", "since": ts_epoch(c.get("since")),
                      "recent": set(c.get("unless_recent") or ()), "recent_n": c.get("recent_n", 8),
                      "bg": c.get("background"), "repeat_key": c.get("repeat_key")}
                     for c in checks]
    return _COMPILED


_HEREDOC = re.compile(r"<<-?\s*(['\"]?)([A-Za-z_]\w*)\1[^\n]*\n.*?^[ \t]*\2[ \t]*$", re.S | re.M)
_HERESTR = re.compile(r"@(['\"])[ \t]*\r?\n.*?^\1@", re.S | re.M)
_QUOTED = re.compile(r"'[^'\n]*'|\"(?:[^\"\\\n]|\\.)*\"")
_LEAD = re.compile(r"^(?:[(\s]+|(?:do|then|else|if|elif|while|until|time|nohup|exec|sudo|command|builtin|!)\s+)+", re.I)


_RO_HARMLESS = re.compile(r"\d?>&\d|&>\s*/dev/null|\d?>>?\s*/dev/null|\d?>>?\s*\$null", re.I)
_RO_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=\S*\s*")


def readonly_shell(cmd, rc):
    """Same rules as hooks/batch-nudge/batch-nudge.cjs isReadOnlyCommand (R30); rc = its config json."""
    if not isinstance(cmd, str) or not cmd.strip():
        return False
    s = re.sub(r'"(?:\\.|[^"\\])*"', "Q", re.sub(r"'[^']*'", "Q", cmd))
    s = _RO_HARMLESS.sub(" ", s)
    if "<<" in s or ">" in s:
        return False
    for seg in re.split(r"\|\||&&|[;|\n&]", re.sub(r"\$\(|`", ";", s).replace(")", " ")):
        seg = seg.strip()
        while _RO_ASSIGN.match(seg) and seg:
            seg = _RO_ASSIGN.sub("", seg, count=1)
        toks = seg.split()
        if not toks:
            continue
        cmd0 = re.sub(r"\.exe$", "", toks[0].replace("\\", "/").split("/")[-1], flags=re.I).lower()
        if cmd0 == "git":
            i = 1
            while i < len(toks) and toks[i].startswith("-"):
                i += 2 if toks[i] in ("-C", "-c") else 1
            rest = toks[i:]
            if not rest:
                return False
            line, sub, ent = " ".join(rest), rest[0], rc["gitReadOnly"]
            multi = [e for e in ent if " " in e and e.startswith(sub + " ")]
            if multi:
                ok = sub in ent if line == sub else any(line == e or line.startswith(e + " ") for e in multi)
            else:
                ok = sub in ent
        elif cmd0 in ("python", "python3", "py"):
            idx = next((k for k, t in enumerate(toks) if k > 0 and not t.startswith("-")), None)
            if idx is None:
                return False
            script = toks[idx].replace("\\", "/").split("/")[-1].lower()
            key = (script + " " + (toks[idx + 1] if idx + 1 < len(toks) else "")).strip()
            ok = any((key == e or key.startswith(e + " ")) if " " in e else script == e for e in rc["pythonReadOnly"])
        else:
            ok = cmd0 in rc["plainCommands"]
            if cmd0 == "sed" and any(t.startswith("-i") or t == "--in-place" for t in toks):
                ok = False
            if cmd0 == "find" and set(toks) & {"-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint"}:
                ok = False
        if not ok:
            return False
    return True


def shell_parts(cmd):
    """(command without heredoc/here-string bodies, its command segments with quoted text blanked)."""
    body = _HERESTR.sub("''", _HEREDOC.sub(" ", cmd))
    blank = _QUOTED.sub(lambda m: m.group(0)[0] * 2, re.sub(r"(?:`|\\)\r?\n", " ", body))
    segs = (_LEAD.sub("", s) for s in re.split(r"[;&|\n{}]|\$\(", blank))
    return body, [s.strip() for s in segs if s.strip()]


def _result_chars(block, image_chars):
    c = block.get("content")
    if isinstance(c, str):
        return len(c)
    n = 0
    for x in c if isinstance(c, list) else ():
        if isinstance(x, dict):
            n += len(x.get("text") or "") if x.get("type") == "text" else image_chars if x.get("type") == "image" else 0
    return n


def _result_head(block, n=400):
    """First n chars of a tool_result's text (to spot hook/harness blocks)."""
    c = block.get("content")
    if isinstance(c, str):
        return c[:n]
    for x in c if isinstance(c, list) else ():
        if isinstance(x, dict) and x.get("type") == "text":
            return (x.get("text") or "")[:n]
    return ""


def _tool_text(name, inp):
    if name in SHELL_TOOLS:
        return inp.get("command") or ""
    if name == "Read":
        return inp.get("file_path") or ""
    try:
        return json.dumps(inp, ensure_ascii=False, sort_keys=True)
    except (TypeError, ValueError):
        return str(inp)


def scan_file(job):
    """One Claude transcript -> session summary with waste events (runs in a worker)."""
    path, since, until, T, checks, rates, fallback = job
    comp = _checks(checks)
    blocked_re = re.compile(T["blocked_result_re"], re.I | re.S) if T.get("blocked_result_re") else None
    sn = T["snippet_chars"]
    parts = path.replace("\\", "/").split("/")
    sub = "subagents" in parts
    S = {"file": path, "session": os.path.splitext(parts[-1])[0], "subagent": sub,
         "parent": parts[-3] if sub else None, "first": None, "last": None,
         "models": Counter(), "efforts": Counter(), "requests": 0,
         "tok": {"in": 0, "cw": 0, "cr": 0, "out": 0}, "cost": 0.0, "peak_ctx": 0,
         "compactions": 0, "tools": Counter(), "errors": 0, "denials": 0, "perm": Counter(),
         "prompts": 0, "checks": Counter(), "check_times": defaultdict(list),
         "events": defaultdict(list), "dup_reads": 0, "dup_read_chars": 0, "big_outputs": 0,
         "big_chars": 0, "result_chars": 0, "agents": 0, "tax": Counter(), "hook_blocks": Counter()}
    seen, pending, read_gen, edited, cmds = set(), {}, {}, Counter(), Counter()
    repeat_seen = set()
    streak, compact_at, taxed, recent = [], [], [], []
    state = {"req": 0, "tu": None, "res_since": 0, "think": 0}
    sr = T.get("serial_readonly")
    sr_cfg = load_json(xp(sr["config"]), None) if sr else None
    sr_since = ts_epoch(sr.get("since")) if sr else None

    def ev(kind, ep, line, **kw):
        lst = S["events"][kind]
        if len(lst) >= T["events_per_kind"]:
            return None
        d = {"t": ep, "line": line}
        d.update(kw)
        lst.append(d)
        return d

    def hit(cid, ep, line, **kw):
        S["checks"][cid] += 1
        S["check_times"][cid].append(ep)
        return ev("check:" + cid, ep, line, **kw)

    def close_streak():
        if len(streak) >= T["error_streak_min"]:
            n0, t0, ep0, ln0 = streak[0]
            ev("error_streak", ep0, ln0, n=len(streak), tool=n0, text=snip(t0, sn))
        streak.clear()

    def tool_use(b, ep, ln):
        name = b.get("name") or "?"
        inp = b.get("input") if isinstance(b.get("input"), dict) else {"value": b.get("input")}
        S["tools"][name] += 1
        text = _tool_text(name, inp)
        info = {"name": name, "text": text, "req": state["req"], "ep": ep}
        parts = None
        for c in comp:
            if not ("*" in c["tools"] or name in c["tools"]) or (c["since"] and ep < c["since"]):
                continue
            if c["recent"] and c["recent"] & set(recent[-c["recent_n"]:]):
                continue
            if c["bg"] is not None and bool(inp.get("run_in_background")) != c["bg"]:
                continue
            if c["repeat_key"]:
                rk = (c["id"], str(inp.get(c["repeat_key"])))
                first = rk not in repeat_seen
                repeat_seen.add(rk)
                if first:
                    continue
            if c["segment"]:
                parts = parts or shell_parts(text)
                ok = any(c["pat"].match(s) for s in parts[1]) and (not c["requires"] or c["requires"].search(parts[0]))
            else:
                ok = c["pat"].search(text) and (not c["requires"] or c["requires"].search(text))
            if ok and not (c["unless"] and c["unless"].search(text)):
                info.setdefault("hits", []).append((c["id"], hit(c["id"], ep, ln, tool=name, text=snip(text, sn))))
        if name in SHELL_TOOLS or name.startswith("mcp__"):
            cmds[name + " " + snip(text, 300)] += 1
        if name == "Read":
            p = (inp.get("file_path") or "").lower().replace("\\", "/")
            key = (p, inp.get("offset"), inp.get("limit"))
            info["dup"] = read_gen.get(key) == edited[p]
            read_gen[key] = edited[p]
        elif name in EDIT_TOOLS:
            edited[(inp.get("file_path") or inp.get("notebook_path") or "").lower().replace("\\", "/")] += 1
        elif name == "Agent":
            S["agents"] += 1
            ev("subagent", ep, ln, desc=snip(inp.get("description"), 90), type=inp.get("subagent_type"),
               model=inp.get("model"), bg=inp.get("run_in_background"))
        elif name == "ScheduleWakeup":
            d = inp.get("delaySeconds")
            if isinstance(d, (int, float)) and d < T["wakeup_min_s"] and not inp.get("stop"):
                hit("short-wakeup", ep, ln, tool=name, text="delaySeconds=%s" % d)
        # R30 serial-readonly-bash: a single read-only Bash call right after another single one (exactly one
        # tool_result between, so not a parallel batch), within max_gap_s and with little thinking/text between.
        if sr_cfg:
            lt = state["tu"]
            par = bool(lt) and state["res_since"] == 0
            if par:
                lt["par"] = True
            ro = name == "Bash" and readonly_shell(inp.get("command"), sr_cfg)
            if (ro and lt and not par and not lt["par"] and lt["ro"] and state["res_since"] == 1
                    and 0 <= ep - lt["ep"] <= sr["max_gap_s"] and state["think"] <= sr["max_think_chars"]
                    and not (sr_since and ep < sr_since)):
                hit("serial-readonly-bash", ep, ln, tool=name, text=snip(text, sn))
            state["tu"] = {"ro": ro, "ep": ep, "par": par}
            state["res_since"] = 0
            state["think"] = 0
        recent.append(name)
        # pseudo tool names for unless_recent, e.g. "ask_precheck" when a shell call ran that tool (R28)
        for marker, mpat in T.get("recent_markers", {}).items():
            if re.search(mpat, text or ""):
                recent.append(marker)
        del recent[:-20]
        if b.get("id"):
            pending[b["id"]] = info

    def tool_result(b, rec, ep, ln):
        info = pending.pop(b.get("tool_use_id"), None) or {"name": "?", "text": "", "req": state["req"]}
        state["res_since"] += 1
        chars = _result_chars(b, T["image_chars"])
        S["result_chars"] += chars
        wait_s = ep - info["ep"] if info.get("ep") and ep else 0
        if info["name"] == "AskUserQuestion" and wait_s > T["survey_wait_minutes"] * 60:
            hit("long-survey-wait", info["ep"], ln, tool=info["name"],
                text="%.1f h open: %s" % (wait_s / 3600, snip(info["text"], 120)))
        pd = rec.get("permissionDecision")
        if pd is not None:
            pdv = json.dumps(pd)[:40] if not isinstance(pd, str) else pd
            S["perm"][pdv] += 1
            if re.search(r"deny|denied|reject|block", pdv, re.I):
                S["denials"] += 1
                ev("denial", ep, ln, tool=info["name"], text=snip(info["text"], sn))
        # A rule-check hit the harness or a hook refused is proof the guard held, not waste (9 Dec 2026:
        # all 7 sleep-polls and the self-settle were blocked): move it to "<id>:blocked", off the recurrence count.
        if info.get("hits") and blocked_re and blocked_re.search(_result_head(b)):
            for cid, d in info["hits"]:
                S["checks"][cid] -= 1
                if not S["checks"][cid]:
                    del S["checks"][cid]
                if info["ep"] in S["check_times"][cid]:
                    S["check_times"][cid].remove(info["ep"])
                S["checks"][cid + ":blocked"] += 1
                if d is not None:
                    d["blocked"] = True
        if b.get("is_error"):
            S["errors"] += 1
            streak.append((info["name"], info["text"], ep, ln))
        else:
            close_streak()
        tokens = chars / T["chars_per_token"]
        if info.get("dup"):
            S["dup_reads"] += 1
            S["dup_read_chars"] += chars
            taxed.append(("dup_read", tokens, info["req"],
                          ev("dup_read", ep, ln, text=snip(info["text"], sn), chars=chars)))
        if chars >= T["big_output_chars"]:
            S["big_outputs"] += 1
            S["big_chars"] += chars
            taxed.append(("big_output", tokens, info["req"],
                          ev("big_output", ep, ln, tool=info["name"], text=snip(info["text"], sn), chars=chars)))

    with open(path, "rb") as f:
        for ln, raw in enumerate(f, 1):
            if b'"type":"assistant"' not in raw and b'"type":"user"' not in raw and b'"type":"system"' not in raw:
                continue
            if len(raw) > T["max_line_bytes"]:
                m = re.search(rb'"timestamp":"([^"]+)"', raw)
                ep = ts_epoch(m.group(1).decode()) if m else None
                if ep and since <= ep <= until:
                    S["big_outputs"] += 1
                    S["big_chars"] += len(raw)
                    ev("big_output", ep, ln, tool="(record too large to parse)", text="", chars=len(raw))
                continue
            try:
                o = json.loads(raw)
            except ValueError:
                continue
            typ = o.get("type")
            ep = ts_epoch(o.get("timestamp"))
            if typ not in ("assistant", "user", "system") or ep is None or not since <= ep <= until:
                continue
            S["first"] = ep if S["first"] is None else min(S["first"], ep)
            S["last"] = ep if S["last"] is None else max(S["last"], ep)
            if typ == "system":
                if o.get("subtype") == "compact_boundary":
                    S["compactions"] += 1
                    compact_at.append(state["req"])
                    ev("compaction", ep, ln)
                continue
            msg = o.get("message") or {}
            content = msg.get("content")
            if typ == "assistant":
                mid = msg.get("id") or o.get("requestId")
                model = msg.get("model") or "?"
                if mid and mid not in seen and model != "<synthetic>":
                    seen.add(mid)
                    state["req"] += 1
                    u = msg.get("usage") or {}
                    i_, cw = u.get("input_tokens") or 0, u.get("cache_creation_input_tokens") or 0
                    cr, out = u.get("cache_read_input_tokens") or 0, u.get("output_tokens") or 0
                    cw1 = min(cw, (u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0)
                    r = rate_for(model, rates, fallback)
                    S["cost"] += i_ * r[0] + out * r[1] + (cw - cw1) * r[2] + cw1 * r[3] + cr * r[4]
                    # Cold re-wake (D38, 7 Dec 2026): a mid-session request rewriting a big context = cache had expired.
                    # cr < cw: most of the prefix was rewritten, not read (a big new tool output reads the old prefix);
                    # the first request after a compaction is expected to rewrite and does not count.
                    if (state["req"] > 1 and cw >= T.get("rewake_min_tokens", 40000) and cr < cw
                            and not (compact_at and compact_at[-1] >= state["req"] - 1)):
                        usd = (cw - cw1) * r[2] + cw1 * r[3]
                        S["rewakes"] = S.get("rewakes", 0) + 1
                        S["rewake_usd"] = S.get("rewake_usd", 0.0) + usd
                        ev("cold_rewake", ep, ln, ctx=cw, usd=round(usd, 2))
                    S["requests"] += 1
                    S["models"][model] += 1
                    if o.get("effort"):
                        S["efforts"][str(o["effort"])] += 1
                    for k, v in (("in", i_), ("cw", cw), ("cr", cr), ("out", out)):
                        S["tok"][k] += v
                    ctx = i_ + cw + cr
                    S["peak_ctx"] = max(S["peak_ctx"], ctx)
                    hard = T["ctx_subagent_hard"] if sub else T["ctx_hard"]
                    if ctx > hard and not S.get("_hard"):
                        S["_hard"] = True
                        ev("over_context", ep, ln, ctx=ctx, limit=hard)
                    elif not sub and ctx > T["ctx_handoff"] and not S.get("_soft"):
                        S["_soft"] = True
                        ev("past_handoff", ep, ln, ctx=ctx)
                    # Delegated children may run to the subagent limit; the thread is only known later (per thread).
                    if not sub and ctx > T["ctx_subagent_hard"] and not S.get("_hard_child"):
                        S["_hard_child"] = True
                        ev("over_child_hard", ep, ln, ctx=ctx, limit=T["ctx_subagent_hard"])
                for b in content if isinstance(content, list) else ():
                    if isinstance(b, dict) and b.get("type") == "tool_use":
                        tool_use(b, ep, ln)
                    elif isinstance(b, dict) and b.get("type") in ("thinking", "text"):
                        state["think"] += len(b.get("thinking") or b.get("text") or "")
                continue
            if o.get("isMeta"):
                continue
            results = [b for b in content if isinstance(b, dict) and b.get("type") == "tool_result"] \
                if isinstance(content, list) else []
            for b in results:
                tool_result(b, o, ep, ln)
            if not results:
                txt = content if isinstance(content, str) else " ".join(
                    b.get("text") or "" for b in content if isinstance(b, dict) and b.get("type") == "text") \
                    if isinstance(content, list) else ""
                if txt.startswith(tuple(T["hook_block_prefixes"])):
                    i = txt.find("What went wrong:")
                    reason = (txt[i + 16:].strip() if i >= 0 else txt).split("\n")[0]
                    S["hook_blocks"][re.sub(r"\d+", "N", reason)[:120]] += 1
                    ev("hook_block", ep, ln, text=snip(reason, sn))
                else:
                    S["prompts"] += 1
                    # user-role texts that are really agent/tool wake-ups (e.g. plan-watchdog RED, R27)
                    for uc in T.get("user_text_checks", []):
                        if re.search(uc["pattern"], txt[:600]):
                            hit(uc["id"], ep, ln, text=snip(txt, sn))
    close_streak()

    # Context tax: k extra tokens are written to the cache once and re-read by every later
    # request until the next compaction or the end of the session.
    r = rate_for(S["models"].most_common(1)[0][0] if S["models"] else "?", rates, fallback)
    for kind, k, at, e in taxed:
        later = max(0, next((c for c in compact_at if c > at), state["req"]) - at)
        usd = k * (r[3] + r[4] * later)
        S["tax"][kind] += usd
        if e is not None:
            e["tax"], e["later"] = round(usd, 3), later
    for key, n in cmds.most_common(T["events_per_kind"]):
        if n < T["repeat_min"]:
            break
        S["events"]["repeat"].append({"t": None, "line": None, "n": n, "text": snip(key, sn)})
    S.pop("_hard", None)
    S.pop("_soft", None)
    for k in ("models", "efforts", "tools", "perm", "checks", "tax", "hook_blocks"):
        S[k] = dict(S[k])
    S["events"], S["check_times"] = dict(S["events"]), dict(S["check_times"])
    return S


# ---------------------------------------------------------------- T3 database
def read_t3(cfg, since, until, T):
    db = xp(cfg["paths"]["t3_db"]).replace("\\", "/")
    con = sqlite3.connect("file:%s?mode=ro" % db, uri=True, timeout=15)
    cur = con.cursor()
    s_iso, u_iso = iso(since), iso(until)
    projects = dict(cur.execute("select project_id, title from projection_projects"))
    runs = cur.execute(
        "select run_id, thread_id, status, requested_at, json_extract(payload_json,'$.startedAt'), completed_at"
        " from orchestration_v2_projection_runs where requested_at >= ? and requested_at < ?",
        (s_iso, u_iso)).fetchall()
    maxi = cur.execute(
        "select thread_id, created_at, json_extract(payload_json,'$.creationSource'),"
        " json_extract(payload_json,'$.text') from orchestration_v2_projection_messages"
        " where role='user' and created_at >= ? and created_at < ?"
        " and json_extract(payload_json,'$.createdBy')='user'"
        " and json_extract(payload_json,'$.notification') is null order by created_at",
        (s_iso, u_iso)).fetchall()
    native = {}
    for tid, nat in cur.execute(
            "select thread_id, json_extract(payload_json,'$.nativeThreadRef.nativeId')"
            " from orchestration_v2_projection_provider_threads where updated_at >= ?", (iso(since - 86400 * 14),)):
        if nat:
            native[nat] = tid
    ids = sorted({r[1] for r in runs} | {m[0] for m in maxi} | set(native.values()))
    threads = {}
    for i in range(0, len(ids), 400):
        chunk = ids[i:i + 400]
        for tid, pid, title, created, payload in cur.execute(
                "select thread_id, project_id, title, created_at, payload_json from orchestration_v2_projection_threads"
                " where thread_id in (%s)" % ",".join("?" * len(chunk)), chunk):
            try:
                ms = (json.loads(payload or "{}").get("modelSelection") or {})
            except ValueError:
                ms = {}
            eff = next((o.get("value") for o in ms.get("options") or [] if o.get("id") == "effort"), None)
            threads[tid] = {"title": title or "", "project": projects.get(pid, pid), "created": ts_epoch(created),
                            "model": ms.get("model"), "effort": eff}
    # Delegated child threads (T3 subagents). Failed runs carry no reason in the DB: the scan
    # classifies turn-end hook blocks from the transcripts instead.
    children = {r[0] for r in cur.execute(
        "select distinct child_thread_id from orchestration_v2_projection_subagents where child_thread_id is not null")}
    usage = cur.execute(
        "select recorded_at, window_label, used_percent, resets_at from usage_limit_history"
        " where provider='claudeAgent' and recorded_at >= ? and recorded_at < ? order by recorded_at",
        (s_iso, u_iso)).fetchall()
    con.close()
    return projects, runs, maxi, native, threads, children, usage


# ---------------------------------------------------------------- shared state + ledger
def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def complaint_score(text, markers):
    t = text.lower()
    hits = [p for p in markers["strong"] if re.search(p, t)]
    weak = [p for p in markers["weak"] if re.search(p, t)]
    return 2 * len(hits) + len(weak), [re.sub(r"\\b|\\", "", p) for p in hits + weak]


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--days", type=float)
    ap.add_argument("--until")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--out")
    ap.add_argument("--no-history", action="store_true")
    ap.add_argument("--limit-files", type=int)
    ap.add_argument("--since", help="window start (ISO, UTC with Z or local); overrides --days")
    ap.add_argument("--kind", default="weekly",
                    help="metrics.jsonl tag, e.g. midweek; the digest compares only with the last line of the same kind")
    a = ap.parse_args()
    cfg = load_cfg()
    T, P = cfg["thresholds"], cfg["paths"]
    until = ts_epoch(a.until) if a.until else time.time()
    if a.until and "+" not in a.until and not a.until.endswith("Z"):
        until = datetime.fromisoformat(a.until).timestamp()
    since = until - (a.days or cfg["days"]) * 86400
    if a.since:
        since = ts_epoch(a.since) if ("+" in a.since or a.since.endswith("Z")) \
            else datetime.fromisoformat(a.since).timestamp()
    t0 = time.time()

    files = []
    for root, _dirs, names in os.walk(xp(P["claude_projects"])):
        for n in names:
            if n.endswith(".jsonl"):
                p = os.path.join(root, n)
                st = os.stat(p)
                if st.st_mtime >= since:
                    files.append((st.st_size, p))
    files.sort(reverse=True)
    if a.limit_files:
        files = files[: a.limit_files]
    codex_files = 0
    for root, _dirs, names in os.walk(xp(P["codex_sessions"])):
        codex_files += sum(1 for n in names if os.path.getmtime(os.path.join(root, n)) >= since)

    rates = load_rates(cfg)
    jobs = [(p, since, until, T, cfg["checks"], rates, cfg["fallback_usd_per_mtok"]) for _s, p in files]
    sessions = []
    with ProcessPoolExecutor(max_workers=max(1, a.workers)) as ex:
        for S in ex.map(scan_file, jobs, chunksize=4):
            if S["first"] is not None:
                sessions.append(S)
    t_scan = time.time() - t0

    projects, runs, maxi, native, threads, children, usage = read_t3(cfg, since, until, T)

    # ---- per thread
    def thread_of(S):
        sid = S["parent"] if S["subagent"] else S["session"]
        return native.get(sid) or "session:" + sid

    TH = defaultdict(lambda: {"cost": 0.0, "sessions": 0, "subagent_sessions": 0, "requests": 0, "peak_ctx": 0,
                              "compactions": 0, "tax": 0.0, "dup_reads": 0, "big_outputs": 0, "errors": 0,
                              "denials": 0, "checks": Counter(), "agents": 0, "runs": Counter(), "busy_s": 0.0,
                              "queue_s": 0.0, "long_runs": 0, "maxi_msgs": 0, "complaints": 0, "hook_blocks": 0,
                              "files": []})
    child_mark = T.get("child_thread_marker")
    for S in sessions:
        tid = thread_of(S)
        if not S["subagent"]:
            # Delegated children ignore the 150k nudge and hand off at the subagent limit (AGENTS Threads, 26 Nov).
            over_child = S["events"].pop("over_child_hard", [])
            if child_mark and child_mark in tid:
                S["events"].pop("past_handoff", None)
                S["events"].pop("over_context", None)
                if over_child:
                    S["events"]["over_context"] = over_child
        th = TH[tid]
        th["cost"] += S["cost"]
        th["sessions"] += 1
        th["subagent_sessions"] += S["subagent"]
        th["requests"] += S["requests"]
        th["peak_ctx"] = max(th["peak_ctx"], S["peak_ctx"] if not S["subagent"] else 0)
        th["compactions"] += S["compactions"]
        th["tax"] += sum(S["tax"].values())
        for k in ("dup_reads", "big_outputs", "errors", "denials", "agents"):
            th[k] += S[k]
        th["checks"].update(S["checks"])
        th["hook_blocks"] += sum(S["hook_blocks"].values())
        if not S["subagent"]:
            th["files"].append(S["file"])
    run_status = Counter()
    long_runs, queued, idle_stalls, pending = [], [], [], []
    spans = defaultdict(list)
    for run_id, tid, status, req_at, start_at, done_at in runs:
        if ts_epoch(start_at):
            spans[tid].append((run_id, ts_epoch(start_at), ts_epoch(done_at)))
    for run_id, tid, status, req_at, start_at, done_at in runs:
        th = TH[tid]
        th["runs"][status] += 1
        run_status[status] += 1
        r0, s0, d0 = ts_epoch(req_at), ts_epoch(start_at), ts_epoch(done_at)
        if s0 and d0:
            th["busy_s"] += d0 - s0
            if d0 - s0 > T["long_run_hours"] * 3600:
                th["long_runs"] += 1
                long_runs.append((d0 - s0, tid, s0))
        if r0 and s0 and s0 - r0 > T["queue_wait_minutes"] * 60:
            pending.append((s0 - r0, tid, r0, s0, run_id))
    # Weekly review R22 (D258, 10 Dec 2026): 'queued' mixed real queueing (waiting behind the thread's own running
    # turn) with messages that sat in an IDLE thread (no run of it overlapped the wait): 3,126 of 3,199 h were two
    # stalled watchdogs. Idle-thread waits are now a separate 'idle_stalls' list (delivery stalls, T3 next features).
    for wait, tid, r0, s0, run_id in pending:
        busy = any(o_s < s0 and (o_d or s0) > r0 for o_id, o_s, o_d in spans.get(tid, ()) if o_id != run_id)
        if busy:
            TH[tid]["queue_s"] += wait
            queued.append((wait, tid, r0))
        else:
            idle_stalls.append((wait, tid, r0))
    complaints = []
    for tid, created, src, text in maxi:
        th = TH[tid]
        th["maxi_msgs"] += 1
        score, marks = complaint_score(text or "", cfg["complaint_markers"])
        if score >= 2:
            th["complaints"] += 1
            complaints.append({"thread": tid, "t": ts_epoch(created), "src": src, "score": score,
                               "marks": marks, "text": snip(text, 600)})

    def title(tid):
        return threads.get(tid, {}).get("title") or tid[:60]

    def ws(tid):
        t = title(tid)
        return t.split(":")[0].strip()[:40] if ":" in t else "(untitled) " + t[:30]

    # ---- totals
    tot = {"threads": len([t for t, v in TH.items() if not t.startswith("session:") and v["sessions"]]),
           "threads_active": len([t for t in TH if not t.startswith("session:")]), "sessions": len(sessions),
           "subagent_sessions": sum(S["subagent"] for S in sessions),
           "cost_usd": round(sum(S["cost"] for S in sessions), 2),
           "tokens": {k: sum(S["tok"][k] for S in sessions) for k in ("in", "cw", "cr", "out")},
           "requests": sum(S["requests"] for S in sessions), "maxi_msgs": len(maxi), "complaints": len(complaints),
           "runs": dict(run_status), "codex_files_not_scanned": codex_files}
    waste = {"tax_big_output_usd": round(sum(S["tax"].get("big_output", 0) for S in sessions), 2),
             "tax_dup_read_usd": round(sum(S["tax"].get("dup_read", 0) for S in sessions), 2),
             "big_outputs": sum(S["big_outputs"] for S in sessions),
             "dup_reads": sum(S["dup_reads"] for S in sessions),
             "cold_rewakes": sum(S.get("rewakes", 0) for S in sessions),
             "cold_rewake_usd": round(sum(S.get("rewake_usd", 0.0) for S in sessions), 2),
             "error_streaks": sum(len(S["events"].get("error_streak", [])) for S in sessions),
             "denials": sum(S["denials"] for S in sessions),
             "repeat_cmds": sum(len(S["events"].get("repeat", [])) for S in sessions),
             "sessions_past_handoff": sum(1 for S in sessions if S["events"].get("past_handoff")),
             "sessions_over_hard": sum(1 for S in sessions if S["events"].get("over_context")),
             "compactions": sum(S["compactions"] for S in sessions),
             "long_runs": len(long_runs), "queue_wait_h": round(sum(q[0] for q in queued) / 3600, 1),
             "idle_stalls": len(idle_stalls), "idle_stall_h": round(sum(q[0] for q in idle_stalls) / 3600, 1)}
    checks = Counter()
    for S in sessions:
        checks.update(S["checks"])
    by_model, by_ws, by_project = Counter(), Counter(), Counter()
    for S in sessions:
        for m, n in S["models"].items():
            by_model[m] += S["cost"] * n / max(1, S["requests"])
        tid = thread_of(S)
        by_ws[ws(tid)] += S["cost"]
        by_project[threads.get(tid, {}).get("project", "?")] += S["cost"]
    hb = {"top_level": 0, "children": 0, "reasons": Counter(), "by_ws": Counter()}
    for S in sessions:
        n = sum(S["hook_blocks"].values())
        if n:
            tid = thread_of(S)
            hb["children" if S["subagent"] or tid in children else "top_level"] += n
            hb["reasons"].update(S["hook_blocks"])
            hb["by_ws"][ws(tid)] += n
    usage_series = defaultdict(list)
    for rec_at, label, pct, resets in usage:
        usage_series[(label or "").encode("ascii", "replace").decode()].append((ts_epoch(rec_at), pct, resets))

    # ---- ledger recurrence
    rdir = xp(P["reviews_dir"])
    ledger = load_json(os.path.join(rdir, "ledger.json"), {"items": []})
    rec = []
    for it in ledger.get("items", []):
        if not it.get("checks"):
            continue
        fixed = ts_epoch(it.get("fixed_at")) if it.get("fixed_at") else None
        n = sum(1 for S in sessions for c in it["checks"] for t in S["check_times"].get(c, []) if not fixed or t >= fixed)
        rec.append({"id": it.get("id"), "title": it.get("title"), "status": it.get("status"),
                    "fixed_at": it.get("fixed_at"), "hits_since_fix": n})

    # ---- decisions + board in window
    sd = xp(P["state_dir"])
    since_local = bt(since, "%Y-%m-%d %H:%M")
    decisions = [d for d in load_json(os.path.join(sd, "decisions.json"), {}).get("items", [])
                 if str(d.get("when") or "") >= since_local]
    causes = [n for n in load_json(os.path.join(sd, "board.json"), {}).get("notes", [])
              if (n.get("at") or 0) >= since and re.search(r"\bcause\b", n.get("text") or "", re.I)]

    # ---- design guide score (D56): decisions notes "mockup=<file> round=<n> kind=<a,b>"; G3 guard lines
    mk = {}
    for d in decisions:
        note = d.get("note") or ""
        m = re.search(r"\bmockup=(\S+)", note)
        if not m:
            continue
        r, k = re.search(r"\bround=(\d+)", note), re.search(r"\bkind=([\w,|]+)", note)
        e = mk.setdefault(m.group(1), {})
        e.setdefault(int(r.group(1)) if r else 0, set()).update(re.split(r"[,|]", k.group(1).lower()) if k else ())
    mockups = {"linked": len(mk),
               "first_try_style_clean": sum(1 for e in mk.values() if "style" not in e[min(e)]),
               "style_rounds": sum(1 for e in mk.values() for ks in e.values() if "style" in ks),
               "rounds_to_approval": sorted(min(n for n, ks in e.items() if "approved" in ks)
                                            for e in mk.values() if any("approved" in ks for ks in e.values()))}
    guards_missing = []
    for g in cfg.get("file_guards", []):
        try:
            with open(xp(g["file"]), encoding="utf-8") as f:
                found = re.search(g["pattern"], f.read())
        except OSError:
            found = None
        if not found:
            guards_missing.append(g)

    # ---- write
    day = bt(until, "%Y-%m-%d")
    out = xp(a.out) if a.out else os.path.join(xp(P["out_dir"]), day)
    os.makedirs(out, exist_ok=True)
    thread_rows = []
    for tid, th in TH.items():
        info = threads.get(tid, {})
        thread_rows.append({"thread": tid, "title": title(tid), "ws": ws(tid), "project": info.get("project"),
                            "model": info.get("model"), "effort": info.get("effort"),
                            **{k: (dict(v) if isinstance(v, Counter) else v) for k, v in th.items()}})
    thread_rows.sort(key=lambda r: -r["cost"])
    # Role checks (deep review 10 Dec, R25/R26): threads by title/workstream (+ model, delegated-only) whose cost
    # shows a wrong model for the role or a review split into successor/part-N sessions. Config: role_checks.
    role = {}
    for rc in cfg.get("role_checks", []):
        rx_t = re.compile(rc["title_regex"], re.I)
        rx_m = re.compile(rc["model_regex"], re.I) if rc.get("model_regex") else None
        hits = [r for r in thread_rows if rx_t.search(f"{r['title'] or ''} | {r['ws'] or ''}")
                and (rx_m is None or rx_m.search(r["model"] or ""))
                and (not rc.get("delegated_only") or r["thread"].startswith("thread:delegated-task"))]
        role[rc["id"]] = {"threads": len(hits), "usd": round(sum(r["cost"] for r in hits), 2),
                          "top": [(r["thread"], round(r["cost"], 2)) for r in hits[:3]]}
    waste["role_checks"] = {k: {"threads": v["threads"], "usd": v["usd"]} for k, v in role.items()}
    prev = None
    hist_path = os.path.join(rdir, "metrics.jsonl")
    if os.path.exists(hist_path):
        with open(hist_path, encoding="utf-8") as f:
            same = [m for m in (json.loads(ln) for ln in f if ln.strip()) if m.get("kind", "weekly") == a.kind]
        prev = same[-1] if same else None
    metrics = {"run_at": iso(time.time()), "kind": a.kind, "since": iso(since), "until": iso(until), **tot, "waste": waste,
               "checks": dict(checks), "by_model_usd": {k: round(v, 2) for k, v in by_model.most_common()},
               "hook_blocks": {"top_level": hb["top_level"], "children": hb["children"]},
               "usage": {k: [v[0][1], v[-1][1]] for k, v in usage_series.items() if v},
               "mockups": mockups, "guards_missing": [g["file"] for g in guards_missing]}
    with open(os.path.join(out, "scan.json"), "w", encoding="utf-8") as f:
        json.dump({"metrics": metrics, "threads": thread_rows, "complaints": complaints,
                   "sessions": [{k: v for k, v in S.items() if k != "check_times"} for S in sessions],
                   "long_runs": long_runs, "queued": queued, "idle_stalls": idle_stalls,
                   "hook_blocks": {k: (dict(v) if isinstance(v, Counter) else v) for k, v in hb.items()},
                   "ledger_recurrence": rec, "decisions": decisions, "causes": causes}, f, ensure_ascii=False)
    if not a.no_history:
        os.makedirs(rdir, exist_ok=True)
        with open(hist_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(metrics, ensure_ascii=False) + "\n")

    # ---- digest (what the review agent reads)
    D = []
    w = D.append
    w("# Thread review scan: %s to %s (Berlin)\n" % (bt(since), bt(until)))
    dl = lambda k, v: ("" if not prev or not isinstance(prev.get(k), (int, float)) else
                       " (last scan %s)" % prev.get(k))
    w("- Cost at API prices: **$%.0f**%s over %d sessions (%d subagent), %d threads with sessions "
      "(%d active incl. runs/messages only), %d requests." % (
        tot["cost_usd"], dl("cost_usd", 0), tot["sessions"], tot["subagent_sessions"], tot["threads"],
        tot["threads_active"], tot["requests"]))
    w("- Models by cost: " + ", ".join("%s $%.0f" % (m, v) for m, v in by_model.most_common(6)))
    w("- Workstreams by cost: " + ", ".join("%s $%.0f" % (m, v) for m, v in by_ws.most_common(12)))
    w("- Projects by cost: " + ", ".join("%s $%.0f" % (m, v) for m, v in by_project.most_common(6)))
    w("- T3 runs: " + ", ".join("%s %d" % kv for kv in run_status.most_common()) +
      "; long runs >%dh: %d; queue waits >%d min: %d (%.1f h); idle-thread stalls: %d (%.1f h)" % (
          T["long_run_hours"], len(long_runs), T["queue_wait_minutes"], len(queued), waste["queue_wait_h"],
          len(idle_stalls), waste["idle_stall_h"]))
    w("- Turn-end hook blocks (most failed runs): %d top-level, %d in delegated children; top reasons: %s" % (
        hb["top_level"], hb["children"], "; ".join("%dx %s" % (n, r) for r, n in hb["reasons"].most_common(3))))
    w("- Usage (weekly %, first->last in window): " + "; ".join(
        "%s %s->%s (resets %s)" % (k, v[0][1], v[-1][1], bt(ts_epoch(v[-1][2]))) for k, v in usage_series.items() if v))
    w("- Maxi typed %d messages; %d look like corrections/complaints." % (len(maxi), len(complaints)))
    w("- Mockups (D56 score from decisions notes): %d shown, %d needed no style fix on the first try (target: all), "
      "%d style rounds, approved at rounds %s.%s" % (
          mockups["linked"], mockups["first_try_style_clean"], mockups["style_rounds"],
          mockups["rounds_to_approval"] or "-", "".join(" GUARD MISSING: %s (%s)." % (g["file"], g["why"])
                                                        for g in guards_missing)))
    w("- Waste signals: context tax big outputs $%.0f, re-reads $%.0f (%d re-reads), %d big outputs, %d error "
      "streaks, %d denials, %d repeated-command groups, %d sessions past 150k, %d over the hard limit, %d compactions." % (
          waste["tax_big_output_usd"], waste["tax_dup_read_usd"], waste["dup_reads"], waste["big_outputs"],
          waste["error_streaks"], waste["denials"], waste["repeat_cmds"], waste["sessions_past_handoff"],
          waste["sessions_over_hard"], waste["compactions"]))
    w("- Scan: %d transcript files in %.0f s; Codex files not scanned: %d. Full data: %s\n" % (
        len(files), t_scan, codex_files, os.path.join(out, "scan.json")))

    w("## Top threads by cost\n")
    w("| # | thread | model/effort | $ | peak ctx | req | runs ok/fail/cancel | busy h | Maxi msgs/complaints | waste flags |")
    w("|---|---|---|---|---|---|---|---|---|---|")
    for i, r in enumerate(thread_rows[:25], 1):
        flags = []
        if r["tax"] >= 1:
            flags.append("tax $%.0f" % r["tax"])
        if r["dup_reads"]:
            flags.append("%d re-reads" % r["dup_reads"])
        if r["compactions"]:
            flags.append("%d compactions" % r["compactions"])
        if r["agents"]:
            flags.append("%d subagents" % r["agents"])
        flags += ["%s %d" % kv for kv in Counter(r["checks"]).most_common(3)]
        rn = r["runs"]
        w("| %d | %s `%s` | %s/%s | %.0f | %dk | %d | %d/%d/%d | %.1f | %d/%d | %s |" % (
            i, snip(r["title"], 60), r["thread"][:44], (r["model"] or "?").replace("claude-", ""), r["effort"] or "?",
            r["cost"], r["peak_ctx"] // 1000, r["requests"], rn.get("completed", 0), rn.get("failed", 0),
            rn.get("cancelled", 0), r["busy_s"] / 3600, r["maxi_msgs"], r["complaints"], "; ".join(flags)))

    w("\n## Maxi's corrections and complaints (score = marker weight)\n")
    for c in sorted(complaints, key=lambda c: (-c["score"], c["t"] or 0))[:70]:
        w("- **%d** %s [%s] `%s`: %s" % (c["score"], bt(c["t"]), snip(title(c["thread"]), 50), c["thread"][:44], c["text"]))
    if len(complaints) > 70:
        w("- ... %d more in scan.json" % (len(complaints) - 70))

    def top_events(kind, key, n=12, fmt=None):
        evs = []
        for S in sessions:
            for e in S["events"].get(kind, []):
                evs.append((e.get(key) or 0, S, e))
        evs.sort(key=lambda x: -x[0])
        for _v, S, e in evs[:n]:
            w("- " + (fmt(S, e) if fmt else snip(e, 200)) + " | %s `%s` L%s" % (
                snip(title(thread_of(S)), 40), S["session"][:8] + ("/sub" if S["subagent"] else ""), e.get("line")))
        return len(evs)

    w("\n## Biggest tool outputs (context tax = cache write + every later re-read)\n")
    top_events("big_output", "tax", 15, lambda S, e: "$%.2f tax, %dk chars, %s re-reads: %s `%s`" % (
        e.get("tax", 0), e["chars"] // 1000, e.get("later", "?"), e.get("tool"), e.get("text")))
    w("\n## Cold re-wakes (mid-session context rewrite >= %dk: cache expired before the thread was woken; D38)\n"
      % (T.get("rewake_min_tokens", 40000) // 1000))
    top_events("cold_rewake", "usd", 12, lambda S, e: "$%.2f, %dk rewritten at %s" % (e.get("usd", 0), e["ctx"] // 1000, bt(e["t"])))
    w("\n## Re-reads of the same file range\n")
    top_events("dup_read", "tax", 10, lambda S, e: "$%.2f, %dk chars: %s" % (e.get("tax", 0), e["chars"] // 1000, e.get("text")))
    w("\n## Repeated commands (polling, retry loops)\n")
    top_events("repeat", "n", 15, lambda S, e: "%dx %s" % (e["n"], e["text"]))
    w("\n## Error streaks (%d+ failed tool calls in a row)\n" % T["error_streak_min"])
    top_events("error_streak", "n", 12, lambda S, e: "%d errors from %s: %s" % (e["n"], e["tool"], e["text"]))
    w("\n## Permission denials\n")
    top_events("denial", "t", 10, lambda S, e: "%s %s: %s" % (bt(e["t"]), e["tool"], e["text"]))
    w("\n## Context limits and compactions\n")
    top_events("over_context", "ctx", 10, lambda S, e: "over hard limit: %dk > %dk at %s" % (
        e["ctx"] // 1000, e["limit"] // 1000, bt(e["t"])))
    top_events("past_handoff", "ctx", 10, lambda S, e: "past 150k handoff point: %dk at %s" % (e["ctx"] // 1000, bt(e["t"])))
    w("\n## Subagents spawned (Agent tool)\n")
    top_events("subagent", "t", 15, lambda S, e: "%s type=%s model=%s bg=%s: %s" % (
        bt(e["t"]), e.get("type"), e.get("model"), e.get("bg"), e.get("desc")))
    w("\n## Long T3 runs and queue waits\n")
    for d, tid, s0 in sorted(long_runs, reverse=True)[:10]:
        w("- run %.1f h from %s: %s `%s`" % (d / 3600, bt(s0), snip(title(tid), 60), tid[:44]))
    for d, tid, r0 in sorted(queued, reverse=True)[:8]:
        w("- queued %.0f min from %s: %s `%s`" % (d / 60, bt(r0), snip(title(tid), 60), tid[:44]))
    for d, tid, r0 in sorted(idle_stalls, reverse=True)[:8]:
        w("- idle-thread stall %.0f min from %s (message waited, thread ran nothing): %s `%s`" % (
            d / 60, bt(r0), snip(title(tid), 60), tid[:44]))
    w("\n## Turn-end hook blocks by reason and workstream\n")
    for reason, n in hb["reasons"].most_common(8):
        w("- %dx %s" % (n, reason))
    w("- by workstream: " + ", ".join("%s %d" % kv for kv in hb["by_ws"].most_common(10)))
    top_events("hook_block", "t", 8, lambda S, e: "%s: %s" % (bt(e["t"]), e.get("text")))

    w("\n## Rule checks (hits this window)\n")
    why = {c["id"]: c["why"] for c in cfg["checks"]}
    why["short-wakeup"] = "ScheduleWakeup under %ds = polling" % T["wakeup_min_s"]
    why["long-survey-wait"] = ("survey open over %d min: the turn stays running and holds T3 safe updates"
                               % T["survey_wait_minutes"])
    for cid, n in checks.most_common():
        if cid.endswith(":blocked"):
            w("### %s: %d (refused by the harness or a hook: the guard held; samples under the base check)" % (cid, n))
            continue
        w("### %s: %d (%s)" % (cid, n, why.get(cid, "")))
        top_events("check:" + cid, "t", 6, lambda S, e: "%s %s%s: %s" % (
            bt(e["t"]), "[blocked] " if e.get("blocked") else "", e.get("tool"), e.get("text")))

    w("\n## Ledger: did past fixes hold?\n")
    if not rec:
        w("- (no ledger items with checks yet)")
    for r in rec:
        w("- %s %s [%s, fixed %s]: %d hits since fix%s" % (
            r["id"], r["title"], r["status"], r.get("fixed_at"), r["hits_since_fix"],
            "  <-- RECURRED" if r["hits_since_fix"] and r["status"] == "fixed" else ""))

    w("\n## Maxi's decisions recorded this window (decisions.py)\n")
    for d in decisions:
        w("- D%s %s [%s] %s: %s" % (d.get("id"), d.get("when"), d.get("ws"), d.get("about"), snip(d.get("said"), 300)))
    w("\n## Board posts naming a cause this window (already handled? check the ledger)\n")
    for n in causes[-40:]:
        w("- #%s %s %s: %s" % (n.get("id"), bt(n.get("at")), n.get("from"), snip(n.get("text"), 320)))
    with open(os.path.join(out, "digest.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(D) + "\n")
    print("scan ok: %d files, %d sessions, $%.0f, %d Maxi msgs (%d complaints), %.0f s -> %s" % (
        len(files), len(sessions), tot["cost_usd"], len(maxi), len(complaints), time.time() - t0, out))


if __name__ == "__main__":
    main()
