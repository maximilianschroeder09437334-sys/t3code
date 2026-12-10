# Design guide STATE

Workstream: `Design guide` (Maxi D56, 7 Dec 2026 13:11). Checklist #206. No staging folder (guidance work in ~/.codex).
Notion log: skipped (project-log covers Pipeline and T3 Code only).

Goal (D56, Maxi's words in decisions.py): a design guide so the first mockup is usable with no style fixes,
only function/placement changes. Agents look at the parts they rebuild, change only what the feature needs,
keep the rest. "Implement X here too" (e.g. the chat bar on another page) reuses the existing component
instead of building it from scratch. Order Maxi set: 1) analyse threads, 2) Fable on xhigh proposes changes,
3) Maxi picks, 4) apply.

## Done (thread 453ce1b9, 13:09-13:20)
- Read rework-real-ui (43 lines, 6 Dec), impeccable SKILL.md head + craft-floor.md head, design decisions
  (D1 Android = iOS, D3 picture-check hook on, D7 real-app pictures only, D17 #142 "Looks right").
- Searched threads in T3 Code Hooks, Pipeline (git), Desktop projects for "mockup".

## Evidence so far (thread, time, what went wrong)
1. Home one-page mockup, T3 next features `mcp:804b01ae` 6 Dec 01:40-03:10. v1 freehanded; Maxi 01:48:
   "Look at the way it is right now and then fucking rework from there ... You just fucking freehand that
   shit or what? ... it needs to match the fucking UI design". v2 also rejected. His v2 fix list is in
   `C:/Users/maximilian/Desktop/EDITING/highlight editing pipeline app/git/staging/T3 next features/brief-home-mockup-v3.md`
   lines 12-18: Checklist button floating / looked like a plain emoji; header icon buttons drawn with dashed
   outlines and "new" tags (change markers); composer not the real one; Running/Approve colours off; card
   actions not in one place, Snooze looked like a survey choice; unclear "Details" label. Mockups v1-v4 in
   `.../staging/T3 next features/mockups/one-page-home*.html`.
2. Survey close #142, `mcp:0e6c43f6` 6 Dec 19:11 and `mcp:launch:7ce44284` 21:31: Android column kept the
   old Android card although Maxi said Android = iOS ("didnt i say the survey should look identical to ios
   on android tf?"); the brief paraphrased it as "the web card" (decision lost in the brief); agent re-linked
   it as matching without opening it; stray "W" over the chat box. Same evening: "half the htmls arent
   scrollable ffs" (mockups inlined the app stylesheet with body overflow hidden). Led to D7 + rework-real-ui.
3. Creator install page v2 `mcp:98a1a7aa` 4 Dec 20:30: first a text-only mockup ("lazy"), then rejected,
   mostly on function (Android install path), not style.
4. Creator landing page `mcp:launch:fca89be8` 6 Dec 23:20: built at /welcome from the sign-in page; agent
   itself found oversized inline links (button styling leaking) and a note meant for Maxi in visitor copy.
   Maxi's reaction NOT read yet: successor `mcp:daa58d94` (title "landing mockup linked").
5. Older, not read yet: Pipeline 1440p `mcp:launch:9cd0c9b2` 16 Nov ("That UI mockup is also shit");
   PC Monitor `mcp:c471cf14` 20 Nov (Close should be a rounded X, buttons top right, "should match the UI");
   T3 update .16 `mcp:launch:52936cfd` 21 Nov ("low quality. The first mockup ...").
6. Good examples (to learn what worked, NOT read yet): "Make Full File Editing Smooth" `0e0d36ab` 20 Nov
   09:00 ("the last new mockup is perfect"); Review timeline v0.2.27 `mcp:32d8994a` 23 Nov ("mockup approved").

## Root-cause hypotheses (to confirm, then hand to Fable)
- A. No required "reference inventory": nothing forces the agent to list which existing components/tokens it
  reuses (file path per element) before drawing; rework-real-ui says "built from existing components" in one
  line only. The chat-bar-on-another-page case is exactly this.
- B. Current rules are process/proof heavy (screenshots, compare hook, receipts) but thin on design method:
  how to place a new element on the existing grid, how to pick tokens, what "change only what is needed"
  means element by element.
- C. impeccable (v4.3.1) pushes own taste ("dream big and bold", craft-floor bans like "same-size cards",
  "theme scrollbars/selection") which conflicts with matching an existing app; its override line sits at the
  top of SKILL.md and is easy to lose once craft-floor.md is loaded. Check `git log skills/impeccable` for when
  it arrived/changed vs when Maxi says quality dropped ("it was fine before").
- D. Briefs paraphrase Maxi's decisions (fixed in part by decisions.py on 6 Dec).
- E. Change markers/annotations inside UI frames make mockups look unlike the app.
- F. When the real app can't be screenshotted (pairing token, emulator), agents fall back to old screenshots
  or hand CSS.
- G. No independent design reviewer with an element-by-element "unchanged vs changed vs reference" checklist;
  the builder grades itself.

## Next
1. Finish analysis narrowly: items 4-6 above, `Agent rules fix: audit rules and skills` `mcp:launch:4d4dbdb8`
   final report (what it changed 6 Dec), reviews/STATE.md (weekly review, 7 Dec) for overlap.
2. delegate_task to Fable (claude-fable-5-2) reasoning effort xhigh, role design/research, with a digest
   (evidence + hypotheses + file:line pointers + decisions.py list verbatim). Ask for concrete proposed
   changes: the guide's content, where it lives (rework-real-ui rewrite vs new reference), impeccable limits,
   brief template for design children, review checklist, AGENTS.md pointer line. Proposals only, no edits.
3. Put the proposals in a self-contained page or .md in this repo, link it to Maxi, survey which to adopt.
4. Apply the chosen changes, commit and push, report.

## Owner change
- 13:12 successor `mcp:launch:b844da1e` took over (predecessor 453ce1b9 settled). Board owner registered.

## Evidence added by successor (analysis step 1 finished)
7. T3 update .16, Claude session 14b835cb (pipeline-app-git), 21 Nov 16:59, Maxi: "Why is the UI different from what
   it looked in the reference? ... I also can't paste text in the start thread box ... It should be the same UI as
   fucking in the normal thread ... the drop down for creating or selecting a new project looks like fucking 2012 and
   the UI just has ... an only text bar and a start thread ... It should be the same UI that we have anywhere else to
   work in a thread ... we had a ref that looked better than that". 17:14: "it should be the normal UI for everything
   just like any other thread ... minimized". 17:23 on mockup v3: "obviously they are low quality. The first mockup"
   then only function/colour notes (counts, hide zero, running blue / needs-you yellow / done green).
   => the exact "reuse the existing component" failure (new composer drawn instead of the thread composer).
8. PC Monitor `mcp:c471cf14`, 20 Nov 19:43/19:52: built app drifted from the approved mockup. Maxi: "I want it to be
   an exact visual ... the exact approved mockups. No changes. Zero ... Close button should both be in the top right
   corner ... just an X ... rounded ... should match the UI ... none of these squared bullshit". => build-to-approved
   mockup fidelity, and new controls must use the app's existing shape language (rounded), not defaults.
9. Creator landing `mcp:daa58d94`: no reaction from Maxi in that thread (settled, "idle until Maxi looks"). Built from
   the sign-in page with real screenshots; agent self-reported a match. Outcome unknown, not evidence either way.
10. Pipeline 1440p `mcp:launch:9cd0c9b2` (Codex, 5415 items): too big to scan cheaply; skipped. Quote stays as in item 5.
11. GOOD 1 "Make Full File Editing Smooth" `0e0d36ab` / session 430a8b13, 20 Nov: Maxi gave a screenshot + reference
    thread and said "Don't make it look too vibe-coded ... Make it match the app's style". All later rounds were
    function only (one Farming track, sidebar detail, frames on clips, voice events purple for contrast); 09:00:
    "the last new mockup is perfect, we don't need any more mockups, lets build it". Then: "the design is not to be
    changed from our mockups tho". => worked because a concrete reference was named and matched; rounds were function.
12. GOOD 2 Review timeline v0.2.27 `mcp:32d8994a`, 23 Nov: agent first "Found the current zoom control ... Reading it
    now to draw the mockup", then a before/after of ONLY the transport row; approved first time. => read the existing
    control, mock only the changed strip, show before/after.
13. impeccable history: in the repo since the first backup commit 9131c3a (22 Nov); craft-floor.md mtime 21 Sep 2026
    (installed long before). Override line added 6 Dec (9c8a631), descriptions trimmed 7 Dec (abf7cc6).
    Claude sessions that loaded impeccable, by file date: 21 Nov 1, 22 Nov 1, 27 Nov 2, 1 Dec 9, 2 Dec 5, 3 Dec 3,
    6 Dec 1. => usage spiked 1-3 Dec, right before the 6 Dec "sloppy" complaints; supports hypothesis C (impeccable
    taste applied to existing-app work) as a contributor, not the only cause (7 and 8 happened before the spike).
14. Overlap check: "Agent rules fix: audit rules and skills" `mcp:launch:4d4dbdb8` handed off to "real-app pictures
    only + emulator" `mcp:launch:6cb3205a`, which created rework-real-ui (c614462), the mockup receipt hook (D3) and
    D7. Weekly review (reviews/STATE.md) touched mockups only for its own report page + guidance trim (abf7cc6 moved
    mockup page rules into rework-real-ui 3b). None of them covers design METHOD (reference inventory, reuse, grid,
    what may change), which is this workstream's gap. Do not duplicate the screenshot/receipt process.

## Confirmed hypotheses
A (no reference inventory / reuse rule): confirmed by 1, 7, 8. B (process-heavy, method-thin): confirmed by reading
rework-real-ui (steps 0-5 are capture/compare; "Change only what the feature needs" is 2 lines, step 3).
C: partly (13). D: confirmed earlier (2). E: confirmed (1). F: earlier (2). G: no independent element-by-element
review anywhere (rework-real-ui step 5 asks reviewers for picture compares only).
Positive pattern (11, 12): named reference, read the existing control first, change one strip, before/after.

## Next (updated)
1. DONE analysis. 2. Fable xhigh proposals (delegate_task). 3. Page + survey. 4. Apply.
- 13:17 Fable child started (claude-fable-5-2, effort xhigh, role design, async): taskId
  node:delegated-task:command%3Amcp%3Ae5ccb08c-9ad8-4629-b4ea-3c0fd96e5aca%3Adelegate-task%3Acee21190-d393-4c9d-8763-0f1332161d3d
  It writes reviews/design-guide-proposals.md (uncommitted) and returns ids + minimal set. Proposals only, no edits.
  Next when it reports: build Maxi's page (reviews/, mockup_check PASS if HTML), link, maxi_editing check, D18, survey.
- 13:2x Fable DONE: reviews/design-guide-proposals.md (221 lines, committed by owner). G1 method file
  rework-real-ui/reference/design-method.md (M1-M11: may-change/must-stay, parts list <mockup>.parts.md, "put X here
  too" reuse ladder, kit-only values, existing slots, no markers in frames, build = approved mockup, capture fallback,
  score); G2 placement + rework-real-ui diff (no AGENTS.md line); G3 impeccable check-only on existing apps (3 override
  lines + weekly check); G4 design-brief.md template; G5 Fable part-by-part review for big mockups/merges (~1-3 USD,
  estimate); G6 style/function score in decisions.py notes + weekly review metric; G7a ui_diff_lint.py tool; G7b hook
  also requires parts list (needs Maxi OK per D31, Fable advises against now); G8 parts maps per app.
  Fable's minimal set: G1+G2+G3+G4+G6 + G5 with trigger; cheapest G1+G2+G3. Not proven yet on a live mockup.
- 13:2x Owner hit the 150k steer: handing off. Successor does: page for Maxi -> mockup_check PASS -> send_to_user link
  -> maxi_editing.py -> D18 free -> one survey -> decisions.py add -> apply picks -> push -> board -> checklist #206.

## Owner change 2
- 13:25 successor `mcp:launch:34e7fe1a` took over (predecessor b844da1e settled; Fable child migrated, finished).
- 13:3x Page for Maxi: reviews/design-guide-proposals.html, built from the weekly review page (same stylesheet copied
  verbatim, same header/tiles/card/facts/status chips). mockup_check PASS 390/820/1280; own headless screenshots
  (PC, phone, phone dark) checked, never shown. Next: link via send_to_user -> maxi_editing.py -> survey -> decisions.py
  add -> apply picks.
- 13:28 page linked (send_to_user). Survey 1: Maxi "summarize pls" (D58) -> short summary posted -> survey 2: picks
  G1+G2, G3, G4, G6, G5 (D59) + "idk, do the others also make sense?"; chat 13:46 "if they make sense add them" (D60).
  Owner judgment (D60): G8 yes (G1 M2 points to parts-<app>.md; cheap), G7a yes (advisory, mechanises M7/G5 raw-value
  check, saves reading diffs), G7b NO (hook change; no evidence parts lists get skipped yet; Maxi "too many hooks";
  revisit when G6 shows >=2 mockups linked without a parts list).
- 13:5x APPLIED (commit below): G1 skills/rework-real-ui/reference/design-method.md (Fable text + M7 lint line, M8/M11
  exact decisions.py commands with --note kinds); G2 rework-real-ui/SKILL.md steps 1, 2, 3, 5 (no description change, no
  AGENTS.md change); G3 impeccable SKILL.md l.8 + craft-floor.md + new-work.md override lines; G4 reference/design-brief.md;
  G5 reference/design-review.md; G8 reference/parts-t3.md + parts-pipeline.md (paths verified in C:/t3s/ours-base and the
  Pipeline repo); G6+G3 checks: thread_review.py mockup score (metrics.jsonl "mockups", "guards_missing"; digest line
  "Mockups (D56 score ...)") + thread_review.json file_guards (3) + check impeccable-before-rework. JSON valid, py parses.
- OPEN (successor): G6 weekly-thread-review SKILL.md line + small test run of thread_review.py; G7a tools/ui_diff_lint.py
  (+ ui_diff_lint.json) build + test; final commit/push, board post --to all, board to "Weekly review", checklist 206 done.

## Owner change 3 (FINISHED)
- 13:50 successor `mcp:launch:b4c30a7d` took over (predecessor 34e7fe1a; settle retried, it was still running).
- G6 done: weekly-thread-review SKILL.md step 2 bullet "Design score (D56)" (Mockups line into week trend, cross-check
  vs up to 5 Maxi replies, GUARD MISSING -> restore from git). Tests: real score block exec'd on fake decisions
  (style r1 / function r1 / approved r1 / mixed-case pipe kinds / no-mockup notes) PASS; file_guards present/absent/
  missing-file PASS; scan --days 1 --limit-files 40 --no-history exit 0, digest line 11 = Mockups line, metrics has
  "mockups" + "guards_missing" (0 guards missing). Test output deleted.
- G7a done: tools/ui_diff_lint.py + ui_diff_lint.json (globs, Qt content marker for Pipeline .py, token files, raw-value
  regexes, twins, max_raw_lines_per_file 5). Exit 0 with items, exit 2 only when it could not check (unknown is not
  clean). Tested read-only: T3 fork HEAD~8 (11 items, all real: h-[44px], style={{, max-[440px]; parts mention match 0
  unlisted), a519888fdb~1 (twin: CustomSnoozeSheet.android.tsx changed, CustomSnoozeSheet.tsx untouched), Pipeline
  HEAD~15 (119 real raw hex/setStyleSheet; .agents junction and workflow/ report pages skipped after first run).
- G7b NOT added (hook change; no evidence parts lists get skipped; Maxi "too many hooks"). Revisit when the weekly
  Mockups line shows >=2 mockups linked without a parts list.
- First live test (suggested, not run): one real "put X here too" task, e.g. the chat bar on another T3 page, following
  design-method M1-M11 with decisions notes `mockup=<file> round=<n> kind=<...>`; first score in the Monday review 14 Dec.
- 8 Dec 00:12 Maxi asked: did any thread design since the guide, and is it better? Checked 69 transcripts since 7 Dec
  13:55. One design job ran under the guide: the Farming recall builder (91f339ba -> d69fdba5) moved the DaVinci farming
  button to the bottom row and added a Tool dropdown. It read design-method and wrote index.parts.md ("Tool row built
  from the Type row, same .field + select, no new CSS") with before/after captures of the real popup. It did NOT run
  ui_diff_lint, and no `mockup=` note was written. Maxi asked for no style fixes; his feedback was functional (D70). But
  the owner said "installed, sits in the bottom free row" without a Resolve capture. The button drew 0 pixels (Electron
  paint bug) and Maxi had to ask at 23:16 where it was (D69); fixed 00:04. The landing page mockup re-linked 00:10
  (Creator upload) was built 6 Dec, before the guide. No T3 UI design. Verdict: too early, 1 job; style was clean,
  real-app proof was missing.
- Fixes (commit below): parts-pipeline.md Resolve-plugin proof line (capture in Resolve's own Electron, hidden,
  PrintWindow, else not proven yet); thread_review.json check `mockup-linked` (info: send_to_user with .html + mockup/
  proof; 1-day scan: 3 hits = farming proof + landing x2); weekly skill compares it with the score (unscored mockups).
- 8 Dec ~00:20 Maxi (voice, recorded in decisions.py): the farming button design is "a really good design", it matches; "I guess it did work". Pipeline theme inside DaVinci is fine (same theme as his rig monitor). First data point for the 14 Dec review: 1 job under the guide, no style fixes needed.
- 8 Dec 00:40 Maxi tested in Resolve: the farming button shows. New orders D86-D88 (#210-#212) relayed to the Farming recall owner 7cbc4418. Overnight mode D89 sent to the running owners (7cbc4418, e040fea6, ff026827, watchdog 0df5b27b) and the board (--to all). No pending surveys in those threads.
