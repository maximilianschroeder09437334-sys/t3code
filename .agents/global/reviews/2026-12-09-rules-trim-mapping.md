# Rules trim mapping, 9 Dec 2026 (Maxi D253/D254, after Rules slim 474ee81)

Old = AGENTS.md on main before this branch (30294 B). New = branch rules-trim-9dec (about 20.1 KB).
Check: `python guidance/global/tools/guidance_slim_check.py --base main` (the moved-to list now includes the skills below). Every D-id stays in AGENTS.md; every quote is in AGENTS.md or the file named here.

| Old text | Now in | Kept in AGENTS.md |
|---|---|---|
| When you need Maxi: survey pre-checks (Notion/decisions/STATE/board), D215/D216 quotes | maxi-readable-handoff "Asking Maxi" 1 | one line with D209 quote, D215/D216 ids |
| Free the machine: D16 story and quote, what to stop, hook D18 details, device_close + qemu check | maxi-readable-handoff "Asking Maxi" 3 | D16/D18 ids, "Free the machine" and "Keeps running" anchors |
| Never stall: plan order, idle only when nothing is left | maxi-readable-handoff "Asking Maxi" 5 | one line, D220 |
| Holder rule: which things count as idle and restartable | thread-recovery "Messages and board" | rule and its "never FlowLite, DaVinci ..." list |
| Learn from every mistake: layer list, Agent rules fix thread | layered-agent-guidance | short rule |
| Claimed but not seen: examples | dropped (examples only) | rule and D189 quote |
| Designs: "harness pages, stand-in renders ... never count", sibling pages, keep the rest of the design | rework-real-ui (already there; "one-component captures" only approximated by its real-app-only steps) | D7 quote, load rule, real-app-only, mismatch-not-a-nit, preview/Device standing request |
| Phone check: "a page build script runs it itself" | rework-real-ui Tools line | rule |
| Research before Maxi pays: list of what to research | condensed in place | rule |
| Built-things registry: pointer-following detail | BUILT.md header (already there) | check + add + removed rules |
| Staging: children, successors, last thread deletes, what staging keeps | github-feature-workflow "Staging and cleanup" | one folder per workstream, push-verify-delete |
| Files and leftovers: C:/t3s parent, drive-root removal check, leftover list, what to check before deleting, move-don't-delete | github-feature-workflow "Staging and cleanup" | placement, cleanup, auto-delete, check-then-delete-yourself (D53/D54 quotes) |
| Build speed: examples | condensed in place | rule |
| Full speed: fast.py internals | fast.py header (already there) | rule |
| Silent PC: per-language hidden-spawn flags, mute method, headless examples, gaming pause | development.md "Hidden spawns" | headless, hidden, mute, app-run timing, gaming |
| FlowLite at night (D210) + VRAM (D190): exit codes, deferral, lapse/ttl, night kill steps | heavy-runs "FlowLite VRAM" | merged into one bullet: never kill while Maxi is at the PC, unload/release only, no workarounds, night kill, D190/D210 |
| Quiet commands, Read narrowly, round-trips: rationale numbers, fork/subagent costs | development.md "Command output and round-trips" | rules |
| Child briefs: digest details | thread-recovery "Child briefs" | rule |
| DaVinci hand-over: "closed for 15 min" skip | heavy-runs "DaVinci hand-over" | save-close-tell, never close over Maxi's work |
| Long runs: re-attach, cache TTLs, ~80k successor wake-up | heavy-runs "Detached jobs" | detached rule, wait-over-1h rule |
| Presence gate: GO definition, --strict, HOME/AWAY/UNKNOWN, other gates | heavy-runs "Presence gate" | D127/D128 quote, gate command, no-location rule |
| Shared machine: claim commands, BUSY/QUEUED/CLEAR legend, stale rule, D28 queue order | heavy-runs "Compute claim" | try/release, no thread messages, D28 anchor sentence |
| Successor handoff: launch steps, open asks detail, self-organize exception | thread-recovery (Handing off, Open asks, Settling) | follow thread-recovery, open asks, D35/D51 quotes |
| Automated handoffs: "never cancels ... Maxi approved", takeover reading list, "I read X; next I do Y" | thread-recovery takeover step + "Settling and automated stops" | rule with both quotes |
| Messages: wake cost, what goes on the board, D75 detail, D28 warning routing and recheck | thread-recovery "Messages and board" | message-only-when-must-act, board commands, D75, D28 quote |
| Shared checklist: --parent, set --status/--ws, inheritance | thread-recovery "Shared checklist" | add/list rule |
| Big autonomous builds: in-step choices, amendments, exclusions | plan-watchdog "Continue authorized plan work" | plan + watchdog rule |
| Pointers: usage, Notion, computer use, hooks detail | condensed in place; t3-hook-authoring, notion.md, BUILT (already there) | D99, D31 quotes, never hand-edit hook files |

Review: Fable, 9 Dec 23:50, FAIL on 4 should-fix items (lost "never on a promised run", D220 branch/morning clause, D99 never-slow-down clause, never-rules only in skills) plus nits; all applied in the follow-up commit, never-clauses and the night-kill command restored in AGENTS.md.

Also: new skill heavy-runs; heavy-runs and plan-watchdog linked for Claude (~/.claude/skills junctions); thread-recovery and maxi-readable-handoff descriptions widened to trigger on messages/warnings and surveys; layered-agent-guidance audit now checks the current report wording (its old 'T3: action' check had failed since 18991ac).
