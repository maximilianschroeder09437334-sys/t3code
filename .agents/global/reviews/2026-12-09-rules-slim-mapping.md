# Rules slim mapping, 9 Dec 2026 (Maxi D204: "C. Slim rules + skills")

Old = `git show a100569:guidance/global/AGENTS.md` (31465 B). New = AGENTS.md on branch slim-rules-9dec.
Check: `python guidance/global/tools/guidance_slim_check.py --base a100569` (sizes, every old quote and D-id, hook anchors, strict SKILL.md YAML).

| Old text | Now | How |
|---|---|---|
| **Reports**: turn-end format | AGENTS.md Reports | unchanged |
| Reports: deliver files as local links, never render in thread, link before survey | AGENTS.md Reports | reworded, same rules and quotes |
| Startup: read notes and memory index | AGENTS.md | unchanged |
| Time and dates (berlin_time.py) | AGENTS.md | reworded, same rule |
| When you need Maxi: Questions are surveys, Maxi is editing, Never stall, Holder rule | AGENTS.md | unchanged |
| Free the machine (hook D18 internals: emulator, compute claim, FlowLite, process) | AGENTS.md | D16 id added; hook detail cut to "refuses ... and names how to free each" (hook prints it: check-survey-resources.cjs:263); qemu rule kept |
| Maxi's decisions are never lost | AGENTS.md | unchanged |
| Learn from every mistake | AGENTS.md | added: task detail goes in the owning skill or tool, this file gets at most one line (from layered-agent-guidance, stops regrowth) |
| Claimed but not seen is not proven (D189) | AGENTS.md | unchanged |
| Designs rework the real app: quote, load rework-real-ui, real-app screenshots only, preview_*/Device panel standing request | AGENTS.md | D7 id added; kept |
| Designs: mockup page rules (self-contained, clickable states, stacked variants) | rework-real-ui 3b | already there |
| Designs: preview tools at PC and phone width, Android via Device panel | rework-real-ui steps 1-2 | already there |
| Designs: virtual-display rule does not apply to preview/Device | rework-real-ui Tools line | moved |
| Designs: can't screenshot -> fix or blocker | AGENTS.md + rework-real-ui Tools line | kept, also in skill |
| Designs: keep layout, components, spacing, type, colours; Android = iOS design | rework-real-ui step 3 | already there; AGENTS keeps "change only what the feature needs" |
| Designs: new page from sibling pages (Maxi quote) | rework-real-ui step 3; AGENTS.md and the skill description now also trigger on a new page in an existing app/site | moved with quote; trigger widened so a new page loads the skill (Fable finding 3) |
| Designs: compare every platform side by side; mismatch not done, never a nit | AGENTS.md + rework-real-ui step 4 | kept short, detail in skill |
| Phone check: list of checks | mockup_check.mjs header (Checks 1-5) | moved (already there) |
| Research before Maxi pays | AGENTS.md | unchanged |
| Finish authorized work | AGENTS.md | now also names plan scope (from Decide, test, tell later) |
| Decide, test, tell later: "does not lift Stops, credentials/billing, plan scope", "every change pushed", "judge by situation" | Decide, test, tell later | kept in the bullet (Fable finding 5) |
| Built-things registry: examples list and the "Could Maxi run into this in a year" test | BUILT.md header | moved with quote |
| Built-things registry: check, add, remove | AGENTS.md | kept |
| Pointers: "Small things built for Maxi ... BUILT.md" | Built-things registry bullet | dropped duplicate |
| Preserve dirty work + Staging | AGENTS.md | kept; folder-deletion search check moved to Files and leftovers, now worded for any folder or file, staging included (Fable finding 4) |
| Clean up after delivery (quote) | Files and leftovers | merged; "Auto-delete what you generated once it is no longer needed" kept as its own sentence, not tied to a push (Fable finding 2) |
| Where files go (quote, D53/D54 wording) | Files and leftovers | merged; "never ask Maxi to delete" quote kept |
| Build speed and changeability: "Run at full speed by default" (fast.py) | own bullet "Full speed by default" | split out, unchanged |
| Agents run inside T3 (D169) | AGENTS.md | unchanged |
| Silent PC: gaming appears twice (defer focus work; no app runs) | Silent PC last sentence | merged into one |
| VRAM (D190) | AGENTS.md | unchanged |
| Build loop: 7-item summary of Fast build loop | development.md "Fast build loop" | summary cut to 3 items; full list in the file it points to |
| Quiet commands, Read narrowly, round-trips, DaVinci | AGENTS.md | unchanged |
| Child briefs: "Every brief includes the decisions.py list output verbatim" | Maxi's decisions bullet | now a pointer (rule already there) |
| Display-dependent tests: list of test kinds, detached outside test | virtual-display description and body | AGENTS keeps "only through virtual-display, never attached at turn end" |
| Long runs: detached jobs, wait over 1 hour | AGENTS.md | unchanged |
| Presence gate (D127/D128): AWAY = iPad on Tailscale off home, last known AWAY | BUILT "Maxi presence check" | detail moved (already there); gate command, GO rule, no-location rule kept |
| Shared machine: "Never message threads about compute claims" | Shared machine first sentence | merged; legend keeps BUSY clear time + holder thread (Holder rule needs it), QUEUED meaning (D28), CLEAR = free |
| Threads: owner, title, subagents 250k | AGENTS.md | unchanged |
| Successor handoff: launch steps, takeover, board.py owner, settle | thread-recovery "Handing off" + takeover step | moved |
| Successor handoff: open asks carry over, D35, D51 | AGENTS.md (short) + thread-recovery | kept with quotes |
| Successor handoff: woken predecessor "settle at turn end" | dropped | could not run: waste-guard.cjs:118-121 blocks a self-settle citing D35; thread-recovery keeps "the successor settles you, and again after each result you forward". Watchdog settle sweep: not proven in code (claim predates this work, b3ebfeb) |
| Open asks: "only then is the predecessor settled" | AGENTS.md + thread-recovery | reworded to fit D51 (settle right after takeover): the brief lists the open asks, the successor posts them with send_to_user before settling and restates them in its first report (Fable finding 6) |
| Successor handoff: watchdog sweep rules | thread-recovery | moved |
| Automated handoffs (two paragraphs) | one bullet | merged; all three quotes kept |
| Messages: "Never wake an idle or settled thread for a notice"; "recheck the live state"; "to the current holder" | Messages bullet | folded in; the recheck stays a receiver duty ("before acting on or relaying a warning"), retry goes to the current holder; D75 and D28 kept (Fable finding 1) |
| Shared checklist: status values, "max 4 levels" | checklist.py usage line | moved (tool prints them) |
| Big autonomous builds: "explicit Stops and real permission limits stay binding" | Finish authorized work | dropped duplicate |
| Project layers | AGENTS.md | unchanged |
| Pointers: Notion (two lines) | one line | merged |
| Pointers: Hooks apply path (tool or Settings server call) | t3-hook-authoring step 4 | detail moved (already there); D31 quote kept |
| Pointers: Grill Me "in the question tool, never pasted text" | Questions are surveys | dropped duplicate |
| Pointers: models, usage (D99), Pipeline, browser, computer use | AGENTS.md | unchanged |

## Skill descriptions (startup skill list)

| Skill | Change |
|---|---|
| impeccable, rework-real-ui, delusion-maxxing, virtual-display, maxi-readable-handoff, full-send, full-stop, humanizer | shortened, same triggers (impeccable, humanizer, virtual-display trigger words restored after Fable finding 8) |
| thread-recovery | widened to "child or successor" (now owns the handoff steps) |
| t3-safe-update, plan-watchdog, windows-uac-handoff, hillclimb, github-feature-workflow | shortened, same triggers |
| delusion-maxxing, full-send, full-stop, impeccable, rework-real-ui | fixed: ": " inside a plain YAML value made the header invalid for strict parsers (impeccable already on main) |
| weekly-thread-review | untouched (Weekly review thread active) |

Review: Fable xhigh, verdict PASS after fixes; findings 1-12 applied, mapping rows corrected (13), the check prints MOVED lines for items found only outside AGENTS.md (14).
