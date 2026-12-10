# Design guide: proposals (G1-G8)

Written 7 Dec 2026 13:22 Berlin by the design-research child of `Design guide` (Maxi D56). Proposals only: nothing here is applied, nothing committed.
Checked against every line of `decisions.py list --ws "Design guide"`: D3 (picture-check hook stays on), D7 (real-app pictures only), Android = iOS, D31 (hook changes need Maxi's OK, flagged in G7b), D40 (Opus builds, Fable reviews), D21/D48 (weekly review reads the score), D36/D39 (no new always-loaded text), D16/D18 (the reviewer holds no emulator or app).

## What the code check showed (source reading only; no app was run, mockups v1-v4 not opened)
- Since D7 a mockup is the real app with real code. The style failures that remain are narrower: new JSX with made-up classes instead of an existing component, a redrawn "simple" copy of a big component, a control placed outside any existing row, wrong variant or colour, markers on the page, an untouched Android twin, and a build that drifts after approval.
- A parts list is practical. T3 web keeps its kit in `apps/web/src/components/ui/` (58 files). `ui/button.tsx` already has pill sizes (`sm-pill`, `icon-sm-pill`), `ui/badge.tsx` already has `info / warning / success / error`, tokens sit in `apps/web/src/index.css` (`--color-*`, `--radius-*`). The colours Maxi asked for in evidence 7 (running blue, needs-you yellow, done green) already exist as badge variants.
- "Put the chat bar here too" is hard in code, which explains evidence 7: `components/chat/ChatComposer.tsx` is 3,948 lines with one call site (`components/ChatView.tsx`) and a props block of about 135 lines. An agent that cannot mount it quickly draws a text box. The guide needs a reuse ladder with an honest "this needs a refactor" exit (M3). Compact modes exist already (`CollapsedComposerPromptPreview.tsx`, `CompactComposerControlsMenu.tsx`).
- T3 mobile has 61 `.android.tsx` twins against 11 `.ios.tsx`, and 279 `Platform.OS` uses in 106 files. That is where "Android kept the old card" (evidence 2) comes from, so the parts list gets a twins column.
- Pipeline Qt: `src/app/highlight_pipeline/theme.py` and `widgets/common.py` are the kit; 171 `setStyleSheet` calls in 31 files show existing drift.
- No `DESIGN.md` or `PRODUCT.md` in the T3 fork, so impeccable's setup pushes towards `init` and `document` there.

## Ranking (effect per cost) and recommended set

| Rank | Id | For Maxi, in one sentence | Always-loaded cost | Per-mockup cost |
|---|---|---|---|---|
| 1 | G1 | Before drawing, the agent lists every part it touches and which existing part of the app it comes from, and mounts the real thing instead of redrawing it. | 0 | 3-8 search/read calls, most of them already required |
| 2 | G2 | The method lives in one on-demand file under rework-real-ui; AGENTS.md gets no new line. | 0 lines (optional +9 words in a skill description) | 0 |
| 3 | G3 | On your existing apps impeccable may only check for defects, never restyle. | 0 | 0 |
| 4 | G4 | Design children get a short fill-in brief with your words and decisions pasted, never paraphrased. | 0 | 2 minutes of parent work |
| 5 | G6 | Every mockup round is tagged style or function, and the weekly review shows how many first mockups needed no style fix. | 0 | one flag on a command that runs anyway |
| 6 | G5 | A second agent that did not build the mockup checks it part by part before you see it, for big mockups only. | 0 | about 30-50k tokens, roughly 1-3 USD (estimate) |
| 7 | G8 | A short parts map per app so agents stop searching for the same components every time. | 0 | saves 3-6 calls |
| 8 | G7a | A small tool that reads the code diff and flags made-up colours, sizes and files that are not on the parts list. | 0 | one command, seconds |
| 9 | G7b | The existing picture-check hook also asks for the parts list (needs your approval). | 0 | none, but more blocked sends |

Recommended minimal set: G1 + G2 + G3 + G4 + G6, plus G5 with its trigger (big mockups and merges only). Cheapest possible: G1 + G2 + G3. Not now: G7b.

---

## G1. The method file (exact text)
Fixes causes A, B, E, F and the drift in evidence 8. Evidence: 1, 2, 7, 8; positive pattern 11, 12.
Lives at `C:/Users/maximilian/.codex/skills/rework-real-ui/reference/design-method.md` (new, on-demand, about 75 lines, about 1.4k tokens once per design session).
Risk: the parts list becomes a form filled in after the fact. Counter: M7 ties it to `git diff`, and G5 checks it against the pictures.

```markdown
# Design method: reuse first (read after step 1, before step 2)

Goal (Maxi D56, 7 Dec 2026): the first mockup needs no style fix. Maxi only changes what a thing does or where it sits. Everything that already exists looks exactly as it does in the app today.
Applies to mockups, UI changes, new pages in an existing app or site, and "put X here too".

## M1. One sentence, two lists
Write "Maxi asked: <his words>". Then:
- May change: only the elements his sentence names.
- Must stay: everything else on the screen (layout, header, nav, cards, spacing, type, colours, icons, copy).
Touching a must-stay item needs a one-line reason tied to the feature or a decision. Otherwise leave it.

## M2. Parts list before any edit
One row per element you add, move or change, plus each neighbour it touches. Save as `<mockup>.parts.md` beside the mockup page.

| # | Element | Status | Source: file, component, variant, tokens | Where in the step-1 screenshot | Platform twins |

Status: unchanged (neighbour, listed so it gets checked) / reused (existing component mounted as it is) / changed (existing component; name exactly what differs) / new (nothing in the app does this; name the sibling it is built from and why reuse failed).
- Search before deciding something does not exist: `rg` the visible text, the icon name and the neighbour's classes. Look in the app's kit first (see `parts-<app>.md`).
- Every row has a real file path. A "new" row has its sibling's path and a reason. If most rows are "new" on an existing screen you are redesigning: go back to M1.
- Mobile: list the `.android.tsx` / `.ios.tsx` twin and any `Platform.OS` branch of each row. Android = iOS means the twin gets the same change or gives way to the shared file.
- Maxi named a reference (screenshot, thread, screen): it is row 0 and every other row is checked against it.

## M3. "Put X here too": mount the real thing
Screenshot the screen where X lives today (step 1) so there is a picture to match. Then take the highest level that fits:
1. The whole screen or panel that already contains X (Maxi, 21 Nov: "the normal UI for everything just like any other thread ... minimized").
2. The same exported component, fed by the same store and hooks its current parent uses.
3. X is welded to its parent (T3 `ChatComposer.tsx`: 3,948 lines, one call site): extract the wiring into a shared wrapper on the branch. The original screen must look identical afterwards (step-4 compare of the original screen). Say the cost first: "reusing the real X here touches N files".
4. That refactor is outside the task: show the page without X and say in the notes what reuse needs. Never a simplified lookalike.
X keeps its behaviour (paste, attachments, pickers, shortcuts, states). A smaller version uses X's own existing compact or collapsed mode. Fewer features is a function choice for Maxi, never a rebuild.

## M4. New elements come from the app's kit
- Variant, size and colour only from existing variants and tokens. Status colours are picked by meaning from the existing set (running = the app's running colour), never by eye.
- Nothing raw in the diff: no hex colour, no arbitrary size such as `[13px]`, no inline `style`, no new `setStyleSheet` literal, no new font, radius, shadow or icon set. Icons come from the app's icon library, never emoji or Unicode glyphs.
- Shape follows the neighbours: same radius, height, padding, border and hover as the control beside it. Library defaults (square buttons, default selects, default scrollbars) are a mismatch.
- Labels match sibling labels in case, tone and length and say what the control does ("Show full question", not "Details").

## M5. Placement: into an existing slot
- A new control joins an existing row, toolbar, header or action group and uses that container's gap and alignment. Nothing floats; nothing gets its own new margin.
- The same kind of action sits in the same place on every card or row, apart from content choices (Open / Settle / Snooze together, never beside survey options).
- Check PC and phone width and the long-text case before the screenshot.
- Two placements both reasonable: show both as stacked variants with the same real component. Variants differ in placement or function, never in style.

## M6. What Maxi sees
- Frames show only the app: no dashed outlines, "new" tags, arrows, numbers or highlights inside a frame.
- Show before (step 1) and after (step 2) cropped to the changed strip, plus one full-screen after in context.
- Below the frames at most 4 plain notes: what changed, what was reused from where ("the chat bar is the real one from the thread page"), what is open, what is not proven yet.

## M7. Self-check before step 4
- `git diff --stat <base>`: every changed UI file is a row in the parts list. A file not on the list is reverted or added with a reason.
- Read the diff once for M4's raw values.
- In step 4's side-by-side, walk the parts list row by row: every unchanged and reused row looks identical to the reference.
- Run `reference/design-review.md` when its trigger applies.

## M8. After approval the mockup is the build
- Record the approval in Maxi's words: `decisions.py add --about "mockup approved: <page>" --note "branch=<b> sha=<sha>"`.
- The build continues from that commit. Maxi (20 Nov): "the exact approved mockups. No changes. Zero." Parts-list files change after approval only for a decision line; anything else you would improve goes to Maxi as an amendment.
- Before merge: explain `git diff <sha>..HEAD -- <parts-list files>` hunk by hunk, then the step-4 approved-vs-build compare.

## M9. The real app cannot be screenshotted
1. Fix the capture path first (isolated dev state, emulator backend; holder rule when another thread holds the emulator).
2. Still blocked on one platform: deliver the platforms that work, make the code change for the blocked one too, and write "<platform>: not proven yet, blocked by <what>".
3. An older screenshot may appear only as "before", labelled with its date and version, never as "after".
4. Never a hand-built page, a harness render, copied CSS, or an edited screenshot with the new part pasted in.

## M10. No existing app (new site or product)
Get a named reference first (a screen of Maxi's own apps or a site he names), record it as a decision, and run M2 against it. impeccable's new-work flow is allowed here only.

## M11. Score
Record Maxi's feedback on every mockup round with `decisions.py add ... --note "mockup=<file> round=<n> kind=style|placement|function|content|approved"`. A style item is a reported mistake: find which step above was skipped or missing and fix this file in the same session.
```

Worked example (evidence 1, home mockup v2, paths verified in the T3 fork except where marked):

| # | Element | Status | Source | Twins |
|---|---|---|---|---|
| 1 | Header icon buttons | unchanged | `ui/button.tsx`, size `icon-sm-pill` | mobile header (not checked) |
| 2 | Checklist button | reused | existing Checklist pill (path not checked), `ui/button.tsx` size `sm-pill`, in the header row | not checked |
| 3 | Composer | reused | `chat/ChatComposer.tsx` through `ChatView.tsx` wiring (M3 level 1 or 3) | `apps/mobile/src/components/Composer*.tsx` |
| 4 | Running / Approve badges | reused | `ui/badge.tsx` variants `info` / `warning` | `components/StatusPill.tsx` |
| 5 | Open / Settle / Snooze | changed: one action group at the card's right | existing card buttons, same gap as the card footer | per feature folder |
| 6 | P1-P3 label | new | sibling `ui/badge.tsx` `outline`; no priority label exists | same |

All five style complaints in the v3 brief (lines 11-15) map to a row or to M5/M6.

## G2. Where it lives and the pointer
Fixes cause B without adding always-loaded text. `rework-real-ui/SKILL.md` stays the entry point (AGENTS.md l.22 already forces loading it); step numbers stay, because the hook README and AGENTS.md cite "step 4" and "3b".
Diff for `C:/Users/maximilian/.codex/skills/rework-real-ui/SKILL.md`:
```diff
 l.19 - Open the component source you will change (...) and the sibling screens it must match.
+- Then read `reference/design-method.md` and write the parts list (`<mockup>.parts.md`) before step 2. For "put X here too", also screenshot the screen X lives on.
 l.22
-... If building it first is truly impossible, say so and show only real screenshots with the change marked, never a redraw.
+... If building it first is truly impossible, say so and show only real screenshots with the change described beside them, never a redraw (design-method M9).
 l.24-25
-## 3. Change only what the feature needs
-Keep layout, components, spacing, type and colours. Every changed part traces to the feature or a decision line. Android uses ...
+## 3. Change only what the feature needs (method: reference/design-method.md)
+Follow M1-M9 there: may-change / must-stay lists, parts list, mount the real component for "put X here too", new controls from the app's kit and into existing slots, no markers inside frames, build = approved mockup. Keep layout, components, spacing, type and colours. Every changed part traces to the feature or a decision line. Android uses ...
 l.41-42
-- Every design child brief contains the `decisions.py list` output verbatim and steps 1-4.
+- Every design child brief is the filled-in `reference/design-brief.md` (decisions verbatim, never paraphrased).
-- Every UI review brief requires the reviewer to run step 4 and attach the PNG paths. ...
+- Every UI review brief requires the reviewer to run step 4, attach the PNG paths and, when its trigger applies, fill in the element table from `reference/design-review.md`. ...
```
AGENTS.md: no change (0 lines). Optional, +9 words in the always-loaded skill description: after "a screen that already exists" add "or a new page or element in an existing app".
Cost: SKILL.md grows by about 3 lines (on-demand). Risk: agents skip the reference file. Counter: it is named in steps 1, 3 and 5, in the brief (G4), and G6 shows whether style rounds fall.

## G3. impeccable on existing apps: checks only
Fixes cause C (evidence 13; contributor, not the only cause). Three one-line guards, because the override at SKILL.md l.8 is the first thing read and `craft-floor.md` is the last ("read immediately before any UI edit").
1. `impeccable/SKILL.md` l.8, replace with:
   > Maxi override (6 Dec 2026, widened by D56): for any existing screen, any mockup for Maxi and any UI change or new page in his apps and sites, load rework-real-ui first and follow it and its reference/design-method.md; they win over everything below, including "dream big", the craft floor and new-work. There, only `audit`, `critique`, `harden`, `adapt`, `optimize`, `clarify` and `polish` may run, and their findings are reported, not applied, unless they fall inside the task's may-change list. `bolder`, `overdrive`, `delight`, `colorize`, `typeset`, `layout`, `animate`, `quieter`, `distill`, `generate`, `live`, `shape`, `craft`, new-work, `init`, `document` and `extract` run only when Maxi's own words ask for a new look or a new product. Never write PRODUCT.md, DESIGN.md or `.impeccable` files into his repos and never switch on the impeccable hook unasked.
2. `impeccable/reference/craft-floor.md`, new line 2:
   > Maxi override: on an existing app or site this file is a defect checklist only (contrast, states, overflow, copy, no emoji icons). The app's own components, tokens, radii, cards, fonts, greys, scrollbars, selection colours and motion win over every line here. See rework-real-ui/reference/design-method.md.
3. `impeccable/reference/new-work.md`, new line 2:
   > Maxi override: not for Maxi's existing apps or sites unless his own words ask for a new look; use rework-real-ui.
Lines that conflict with matching an existing app: SKILL l.10, l.13-14 ("award-winning design director", "Go all out", "Dream big and bold"); craft-floor l.9 (secondary text "never gray"), l.13 (one authored motion moment), l.15 (theme selection, caret, scrollbars, focus rings), l.25 (same-size cards are "lazy"; T3 Home is same-size cards), l.27 (eyebrow ban), l.39 (no system display face), l.45 (card radii 12-16px; the apps use `--radius` tokens and full pills), l.50 ("when torn between refined and committed, commit").
Lines that agree with Maxi and stay useful: craft-floor l.40 (no emoji or glyphs as icons, evidence 1), l.14 (states), operate.md l.36/48/61 (same button shape everywhere, consistency over surprise), polish.md l.14 (a one-off should be replaced by the shared component).
Survival: impeccable is a vendored skill (v4.3.1); an update overwrites the three lines. So the rule's home is our own design-method.md, and the weekly review gets one check: `rg -c "Maxi override"` over the three files must give 3. Second check in `thread_review.json` (existing format, `unless_recent`): a Skill call loading impeccable with no rework-real-ui load before it.
Cost: 3 on-demand lines, 2 config entries. Risk: a real greenfield job gets throttled; M10 keeps that door open with Maxi's words.

## G4. Design-child brief template (exact text)
Fixes cause D (evidence 2: "Android = iOS" became "the web card"). Lives at `rework-real-ui/reference/design-brief.md` (about 20 lines, on-demand).
```markdown
# Design brief: <feature> (<workstream>)
Maxi asked (his words, with date): "<...>"
Decisions: paste the `decisions.py list --ws <ws> --project <p>` output verbatim. No summary. If a line needs interpreting, quote it and add "Parent's reading: ...".
Reference Maxi named (screenshot, thread, screen), or "none named": <...>
Screens and platforms: <app, route or screen; web PC / phone-web / Android / iOS>
For "put X here too", X lives today on: <screen>
May change: <only what his sentence names>
Must stay: everything else on those screens.
Open choices to show as stacked variants (placement or function only): <...>
Base: <repo, branch, commit>. Isolated dev state: <test-t3-app / test-t3-mobile / ...>. Staging: <workspace>/staging/<Workstream>/
Do: rework-real-ui steps 0-4 and reference/design-method.md M1-M9. impeccable: check-only commands.
Hand back: mockup page path, `<mockup>.parts.md`, before/after and side-by-side PNG paths, branch and sha, the "not proven yet" list. The child never links anything to Maxi.
```
Cost: the parent fills about 10 fields. Risk: low.

## G5. Independent element-by-element review (exact text)
Fixes cause G (evidence 2: relinked "as matching" without opening it). Lives at `rework-real-ui/reference/design-review.md` (about 25 lines, on-demand).
```markdown
# Design review: part by part
When: before the first link to Maxi if the mockup is a new page or screen, a "put X here too", or has more than 3 changed/new rows; and before every UI merge (approved mockup vs build). Smaller mockups: the builder's M7 and the picture-check hook are enough.
Who: a fresh child that did not build it, Fable on high effort (Maxi D40: Fable reviews). It gets Maxi's words, the decisions list verbatim, the parts list, `git diff <base> -- <ui paths>` and the before/after PNG paths per platform. It starts no app and opens no emulator.
Output: one row per parts-list row and per element that looks different between before and after.
| Element | Listed as | Verdict: identical / differs / missing | Evidence (PNG region or diff line) |
Checks:
1. Every visible difference between before and after is on the parts list. An unlisted difference fails.
2. Each "reused" row: the diff mounts the named component (no new markup or CSS that redraws it) and it looks as on its source screen.
3. Each "changed" or "new" row: the variant and tokens exist in the named file; no raw values in the diff (M4).
4. Placement: inside an existing container, edges aligned with neighbours, same action in the same place on every card.
5. Android against iOS / phone-web: same card, same controls; twins handled.
6. No markers inside frames; at most 4 notes below.
7. Each decision line: met / not met / does not apply, with the picture or line that shows it.
8. Function, kept separate from style: does the mockup show what Maxi's sentence asked for?
PASS only with no "differs", "missing" or "not met". The builder fixes; a re-check is a new run that gets only the failed rows.
```
Cost: about 30-50k tokens per run (fresh child plus 6-10 picture reads), roughly 1-3 USD; an estimate, not measured. Zero for one-strip mockups like evidence 12. Risk: review cost on work that would have passed; the trigger keeps it to big mockups and merges.

## G6. Measuring "first mockup needed no style fix"
Lets D21/D48 show whether the guide works. No new tool, no new file.
- Recording: Maxi's mockup feedback is recorded with decisions.py already. Add the note from M11: `mockup=<file> round=<n> kind=...`. Kinds: style (how an existing or reused part looks: colour, shape, size, spacing, font, icon, wrong component, markers, platform mismatch), placement, function, content, approved. One message can carry several kinds.
- Weekly review: `thread_review.py` reads decisions (scan.json already has a `decisions` key) and adds to `metrics.jsonl`: `mockups: {linked, first_try_style_clean, style_rounds, rounds_to_approval}`. Report line: "Mockups: N shown, K needed no style fix on the first try (target: all), R style rounds".
- Cross-check against self-grading: count Maxi messages that follow a mockup link and match `match|looks?|ui|design|colou?r|style|freehand|rounded|sloppy|from scratch`; the review reads 5 samples and corrects wrong kinds (its own lesson R2).
- Each style item gets a cause (no parts row, not reused, raw value, wrong slot, marker, platform twin, impeccable taste, brief paraphrase, capture fallback) and the fix goes into design-method.md the same session.
- Known starting point from the analysed cases, not a measured rate: evidence 1, 2, 7, 8 failed on style; 11 and 12 were clean.
Cost: about 20 lines in thread_review.py, 1 line in the weekly-thread-review skill. Risk: owners forget the note; the cross-check exposes that.

## G7. Optional tool and hook support
G7a. Tool `tools/ui_diff_lint.py` (no hook; about 90 lines plus a JSON config per app). Reads `git diff <base>` and `<mockup>.parts.md`. Prints changed UI files missing from the parts list, added lines with raw values (hex colours, `[..px]`, inline `style`, `setStyleSheet(` literals), and touched files whose `.android.tsx` twin is untouched. Only added lines count, since the existing code has legitimate cases (`ui/button.tsx` uses `text-[11px]`). Output is a list the builder answers, not a block. Cost: about an hour of agent work once; seconds per mockup. Risk: false positives.
G7b. Hook change, NEEDS MAXI'S EXPLICIT APPROVAL (D31): `mockup-receipt-check` also requires `<page>.parts.md` beside a linked mockup page (and zero unanswered lint items if G7a exists). About 20 lines in `check-mockup-receipt.cjs` plus 2 tests; same hook, same fail-open; D3 stays as it is. Cost: more blocked sends on top of last week's 56 top-level and 149 child hook blocks (Maxi: "We have too many hooks"). Recommendation: leave off; propose it again only if the G6 numbers show 2 or more mockups linked without a parts list.

## G8. Parts map per app
Saves the repeated search in M2 and keeps agents on the same components. Files `rework-real-ui/reference/parts-t3.md` and `parts-pipeline.md` (about 25 lines each, on-demand), seeded with what this research verified:
- T3 web: kit `apps/web/src/components/ui/` (button, badge, dialog, menu, popover, select, sheet, toast, tooltip, ...); `ui/button.tsx` sizes and variants (pills `sm-pill`, `icon-sm-pill`; radius from `--control-radius`); `ui/badge.tsx` status variants; tokens `apps/web/src/index.css`; composer `components/chat/ChatComposer.tsx` (one call site, `components/ChatView.tsx`), compact parts `CollapsedComposerPromptPreview.tsx`, `CompactComposerControlsMenu.tsx`.
- T3 mobile: `apps/mobile/src/components/` (`Composer*.tsx`, `StatusPill.tsx`, `NewThreadButton*.tsx`), screens under `src/features/<area>/`, tokens `apps/mobile/global.css` and `generated-uniwind-themes.css`, 61 `.android.tsx` twins.
- Pipeline Qt: `src/app/highlight_pipeline/theme.py`, `widgets/common.py`; do not add `setStyleSheet` literals.
Rules: files and component names only, no line numbers; verify with `rg` before use; each mockup appends the rows it verified.
Cost: small. Risk: goes stale; the verify rule covers it.

## Open points for the owner
- Not proven yet: nothing here was tried on a live mockup. A fair first test is one real "put X here too" task run with G1-G4.
- How the Pipeline Qt app is captured under D7 is outside this file (capture process is rework-real-ui's existing part).
- Codex has no receipt hook (hook README, Limits), so G1-G5 are the only guard there.
