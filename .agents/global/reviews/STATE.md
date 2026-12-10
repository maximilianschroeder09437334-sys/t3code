# Weekly review STATE

Workstream: `Weekly review` (Maxi D21, 7 Dec 2026 08:42). Goal: a weekly check-in that analyses the
last 7 days of threads for wrong, stupid or wasteful (time/usage) behaviour, finds the root cause
and fixes it in the right layer so things actually improve. Maxi D22 (~08:53): "get everything
checked in and then fire up the first round too". Checklist #196. No staging folder used.
Notion log: skipped (project-log covers Pipeline and T3 Code only; this is guidance work).

## Done
- Thread 7bfdbb41 (7 Dec): D21 recorded; tools/berlin_time.py; tools/thread_review.py + .json (commit 109cdff).
- Thread mcp:launch:2000dad0 (7 Dec 08:54-09:07): digest `%%` nit fixed; thread count split into
  "with sessions" vs "active"; R1 fixed in global AGENTS.md (time rule names berlin_time.py);
  reviews/ledger.json with R1 (fix_commit still empty: fill with the handoff commit SHA);
  BUILT.md entry "Weekly thread review" (status "being set up" until the scheduled task exists);
  full 7-day scan run once (4 s): `.../git/workflow/weekly-review/2026-12-07/{scan.json,digest.md}`.

- Thread mcp:launch:91857236 (7 Dec 09:07-09:22): paused 09:09-09:12 for the T3 .39 update (Maxi).
  Skill `skills/weekly-thread-review/SKILL.md` written + Claude junction `~/.claude/skills/weekly-thread-review`.
  Scanner: checks got `match: segment` (heredoc bodies dropped, quotes blanked, match at command start),
  `requires`, `since` (rule date), `unless_recent`; survey-without-link moved into config; complaint words
  Maxi also uses in plain orders (never, again, why, waste...) now weak; failed-run "initial" reasons replaced
  by transcript hook-block classification (top-level vs delegated child via subagents table). Smoke test
  39/39 (scratch, not kept). Rescan 09:20 (8 s); metrics.jsonl now holds only this scan's line.
  Ledger R1 fix_commit = 69eca67. Mistake: the scan used `compute_claim.py claim`, which bypasses the
  queue, in the same minute a Pipeline 4K equality leg claimed; skill now says `try --kind cpu`.

- Thread mcp:launch:406eac3c (7 Dec 09:23-09:31, handed off at 150k): precision check done (5+ samples per check):
  sleep-poll 336 = 165 background until-loops (approved wait pattern) + 31 background timers + 136 foreground
  sleeps + 4 foreground loops -> check now counts foreground only (`background: false`, new scanner field).
  destructive-git 10 = 8 lease-guarded pushes (3 to Pipeline main 4 Dec, verified fast-forward) + 2 `git clean`
  in staging worktrees -> pattern now skips `--force-with-lease`. flowlite-kill 9: `requires` matched FlowLite
  folder paths (false) -> fixed + since = 1 Dec 16:53 (rule commit 9402402); real kills: 2 Dec 01:01 a9dba2c4
  (taskkill + "FlowLite gone" check) and 2 Dec 20:11 c7dc5a5d (FlowLite dev thread stopping its old exe after
  mic/CPU idle checks); none after 2 Dec. tz-berlin-broken 141, background-agent 16, heavy-without-fast 41
  (single-file pytest/vitest by Pipeline builders, rule 1 day old), skip-hooks 4 are real. visible-window 4:
  2 real (python.exe via Start-Process, 1 Dec), 2 intended StatusOverlay GUI restarts.
  skip-hooks cause (T3 next features 4-5 Dec): VITE+ pre-commit failed on a lint error outside the change
  (packages/shared/src/upstreamUpdatePrompt.ts:36), a WIP-preserve commit, a merge after manual checks.
  background-agent cause: T3 says Agent with run_in_background:false, the Claude Agent tool defaults to background.
  Scheduled task `scheduled-task:8bcb7377-04e5-4e5a-9acc-f94d937aed42` "Weekly review": Mon 09:00, next run
  2026-12-14T08:00Z = Mon 14 Dec 09:00 Berlin, bound to mcp:launch:406eac3c, fresh session. BUILT.md -> active.
  F8 usage.py: shared cache (180 s, ~/.codex/state/usage-cache.json via _state.py lock + atomic save), stale
  fallback up to 30 min on HTTP/network errors, --fresh / --max-age, a `source:` line. Offline tests pass
  (fresh cache, stale fallback, JSON stdout, too-old cache = error exit). Live fetch+save NOT proven yet: the
  endpoint answered HTTP 429 at 09:28.
  Lesson: backslashes in Bash heredocs sent from tool calls were halved (regex word boundaries became
  backspace characters in thread_review.json; repaired) -> write regex-bearing scripts with the Write tool.

- Thread mcp:launch:bf5a45b6 (7 Dec 09:33-09:50, handed off at 150k): rescan 09:33 (3 s, via `try`): sleep-poll 140,
  tz-berlin-broken 141, heavy-without-fast 42, task-status-poll 17, background-agent 16, flowlite-kill 5,
  skip-hooks 4, visible-window 4, destructive-git 2, survey-without-link 1; $3323; hook blocks 56 top + 149 children;
  metrics.jsonl = this line only. usage.py: after HTTP 429 all callers pause (Retry-After, min 60 s, default 300 s,
  `blocked_until` in the cache file); fallback = T3's own usage log (statev2.sqlite usage_limit_history, read-only;
  logs changes only); one-line error, no traceback. Tested live 09:35: 429 -> T3 log fallback, 2nd call skipped.
  Usage then: weekly 72% (T3 log 08:59), Maxi's planned reset Tue 8 Dec 09:00, headroom 2.01 -> full review.
  F2 measured (script scratch f2_hook_cost.py, not kept): rewrite turns cost $2.49 top + $8.48 children per week;
  blocked replies median 354 words (p90 637); 112 of 149 child briefs ask short AND 99 ask evidence; T3 .39
  turn_end payload = threadId, runId, providerTurnId, finalText, firstNextStepOwner, unfinishedWork,
  handoffThreads (no isHookContinuation -> v11 warn-on-rewrite branch is dead; 3 rewrites >300, all 1 Dec 18:50);
  8 "An active hook failed" (1 Dec 21:40-23:59 x3, 5 Dec x3, 6 Dec 03:49 x2): cause not proven, server logs rotated.
  Child thread ids start `thread:delegated-task:` or `thread:subagent:`. Draft hook v12 created INACTIVE:
  id 95a64c25-6f3a-4e24-a9e4-982e30e46354, sha256 ae23c6b28744f14c0a70ca4d089676bfb9a20d741648f459c5c2b2f61b547477
  (v11 + 2 lines: children allow). Tests: child 365 words allow; mcp:launch 365 words block; child null allow.
  Ledger R2 (fixed d5c416b), R3 (usage, partly), R4 (hook draft, waits on Maxi) added.

## Done by owner mcp:launch:651e0e93 (Mon 7 Dec 09:43-~10:00 Berlin)
- usage.py: live endpoint still HTTP 429 at 09:43; fallback (T3 usage log) works. Weekly 73%, headroom 1.95.
- F3 -> R5, board #816 to T3 next features. Held queue: no case since the ~6 Dec 15:25 flush (the 4 later
  waits >30 min queued behind running turns: 423f0a9c behind a 44-min turn, 9664c821 behind the 6.2 h survey).
  Skip-hooks cause already fixed by T3 f850d249af (5 Dec 17:39; knip unused exports). Background Agent: 24 of
  63 Agent calls ran in the background (16 explicit, 8 omitted; 16 web-fetch).
- F4 -> R6, board #817 to Agent rules fix: $24.57/week per 1k always-loaded tokens; AGENTS.md ~$166/week,
  MEMORY.md ~$48/week (65% of requests), skills ~$36/week; ~$60/week trimmable. No survey question needed.
- F6 -> R7: all 3 runs >3 h were open surveys (6.2 h, 3.7 h, 3.3 h); 17 surveys >30 min = 26.6 h, 3 at night
  7.7 h. New scanner check `long-survey-wait` (threshold survey_wait_minutes 30), tested on 2 sessions
  (6.2 h + 3.3 h found). Board #818 to T3 next features (safe update vs survey-only threads).
- F7 -> R8 fixed: board.py post prints a note when the target owner is missing, waits on Maxi's survey or is
  idle (read-only T3 DB, env T3_STATE_DB). Tested 6 cases on a scratch board.
- Lesson: a Bash heredoc halved `\\\n` and broke thread_review.py line 242 for a few minutes (fixed with
  Edit, py_compile OK). Code edits go through Write/Edit only.

## Done by owner mcp:launch:c0e19ca6 (Mon 7 Dec 09:54- Berlin)
- usage.py live path proven 09:55: first call `source: live`, second `source: cache, 0 s old` -> R3 fixed
  (fixed_at = a75b959, 08:42:10Z).
- Skill weekly-thread-review (source C:/Users/maximilian/.codex/skills/weekly-thread-review; the
  ~/.claude/skills entry is a symlink): step 5 now = rebind the scheduled task + final owner snoozes (not
  settle); round-1 Lessons line extended (heredoc broke code -> Write/Edit only; read samples first; an open
  survey holds the turn and T3 updates).
- Ledger: R7 + R8 fix_commit f5ec0d9 (08:53:23Z); R8 fixed; R7 "check added; T3 fix handed over (#818)".
- Report: Desktop/EDITING/highlight editing pipeline app/git/workflow/weekly-review/2026-12-07/
  weekly-review-2026-12-07.html; mockup_check PASS at 390/820/1280 px; own headless screenshots checked
  (never shown). metrics.jsonl has 1 line, so the page says the trend starts 14 Dec.

- 2775d61 pushed (ledger, skill, STATE). Board #822 `--to all` (one line per cause and fix).
- Survey 10:03: Maxi chose "Switch v12 on, v11 off (Recommended)" (D29). Then chat 10:06: "can you just do
  it? We have too many hooks" (D30), and 10:08: "Change the rule to allow hook changes with explicit
  approval" (D31). Rule changed: global AGENTS.md "Hooks:" pointer + skill t3-hook-authoring step 4 (agent
  applies an explicitly approved hook change through T3 itself: tool or the Settings screen's server call,
  never a hand edit of T3's hook files; Maxi switches only where T3 offers no path).
- Hook state 10:05 (read-only, ~/.t3/userdata/hooks/all-projects.json): v11 0faaf343 status active, enabled
  True, sha fd7082d0...; v12 95a64c25 status draft, enabled False, stored script sha256 = ae23c6b2... (match).
  T3's hook tools cannot enable/disable (t3_hook_draft: "Agents cannot approve, enable, disable or replace
  active hooks").
- Handed off at the 150k notice (10:10) to a successor; scan check not run (queue busy with Pipeline q12).

## Open (in order)
1. Apply D29/D30/D31 now: switch v12 95a64c25 on and v11 0faaf343 off through T3 itself. Find the server
   call the Settings > Hooks and safeguards screen uses (narrow read-only search in the installed T3 first);
   apply exactly that change; never hand-edit the hooks JSON. Verify read-only: v12 status active, enabled
   True, scriptSha256 ae23c6b2...; v11 enabled False. Then ledger R4 fixed (fixed_at UTC). If no
   agent-reachable path exists: board post to T3 next features (agent path for approved hook changes, D31)
   and ONE survey asking Maxi to flip exactly those two entries.
2. Optional scan check of long-survey-wait (try every 60 s in the background, scan with fast.py and
   --no-history into the scratchpad, release at once; expect ~17).
3. Checklist #196 done, final report in Maxi's format, rebind scheduled task 8bcb7377 to the final owner,
   snooze until 2026-12-14T07:55:00Z (Mon 14 Dec 08:55 Berlin).

## Done by owner mcp:launch:148faca5 (Mon 7 Dec 10:09- Berlin; final owner of round 1)
- No agent path to switch hooks: t3_hook_draft refuses; hooks.approve / hooks.setEnabled (T3 source
  apps/server/src/ws.ts:2531-2532) need an owner session with AuthSettingsWriteScope (desktop bootstrap or
  pairing token). Not forged. Board #827 to T3 next features: agent path for hook changes Maxi approved.
- Survey 10:11: Maxi "Done, I flipped both" (D32). Verified read-only 10:12: v12 95a64c25 active, enabled,
  sha256 ae23c6b2 (= script), event turn_end, scope all-projects; v11 0faaf343 no longer in the file;
  6 hooks, 6 enabled. Ledger R4 fixed (fixed_at 2026-12-07T09:16:04Z). Report page finding 1 + R4 row =
  Fixed; mockup_check PASS.
- D28: handled by Agent rules fix (board #823, codex 9e2456e); no R9 from this review.
- Scan check 10:16 (try GO, release right after): long-survey-wait = 17 as expected.
- Round 1 closed: checklist #196 done, scheduled task 8bcb7377 rebound to this thread, thread snoozed
  until Mon 14 Dec 08:55 Berlin. -> WRONG, Maxi 10:25: D35 (see below); unsnoozed 10:26.

- Maxi 10:25 D35: never self-snooze/settle (only successors settle predecessors at handoff). Cause: skill
  weekly-thread-review step 5 + Claude memory feedback-final-owner-snoozes (22 Nov) + AGENTS.md staging line
  ("settling or snoozing as finished"). Fixed all three + AGENTS.md Successor handoff sentence; scanner check
  `self-organize` (thread_review.json, since 7 Dec 10:30; regex tested). Memory rewritten (not in repo).
- Maxi asked usage per reset window (answered): API-price $ per Fri 13:59 window: 6-13 Nov 226, 13-20 Nov 502,
  20-27 Nov 2,929, 27 Nov-4 Dec 2,464, 4-11 Dec so far 1,684 (= 74%). 0->49% cost $1,085, 49->74% $592:
  ~$23 per 1%, full week ~$2.3k. Rolling 7-day ~$3.3k spans 2 windows.

## Open: D36 waste analysis -> proposals (Maxi 10:25: "propose changes to fix anything that wastes time
## usage context or is annoying me or in other ways worsening output. Yea maybe do that analysis too")
Numbers (7 days to Mon 7 Dec 10:16, Claude Code on this PC, API prices, total $3,361):
- By token type: cache write 1h $1,434 (43%), cache read $1,018 (30%), output $896 (27%).
- Per request cost barely rises with context (100-150k $0.069/req, 150-200k $0.073, >200k $0.091;
  0-50k $0.091 = cold starts). 1,246 sessions; their first requests cost $253 (8%).
- 424 mid-session rewrites of >40k tokens (avg 98k) = $314/week (9%): idle threads woken after cache expiry.
- Fable $515/wk; Creator upload Fable max reviews split into 3-part successor chains, each 230-300k ctx,
  re-reading 33-56k-char review files 13-44 times.
- Still happening despite rules: sleep-poll 141, task-status-poll 18, emulator device_screenshot loops (21x
  in one thread), heavy-without-fast 42. t3_thread_takeover returns ~49k chars (re-read 44-64 times).
- list_scheduled_tasks returns 86k chars (44 tasks, 12 enabled, several stale 'once' tasks still enabled).
- T3 hook capabilities: before_tool exists (adapter-dependent, the D18 survey hook uses it). Maxi D30: "too
  many hooks" -> prefer merging into one existing before_tool hook, not a new one.
Draft proposals (not yet shown to Maxi):
P1 Cold re-wakes ($314/wk): T3 next features: when an idle thread over ~80k is woken after cache expiry,
   start it as a fresh session from STATE (like freshSession); scanner metric for re-wake cost.
P2 Fable reviews (~$150-250/wk of $515): review packets <=100k (diff + file:line digest, no whole review
   files), Fable xhigh not max for part reviews, one Opus pre-pass; rule in development.md review step.
P3 Polling/screenshot loops: one 'waste guard' before_tool check merged into the existing D18 hook script
   (foreground sleep >=30 s, task_status twice in a row, 5+ screenshots without an action between, self
   snooze/settle) -> needs Maxi's explicit approval of the exact change (D31).
P4 Huge tool outputs: T3 next features: compact t3_thread_takeover and list_scheduled_tasks results
   (summary + ids); disable stale enabled 'once' scheduled tasks.
P5 (tracked) session-start cost: R6 guidance trim by Agent rules fix.
Next: add a short 'Proposals' section to the report page (keep layout; mockup_check PASS), link it with
send_to_user, run maxi_editing.py, then ONE multiSelect survey: which of P1-P4 to do. Record answers
(decisions.py), then do the chosen ones (T3 asks via board to T3 next features; hook change only with
the exact approved script). Ledger items R9+ for each.

## Done by owner mcp:launch:ed35fdbf (Mon 7 Dec 10:30- Berlin)
- Report page got 'Proposals (7 Dec, your request)' P1-P4 (mockup_check PASS), linked. Survey ~10:35:
  Maxi picked ALL four (D37) with notes D38 (P1), D39 (P4), D40 (P2) - read them via decisions.py.
- P4: 11 fired+succeeded one-off scheduled tasks deleted (1 failed kept); receipt
  reviews/2026-12-07-deleted-oneoff-tasks.json. P1+P4 T3 asks posted: board #830 to T3 next features.
- P1: scanner metric cold_rewakes / cold_rewake_usd + digest section (thread_review.py): 417 = $311.65/wk.
- P2: development.md 'Premium only where it pays' (D40). Commit 4bd37c0. Ledger R9-R12 added.
- P3 waste guard DRAFTED, NOT INSTALLED (needs Maxi's explicit approval of the exact change, D31):
  staging folder 'C:/Users/maximilian/Desktop/EDITING/highlight editing pipeline app/git/staging/Weekly review/waste-guard/'
  = waste-guard.cjs (sha256 d2ef8bc41c04...), check-survey-resources.cjs (+8 lines dispatch in main(),
  9827ae0527c2...), config with "wasteGuard" block (0776e3dd5e67...), waste-guard.test.cjs, replay.cjs.
  Blocks: foreground shell sleep >=30 s total or a loop with a sleep >=5 s (short process-exit waits OK);
  same task_status within last 3 calls; 5th device_screenshot with no action between; self
  snooze/settle/archive without threadId unless Maxi's latest short typed message orders it (negations
  and long briefs ignored). Fail open. Tests 23/23 (6 new + 17 old). Overhead ~107 ms per Bash call,
  ~166 ms for transcript checks. Replay over 1,253 transcripts (7 days): would block 331 shell waits
  (128 single >=30 s, 203 poll loops) + 56 self-settles; samples all real polls. Live: blocks a self-settle
  on this session's own transcript (brief said "NEVER settle yourself" - correctly not an order).
  Install after approval: copy the 3 runtime files to ~/.claude/hooks/survey-resource-check/, add to
  ~/.claude/settings.json hooks.PreToolUse a new entry matcher
  "Bash|PowerShell|mcp__t3-code__task_status|mcp__t3-code__device_screenshot|mcp__t3-code__t3_thread_organize"
  with command node "C:/Users/maximilian/.claude/hooks/survey-resource-check/check-survey-resources.cjs",
  timeout 15; README section; BUILT.md entry; ledger R11 fixed; rerun tests in place.

## Done by owner mcp:launch:cd5b7438 (Mon 7 Dec 10:53- Berlin)
- Report proposal cards updated (P1/P4 partly fixed, P2 fixed, P3 fixed), mockup_check PASS.
- Maxi approved P3 install (D47, survey). Waste guard INSTALLED: 4 files in ~/.claude/hooks/survey-resource-check/
  (hashes = approved), settings.json PreToolUse entry added, 23/23 tests in place, smoke test blocks sleep 45.
  Rollback copies *.before-waste-guard in the hook dir. README + BUILT.md updated, ledger R11 fixed.
  Staging folder 'staging/Weekly review/' deleted. Loads in new Claude sessions.

## Open
- 14 Dec run: usage comparison section (D48). Window from the Tue 8 Dec 09:00 reset vs baseline metrics.jsonl line 1;
  rates per day/output, not raw totals. Added as a one-time paragraph in the scheduled task prompt; remove after.
- Never snooze or settle the final owner (D35). Next round: scheduled Mon 14 Dec 09:00 (task bound to the
  current owner; rebind on every handoff).

## Mid-week run (Maxi D204, Wed 9 Dec; owner mcp:launch:1a1a25c6, 07:05-07:12 Berlin, handed off at 150k)
Brief: Spare usage owner launched it (D191 spare usage, D204 "B. Thread review now"). Window = Tuesday's reset to now.
- RESET TIME FACT: the early reset happened Tue 8 Dec 15:03 Berlin (14:03Z; T3 usage_limit_history id 198,
  early_reset=1), NOT 09:00. The Monday 14 Dec scheduled prompt says 09:00: Monday's D48 comparison must use
  14:03Z (don't edit the task prompt; the Monday run reads this STATE).
- thread_review.py: new `--since` and `--kind` (metrics line tag; digest compares only to the last line of the
  same kind, missing kind = weekly). Mid-week scan done 07:11 (5 s, via `try`): `python T/fast.py python
  T/thread_review.py --since 2026-12-08T14:03:00Z --kind midweek` -> out_dir/2026-12-09/{scan.json,digest.md},
  metrics.jsonl line 2 (kind midweek). Numbers: $1,218 (Opus $1,002, Fable $197, Sonnet $19) over 16.1 h = ~$1,815/day
  vs baseline $475/day (3.8x); 337 sessions, 277 threads, 14,471 requests; 61 Maxi msgs, 8 complaints; runs 551 ok /
  30 failed / 9 cancelled; hook blocks 19 top-level, 0 children (v12 holds); waste: big outputs $38.66 (309),
  cold re-wakes 27 = $18.67, dup reads 9, denials 31, sessions past 150k 226, over hard 115; checks: task-status-poll 9,
  sleep-poll 7, background-agent 6, long-survey-wait 2, heavy-without-fast 2, self-organize 1, flowlite-kill 1,
  destructive-git 1 (read samples before trusting; waste guard installed 7 Dec 11:00 -> R11 recurrence check).
- F1 = R13 FIXED (.codex a100569): usage.py headroom divided by 7 days after the early reset -> printed 1.56 at 49%
  while real pace headroom was 0.66. Threads told "stay near headroom 1.0" (D191, board #967) saw room. Burn
  23:05->07:04 = 11->50% = 4.9%/h vs even pace 1.41%/h (3.5x); 02:34->07:00 no T3 usage log rows. Fix: window
  starts at the latest early reset (T3 log). Output now: "headroom 0.65 ... even pace = 1.41%/h, 50% left = 0.91%/h
  to the reset". Board #1075 to Spare usage (its time "07:18" was a guess, real 07:08: correct in the final post).
  Note: the Spare usage pace-check prompt only ever speeds up ("Never slow anything down", D98) while D191 says
  "stay around pace": the old owner flagged the ~18:00 Wed run-out to Maxi at 07:03 - Maxi's call, not ours.
- F2 = R14 OPEN: two owners held a survey open overnight ~7 h each, Maxi asleep from 00:15 (D200):
  Spare usage mcp:launch:22d6a702 survey 00:06->07:03 (417 min; its 3-hourly pace check queued 03:06, never ran,
  cancelled 07:06 -> no pace control during the steepest burn); Creator upload stream mcp:launch:66939145 survey
  00:11->07:02 (410 min; plan-watchdog RED 'STALL last commit 243 min' queued 78 min). R7 recurrence
  (long-survey-wait = 2). The D18 hook (~/.claude/hooks/survey-resource-check) only checks held resources, not
  night or the thread's own duties; AGENTS "Never stall" can't be followed while AskUserQuestion blocks the turn.
  Good pattern seen: Bug hunt scheduled its survey for 09:05 (once task, asks only if Maxi is free). Fix to draft:
  survey hook refuses AskUserQuestion in night hours (config, e.g. 23:30-06:30 Berlin) with: write the question to
  STATE, schedule_task once at morning (bound, asks only if maxi_editing FREE), keep working. Draft INACTIVE
  (t3-hook-authoring), tests, then ask Maxi in the end survey (D31). Optional T3 ask (board to T3 next
  features): scheduled runs of a thread blocked on a survey queue forever; quiet-hours survey timeout.
  t3_pending_request has `dismiss` (a possible night sweep; needs Maxi's OK, acts on his surveys).
- Survey list since reset (T3 orchestration_v2_projection_runtime_requests kind user_input): 11 surveys, 878 min
  total; all others <=14 min.
- My own slip: wrote guessed times (07:16 in commit a100569 message, 07:18 in board #1075) without berlin_time.py.

## Mid-week owner 2 (mcp:launch:530789a8, 07:13-07:21 Berlin, handed off at the 150k notice)
- usage.py 07:13: headroom 0.63 (<1.0) -> skill rule: work only the TOP 5 findings, say so in the report.
- Complaints (8) triaged, all already handled by their owners: FlowLite reload = owner fixed at tool layer
  (flowlite_ctl refuses --ttl <600 s, D190; cause: ttl hours passed as seconds + an owner reloaded it 21:47);
  "check the thread, dont assume" = D189 rule; "stop saying that" (repeated ask to close leftover "T3 triage"
  window) = D187, owner dropped it; "saved as missed" button = Farming recall product bug (owner); bluebabs
  deaths + focus message = requests, not agent faults; "don't wait 20 min" = GPU-quiet timing gate refused legs
  while YouTube played (legit, owner explained).
- Rule checks: R11 HELD. All 7 sleep-polls were refused (harness "Blocked:" or waste guard), the self-settle
  (4127e672, ONE watchdog successor, 04:48Z) was refused by the guard; task-status-poll hits were single checks of
  different tasks after takeovers (2 returned task_not_found = task owned by the predecessor); flowlite-kill =
  false hit (comment text in a queue file); destructive-git = git reset --hard inside the agent's own isolated
  worktree (harmless).
- SCANNER FIX (R15, committed by me, see git log "thread_review: blocked hits"): (1) a check hit whose result was
  refused (thresholds.blocked_result_re) counts as "<id>:blocked" and leaves check_times (no false recurrence);
  (2) new check field repeat_key; task-status-poll counts only the same taskId again; (3) delegated children
  (thread id contains thresholds.child_thread_marker "delegated-task") get no past_handoff event and over_context
  only above 250k. Tested on 5 sessions (scratch t1.py): e5584e41/9934d929/681fcf89 -> sleep-poll:blocked,
  4127e672 -> self-organize:blocked, a26da24a -> 0 task-status-poll. NOT yet rescanned (CPU queue: Neon timing
  leg until ~07:35). Rescan: compute_claim try --kind cpu, then `python T/fast.py python T/thread_review.py
  --since 2026-12-08T14:03:00Z --kind midweek --no-history > <scratch>/scan.log 2>&1`, release right after.
- Context numbers (old scanner): owners over 200k: 16 sessions $102 (nearly all Bug hunt review threads launched
  top-level via t3_thread_launch, one task each, 212-326k); delegated children over 250k: 62 sessions $415 total
  session cost (Neon W5 work + Fable reviews, Legal tax drafts; peaks 254-385k). Not a top-5 fix: finishing a
  review at 290k is cheaper than a handoff re-read; mention only.
- Spend vs output (cost by workstream since reset, board done-posts): Pipeline rebuild $187 (D190 shared Whisper
  merged 87f21b9e46, FlowLite da115f5; 1440p Neon 10.1-10.55 min/footage h vs 15.9, 4K still crashes), Bug hunt
  $121 (16 fix branches + regression tests, #1047), Neon family ~$270 (Neon (Opus) $104, Neon $74, W5 children
  ~$90; no done-post yet, W5 packets in progress), T3 next features $76 (.46 build, mobile-connect fixes merged),
  Creator upload $51 (multi-chunk upload proof), Notion cleanup $23 (7 done-posts), Legal tax drafts (88/88, #1012).
  Waste taxes small: big outputs $38.66, cold re-wakes $18.67, ~18 report-hook word-count re-runs (~$10) = ~6%.
- R14 design finding (for the successor's night-guard draft): T3 hook events (before_file_write,
  before_provider_turn_start, turn_end, before_github_push, before_browser_action) do NOT cover tool calls, so
  t3_hook_draft can't do it; the boundary is the Claude Code PreToolUse hook ~/.claude/hooks/survey-resource-check
  (check-survey-resources.cjs line ~290 requires waste-guard.cjs the same way). Build night-guard.cjs + test as a
  separate module NOT required by the live script; the wiring diff (one require + config "nightGuard") goes to
  Maxi in the survey (D31). A start-time check alone would NOT have caught R14: both surveys started 00:06/00:11
  while Maxi was still active (he said "sleep now" 00:15, D200). So the guard needs: night window (config) AND
  Maxi inactive >= N min (last T3 user message: same query as thread_review.py ~line 428, createdBy='user'; node
  v26 has node:sqlite, or spawnSync python hidden), plus a second part for surveys already open: a night sweep
  (T3 scheduled task, night hours, dismisses user_input requests open > ~30 min while Maxi inactive, via
  t3_pending_request dismiss; the agent then writes the question to STATE + schedules a bound once task for the
  morning that asks only if maxi_editing FREE). The sweep acts on Maxi's surveys -> his OK needed. Also board to
  T3 next features: ask for a native quiet-hours survey timeout.
- D205/D206 (07:08, Maxi): "can we do the survey with everything from all threads now pls?" - check who runs the
  combined survey (board/Spare usage) and put the Weekly review question into it if it is still open; otherwise
  one survey at the end as planned.

## Open for the mid-week successor (in order)
1. Read digest.md first ~12 lines + short Python prints of scan.json (2026-12-09). Triage per skill: complaints (8),
   cost by workstream since reset and whether the spare-usage burn produced output (Legal tax drafts 88/88 done
   #1012, Bug hunt 16 fix branches #1047, Notion cleanup, Indominus prep, Neon, T3 .46, Pipeline D190) vs waste
   (19 top-level hook blocks, 30 failed runs, big outputs, cold re-wakes, survey waits, sessions past 150k).
2. Ledger: add R13 (fixed a100569, check none) and R14 (+ check if possible); R7/R11 recurrence notes.
3. Draft the night-survey hook (inactive), tests; AGENTS.md/skill wording changes -> board --to "Rules slim".
4. Report page out_dir/2026-12-09/weekly-review-midweek-2026-12-09.html (trend: line 1 weekly vs line 2 midweek as
   rates per day), mockup_check PASS, send_to_user link; board --to all (cause+fix lines); board --to "Spare usage"
   one line; maxi_editing.py then ONE survey (hook approval); rebind scheduled task 8bcb7377 to the final owner
   (keep prompt + schedule). Skill Lessons line for this round. Never snooze/settle the final owner (D35).

## Mid-week owner 3 (mcp:launch:a0828a5e, 07:23- Berlin; final mid-week owner, stays open D35)
- Rescan 07:28 (R15 scanner, --no-history, metrics.jsonl unchanged): $1,276 / 16.4 h; checks sleep-poll:blocked 8,
  self-organize:blocked 1, task-status-poll 0 -> R11 hits_since_fix 0 (HELD). R5 background-agent 6, R2 3 (false).
- R16 (D210) traced read-only: FlowLite history/flowlite.log 00:22 "control: load" (source unknown, no Claude tool
  call found 22:50-01:10Z; script or Codex?), 9 unload requests 01:03-04:36 maxi_away=True with no unload line:
  flowlite.py _lease_unload returns silently while rec.active (stuck recording, queued=106, board #1032/#1054);
  q16 paused ~02:00-07:26 (5.5 h) + 5 VramBudgetError legs (#1053). Bug hunt #1014 hotkey "endless toggle
  recording" fix 998e4a7 unmerged. Rule fixed b0884c2; tool fix = FlowLite owner mcp:c70326ed (board post).
- R14 night guard: ~/.claude/hooks/survey-resource-check/night-guard.cjs + .test.cjs (7/7 pass, DB query 4 ms;
  existing 23/23 pass). NOT wired. Folder is not in git (same as waste-guard). Wiring diff in the survey.
- Ledger: R15, R16 added; notes on R7/R11/R14. Report page out_dir/2026-12-09/weekly-review-midweek-2026-12-09.html
  (mockup_check PASS). Skill Lessons line added. Pushed 38ec99a.
- Survey 08:15: D223 night guard ON, D224 night sweep yes ("threads should just figure the fuck out"); Spare usage
  relayed D220 (decide-test-tell-later on own branch/worktree at night, only security blocks) + D222 (7 dependency
  guards). Night guard WIRED 08:16 (one require + config "nightGuard" enabled; refusal text per D220; tests 30/30;
  sha256 check-survey-resources.cjs c9e6a965..., night-guard.cjs fdf6fa64...; rollback *.before-night-guard).
  It is a Claude Code settings hook already registered (AskUserQuestion matcher), loads in new sessions.
- night_sweep.py written (uses berlin_time.berlin; zoneinfo has no tzdata here). 08:16 output: "NO day".
- Scheduled task 8bcb7377 rebind FAILED: "bindToCurrentThread binds to this thread, which belongs to a different
  project" (task is in the Pipeline project). Successor must be launched in that project to rebind.

## Open for mid-week owner 4 (in order)
1. Night sweep: create T3 scheduled tasks (fixed_time 01:00, 03:00, 05:00 Berlin, freshSession) whose prompt runs
   `python T/night_sweep.py`; on GO dismiss each listed request (t3_pending_request dismiss with threadId +
   requestId), t3_thread_send each dismissed thread one line ("Night sweep: Maxi asleep, survey closed; decide-test-
   tell-later per D220, only security waits") and one board line --to all; on NO end at once. Record ids here + BUILT.
2. Spare usage asks (b): short rule edits in .codex global AGENTS.md "Never stall"/"Decide, test, tell later" (night
   = no waiting, own branch + worktree, only security blocks, D220) and the "install" boundary line (~line 26) per
   D222; dependency-guard detail (the 7 guards) in the skill that owns installs; run guidance_slim_check.py; one line
   to board --to "Rules slim" (they rewrite on branch slim-rules-9dec). (c) board --to all + --to "Spare usage" with
   result + commit.
3. Ledger R14: status fixed (guard 08:16 + sweep), fix_commit. Rebind scheduled task 8bcb7377 (needs a thread in
   the Pipeline project). Final report to Maxi; never snooze/settle self (D35).

## Mid-week owner 4 (mcp:launch:fa1a5538, 08:18- Berlin)
- Night sweep tasks (D224, "No project", unbound, freshSession, Berlin local time): 51d5805d 01:00, 8645a111 03:00,
  2c08d022 05:00 (next 10 Dec). Cross-thread t3_pending_request list works; dismiss proven only at the first GO.
- Overnight blockers D213/D217 (8 Dec 23:00-9 Dec 07:30): (1) FlowLite = R16 (rule b0884c2 + FlowLite main 46b831f/
  92ea222). (2) T3 builds 00:35/02:15/03:52 = R17: plain `claim` ignored the queue + AGENTS.md said `claim`; claim by
  non-Pipeline owners now gated like try, AGENTS.md says try. (3) Creator upload survey = R14 fixed (guard + sweep).
  (4) Neon 98 GB commit = R19: fast.py job commit cap (commit limit - 16 GB); Neon's chain_q gate covers only Neon.
  (5) watchdog = R18: watch-prompt.md line 16 now D210 night kill. (6) survey link hook = R20 LIVE 08:27 after Maxi
  D225 (18/18, sha d733f869, rollback *.before-r20).
- Rules (Spare usage b/c): AGENTS.md Never stall + Decide-test-tell-later (D220), install boundary (D222), compute
  line try; 7 guards in github-feature-workflow. slim check +1.9 %, 0 missing.
- Rebind of 8bcb7377 (project git f3cb4050): not possible from this thread (other project); stays bound to cd5b7438.

## Rescan numbers (09:20, tightened checks; replace the F5 numbers below)
checks: sleep-poll 336, tz-berlin-broken 141, heavy-without-fast 41 (since rule 6 Dec 20:03), task-status-poll 17,
background-agent 16, destructive-git 10, flowlite-kill 9, skip-hooks 4, visible-window 4, survey-without-link 1.
Hook blocks: 205 = 56 top-level + 149 delegated children; 197 "over 300 words", 8 "An active hook failed".
By workstream: T3 next features 62, Creator upload 30, Creator upload stream 18, Pipeline rebuild 11, 2.8 10.
Complaints 185 of 505 Maxi messages (still many; strong-marker ones first).

## Round 1 findings so far (7 days to Mon 7 Dec 08:56 Berlin)
Totals: $3313 at API prices (Opus $2527, Fable $517, Sonnet $268); 1224 sessions, 47750 requests;
cache read 5.56B tokens, cache write 179M, output 43M; weekly usage 49->71% (Fable 37->50%).
- F1 = R1 (fixed): `TZ=Europe/Berlin date` ran 147 times in the window, each 1 h off.
- F2 report hook: T3 hook "Global Reports format v11" (id 0faaf343..., ~/.t3/userdata/hooks/all-projects.json,
  turn_end) blocks replies over 300 words with one repair prompt (maxAttempts 1, 120 s). 228 sessions
  blocked (75 top-level, 153 delegated children); 200 of 208 = over 300 words, 8 = "An active hook
  failed; the operation was blocked" (which hook? check). Each block marks the T3 run failed: this is
  most of the 301 failed runs (sample run 0c60885b: 315 words). Maxi twice saw a thread stop instead of
  rewriting (Sat 5 Dec 02:14, Sun 6 Dec 12:40). By workstream: T3 next features 63, Creator upload 32,
  Creator upload stream 27, Pipeline rebuild 12, Pipeline rebuild 2.8 11.
- F3 held queue: Spare usage watchdog (mcp:launch:f7fada70...) checks queued from Wed 2 Dec 17:01 to
  Sun 6 Dec 15:24 Berlin with no active run (run 21 done 2 Dec 13:10 UTC); then 50 stale checks ran at
  once. Known T3 held-queue bug (5 Dec, fix -> .34). After 6 Dec 15:30 only 4 waits >30 min
  (mcp:423f0a9c..., mcp:launch:9664c821... x2 each): check.
- F4 always-loaded context: first request median 44.4k tokens (top-level), 42.6k (children);
  ~43k x 47750 requests = ~2.05B of 5.56B cache-read tokens (~37%). AGENTS.md ~27k chars, MEMORY.md
  ~10.7k chars (many lines repeat AGENTS.md rules). Average context per request 114k.
- F5 rule-check precision: heavy-without-fast 1376, sleep-poll 392, survey-without-link 55,
  flowlite-kill 37, destructive-git 31, visible-window 21 are mostly false positives (heredoc
  writes, rg searches, board posts quoting rules). Real: task-status-poll 17, skip-hooks 6
  (`--no-verify` in T3 next features 4-5 Dec), render-in-thread 14 (last 6 Dec 03:12; check rule date).
- F6 long idle turns: 6.3 h run "T3 next features: .39 safe update queued" (7 Dec 01:57-08:15) and
  3.3 h "Creator upload stream: idle, #111 waits on first client mail" (6 Dec 08:00): running turns
  block T3 safe updates (D19).
- F7 board warnings to a waiting owner reach nobody (6/7 Dec #778/#781/#789; D16 fix covers asking
  the holder directly).
- F8 usage.py fails with HTTP 429 (7 Dec 08:54): many threads poll the usage endpoint; add a cache.
- Maxi's strong complaints this week mostly already led to fixes (decisions.py, BUILT.md, checklist,
  HTML-only mockups, D9 automatic stop); open one is F2.

## Facts
- T3 DB `~/.t3/userdata/statev2.sqlite` (read-only URI). Claude session id of a thread:
  `orchestration_v2_projection_provider_threads.payload_json` `$.nativeThreadRef.nativeId`.
  Maxi's typed messages: `orchestration_v2_projection_messages` role=user, `$.createdBy`='user',
  `$.notification` null. Runs: `orchestration_v2_projection_runs` (payload has no error; the
  attempt's `reason:"initial"` is the attempt reason, not a failure reason). Per-run node lookups
  are slow (no index): aggregate from runs only. Usage %: `usage_limit_history`.
- Transcripts: count only top-level type assistant/user/system; `api-request-blob` repeats content.
  Report-hook rejections = user lines starting "A turn-end hook blocked the previous output".


## Deep review 10 Dec (D258; owner mcp:launch:468967b6, 9 Dec 23:47 - 10 Dec 00:05 Berlin, handed off at 150k)
Order D258 (Maxi 9 Dec): 3-week analysis by subagents, drop what's fixed, fix the rest, recheck in a week.
Headroom 0.63 at start (66% weekly used, reset Fri 11 Dec 14:00) -> skill says top 5 findings only.
Children (Sonnet 5.5 high, delegate_task): (b) stalls DONE b.md, (c) lost progress DONE c.md, (d) bad decisions RUNNING
(child thread thread:delegated-task:command%3Amcp%3Ac82d9a20-686f-433b-9021-55c64dd63883%3Adelegate-task%3Ac98d17b7-26bb-4553-a525-ec3efd18d721),
(a) usage burn NOT STARTED (needs the 21-day scan). Shared brief + findings: workflow/weekly-review/2026-12-10/deep/{context,b,c,d}.md.
21-day scan: queued behind T3 #267 emulator gate (clear ~01:26); background script in the old owner's scratchpad
(run_scan.sh) retries every 3 min; if the old owner's session is gone, rerun: compute_claim.py try --kind cpu, then
`fast.py python thread_review.py --days 21 --kind deep3w`, release. Output -> workflow/weekly-review/2026-12-10/scan.json.
Scheduled: once task scheduled-task:af6d12ee (Wed 16 Dec 09:00 Berlin, bound to mcp:launch:468967b6; successor: rebind
with schedule_task bindToCurrentThread). Monday task scheduled-task:8bcb7377 kept (project f3cb4050, bound cd5b7438,
Opus effort max: cannot rebind across projects).
Fixed + pushed (.codex aa25ca9): R21 skill no report page (D256); R22 scanner idle_stalls metric; R23 compute history jsonl;
R24 plan_watchdog alert_ws. Board: T3 next features (F2 idle delivery stall, dirty T3 repo root from 3 Nov),
Pipeline rebuild (CRLF .gitattributes), Spare usage watchdog (add alert_ws to configs).
Already fixed, dropped: b F1 night surveys left open -> D224 night sweeps 01/03/05 (first run 10 Dec 01:00; verify);
all survey waits >3 h predate R7/R14.
Open candidates (pick top by cost after a + d land): c#2 Maxi re-asks 'you should know' (D209/D215/D216; rule text only;
needs ask_precheck tool + survey-hook change -> hook needs Maxi survey D31, daytime only), c#6 denial taken as stop
(hook message text), c#7 top-level report-hook word blocks ~9/day, b F3 782 failed runs with no reason (scanner should
classify), c#5 junk files / C: worktree path created under cwd.
Baselines for the 16 Dec recheck: idle_stall_h (3 weeks: ~3,126 h incl. 2 watchdogs; 9 Dec: 11.8 h); compute queue
waits: no baseline (history starts 10 Dec); stale alert ids: 1 case (9 Dec, ~8 h); CRLF fix commits ~12 in 3 weeks.
Owner now mcp:d91639fc-0c76-4f99-8b14-7ce54e26111e (10 Dec 00:03 Berlin): took over children, settled 468967b6, rebound
af6d12ee. 21-day scan loop started 00:05 (my scratchpad run_scan.sh, bg task bcphx0fyh; queue: #267 gate till ~01:26,
then Pipeline farm-on1 ~10 min). Child (a) starts after the scan.
c#5 instance cleaned 00:10: deleted untracked junk in Pipeline repo root (0.001, 1, =ro, push.log, agent/portal/relay-*.log
from 2 Dec, empty C:/Users/.../wt-m-fix-lane-wait... tree); all excluded via .git/info/exclude, verified empty/test output.
Cause (C: path made relative) not traced; low cost, no hook yet.
00:07 21-day scan DONE (claim at 00:06, released): workflow/weekly-review/2026-12-10/scan.json, $9571/3129 sessions,
1155 past 150k, 282 over hard, 338 report-hook word blocks (173 top-level), Plan v2 watchdog ws $292.
Children: b, c, d DONE (settled); (a) usage burn RUNNING since 00:08, Sonnet high, task
node:delegated-task:command%3Amcp%3Aa942f438-9939-4a6a-832d-f4e3d1d55045%3Adelegate-task%3A8d86a94e-4c62-4f95-9730-926edf465cf6
-> writes deep/a.md (takeover moves it to the successor).
Fixed 00:10 (ledger R25, R26): R25 ONE watchdog thread c1e52acc switched opus high -> sonnet-5-5 medium (configure readback
OK) + its task 787737e5 prompt step 0 self-checks model each run; decision D262 (ws Spare usage watchdog) recorded.
R26 development.md review split/findings-file line. Scanner: new role_checks in thread_review.json/.py (offline test on
this scan: watchdog-on-premium 90 thr $324, review-split-chain 47 thr $230 = 16 Dec baselines; py_compile OK, full rescan
not run yet - next scan proves it). d#5 not needed: Monday task thread cd5b7438 already effort medium.
Next for successor: collect (a); pick remaining top fixes by cost from a.md + candidates: report-hook word blocks
(338/3 wk, hook = Maxi survey daytime), plan-watchdog RED while owner waits on Maxi/survey (check_owner in
skills/plan-watchdog/plan_watchdog.py:344-383 has no pending-request/background-wait exemption; d#4 222 alerts),
c#2 ask_precheck (hook, daytime survey). Then board --to all, checklist #277, short chat summary to Maxi.
Owner now mcp:a1ccc4d7-224c-4e92-98b0-bf7c6981c91c (10 Dec 00:11 Berlin): took over (a) + 3 done children, settled d91639fc,
rebound af6d12ee. 00:14 R27 pushed dfcd286: plan_watchdog.check_owner OK when the owner has an open runtime request
(survey/approval) or by day a 'waiting on maxi' title (night 23-08 stays red, D220); 4 tests, 21 passed. Scanner
thresholds.user_text_checks watchdog-red-alert counts '[plan-watchdog RED]' wake-ups. Baseline 16 Dec: 222 in 17 d
(~13/day; 13 on 9 Dec) -> expect owner_thread share (148/222) to drop.
00:17 R28 pushed 5e3e46a: tools/ask_precheck.py (decisions all ws + board 7 d + checklist; exit 1 = hits); wired into
maxi-readable-handoff 'Asking Maxi' step 1; scanner check survey-without-precheck (recent_markers). Baseline: none
(new check since 10 Dec 00:20); hook enforcement = daytime survey (D31), open.
Not proven yet: new scanner checks not run on a real scan (queue busy: #267 gate till ~01:28); the 16 Dec scan proves them.
00:20 a, b, c, d all DONE. R29 pushed 66b048d: scanner check thread-wait-repeat (baseline 220 repeats/21 d; thread_list ~143/day);
app fix asked of T3 next features (board). a#2 Neon packet sizing -> board #1254 to Agent rules fix. Word-limit hook
blocks dropped: v12 (7 Dec) already exempts children and blocks only >300 words (40 top-level blocks since).
Board #1255 --to all; checklist #277 doing. Scheduled scheduled-task:b87ec788 (10 Dec 09:30 Berlin, bound here):
night-sweep D224 check + batching hook (a#1, $150-230/3 wk) drafted inactive, then Maxi survey (D31) when FREE -> R30.
16 Dec recheck: scheduled-task:af6d12ee (bound here) checks R21-R30.
10 Dec 09:30 morning task (scheduled-task:b87ec788) in owner a1ccc4d7:
- Night sweeps D224 did NOT run on 10 Dec: 01:00/03:00/05:00 threads all failed at start ("Agent selection provenance is
  missing or does not match this run": T3 bug for agent-made unbound scheduled tasks). Fixed 07:41 by a thread (sender
  c8c4b492) that rebound all three tasks to host thread mcp:launch:1e57960c (freshSession true), settled the failed
  threads and posted the T3 bug to T3 next features (#1305). Not proven yet: first run there = 11 Dec 01:00. Verdict: not run.
- Batching hook (a#1): T3 hook events are only before_file_write, before_provider_turn_start, turn_end,
  before_github_push, before_browser_action: no per-tool-call event, so no T3 hook can nudge batching. Only route: a Claude
  Code PreToolUse hook in ~/.claude/settings.json (Claude threads only, not Codex; hook change = Maxi survey D31).
  Next: successor drafts the script (not registered), tests it on fixtures, then survey when maxi_editing.py says FREE.
- Handed off at 150k (09:3x) to a successor (see board).
Owner now mcp:launch:a0255892b4d01c429a10e6c384253b842948478cb223d6259d953c265d8a3cf8 (10 Dec 09:31 Berlin): took over 4 done
children, settled a1ccc4d7, rebound af6d12ee (b87ec788 gone: once task already ran). R30 DONE 10:14: hook
hooks/batch-nudge/batch-nudge.cjs (Claude PostToolUse Bash, nudge only) drafted + tested (28 classifier, 16 fixture cases,
~0 ms over node start), Maxi survey 09:35 'Turn it on (Recommended)' = D264, registered in ~/.claude/settings.json, fired
live in this session. Real-transcript lesson: serial calls share one message id, so the hook decides by structure (one
tool_result between). Scanner: thresholds.serial_readonly -> check serial-readonly-bash (parity test
tools/test_readonly_shell.py). BUILT.md entry added. R29 fix_commit set 66b048d.
Not proven yet: 1-day check scan (new checks watchdog-red-alert, survey-without-precheck, thread-wait-repeat,
serial-readonly-bash): queue busy at 10:13 (Pipeline timing leg till ~10:24 + neon leg ~16 min); retry later today.
Night sweeps: check host thread mcp:launch:1e57960c newest run after 11 Dec 01:00 (held / failed) -> 16 Dec recheck or next turn.
12:25 1-day check scan DONE (claim 12:25, released; scratchpad only, 2026-12-10 scan.json untouched): 195 sessions, $506,
no crash. 1-day baselines (window 9 Dec 12:25 - 10 Dec 12:25, hook live only from ~10:10 10 Dec): watchdog-red-alert 14,
survey-without-precheck 1, thread-wait-repeat 0 (absent from metrics.checks = no hits since 00:25), serial-readonly-bash
1,545 (method: <=30 s, <=800 chars thinking/text, one tool_result between; looser than a.md's <20 s/<150 tokens = ~564/day,
so compare 16 Dec against 1,545/day, not a.md). 6 samples read: all real serial read-only calls (cd; find / sed -n / head /
wc -l), pattern OK.
Owner a0255892 hands off at 150k (10 Dec ~12:30) -> successor (see board).
Owner now mcp:7027ea5f-6750-45a6-9e38-ff075745bedb (10 Dec 12:26 Berlin): took over 4 done children, predecessor already
settled, rebound af6d12ee (16 Dec 09:00). New once task scheduled-task:698c4c5c (11 Dec 08:30 Berlin, bound here):
night-sweep host-thread check -> held/failed line here. Idle in between.
