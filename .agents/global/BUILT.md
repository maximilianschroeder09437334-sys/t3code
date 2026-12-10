# BUILT: small things built for Maxi on this PC

Agents: search this file first (`rg -n -i <keyword> C:/Users/maximilian/.codex/guidance/global/BUILT.md`) when Maxi asks "what is this / why is this broken" about a task, process, startup item, plugin or file. Add or update an entry before marking done anything that leaves something running, installed or changed on the PC outside a project repo with its own README (rule: global AGENTS.md, Working rules, "Built-things registry"): scheduled tasks, startup/Run entries, services, background/tray processes, watchers, hooks, app plugins/scripts/extensions, changed app settings or config, registry, firewall or driver changes, small helper tools Maxi uses. Test: "Could Maxi run into this in a year (Task Manager, startup list, an app, an error) without knowing where it came from?" If yes, list it; one-off reports, research and in-repo code with its own docs don't need it unless they also install something on the PC. Never delete entries; set Status: removed.

Thread link base: `https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/<threadId URL-encoded>`. Origins of things built before T3 (before ~Nov 2026) are in Codex sessions under `C:/Users/maximilian/.codex/sessions/YYYY/MM/DD/` (`.jsonl.zst` files are zstd-compressed, so search them with Python, not plain rg); Codex history starts 16 Sep 2026, so older things have no session log.

Backfilled 5 Dec 2026 from scheduled tasks, Run keys, Startup folders, services, DaVinci/OBS plugin folders and T3 thread search; "not verified" = not checked on disk or in a thread.

## Index
| Entry | What it is | Status | Keywords |
|---|---|---|---|
| [G Hub RAM cap](#g-hub-ram-cap) | Job Object RAM limit on Logitech G Hub + auto-restart | active | ghub, lghub, lghub_agent, logitech, yeti, ram cap |
| [OBS No-Game Guard](#obs-no-game-guard) | Blocks the OBS clip ring when no game runs; 30-day watchdog | active | obs guard, no-game, obs_guard, deny ace, ring |
| [OBS game clip ring](#obs-game-clip-ring) | OBS records a 60-min disk ring while a game runs; Speed Editor saves clips | active | obs, game clips, ring, GameClipManager, branch output |
| [Game Clip Status Overlay](#game-clip-status-overlay) | In-game HUD showing OBS/ring status | active | overlay, GameClipStatusOverlay, hud |
| [OBS REC badge](#obs-rec-badge) | Red "REC" line/badge while OBS records | active | rec, badge, recording indicator |
| [Speed Editor game controls](#speed-editor-game-controls) | DaVinci Speed Editor drives Discord mute + clip saves in games | active | speed editor, SpeedEditorController, discord mute |
| [Monarch display toggle](#monarch-display-toggle) | Keeps monarch-desktop running hidden | active | monarch, monarch-desktop, display toggle |
| [FlowLite tasks](#flowlite-tasks) | Local dictation app autostart, keepalive, VRAM free | active | flowlite, dictation, whisper, vram, keepalive |
| [Mobile Hotspot auto-start](#mobile-hotspot-auto-start) | Turns Windows Mobile Hotspot on at logon/resume | active | hotspot, Maxi-MobileHotspot-AutoStart |
| [Sunshine remote streaming](#sunshine-remote-streaming) | Sunshine service for Moonlight on iPad + faster stream mouse | active | sunshine, moonlight, ipad, stream mouse, tailscale |
| [Chroma server autostart](#chroma-server-autostart) | Starts a local Chroma vector DB at logon | removed | chroma, AutoStart-Chroma, 8100 |
| [Ollama autostart task](#ollama-autostart-task) | Starts Ollama at logon (elevated) | removed | ollama, AutoStart-Ollama |
| [Creator upload agent task](#creator-upload-agent-task) | Background agent of the creator-upload project | active | creator-upload-agent, run_agent.pyw |
| [Rust Wiki weekly skins task](#rust-wiki-weekly-skins-task) | Pipeline weekly Rust Wiki skin snapshot | active | rust wiki, skins, rustwiki_weekly_update |
| [Usage Guard](#usage-guard) | Internet online-time quota tray app (July 2026) | removed | usageguard, usage_guard, quota, curfew |
| [Codex Software Update Worker](#codex-software-update-worker) | Per-user software update queue | disabled | software_update_manager, worker.ps1 |
| [OBS record hotkeys removed](#obs-record-hotkeys-removed) | Alt+F5 / Alt+F8 OBS hotkeys cleared | active (setting change) | alt+f5, alt+f8, hotkeys, basic.ini |
| [Edit Timer](#edit-timer) | DaVinci editing time tracker synced to Notion | active | edit timer, notion, time tracker, edit_timer.pyw |
| [Edit Quest](#edit-quest) | Gamified quest strip over DaVinci (XP, combo, breaks, Stuck tips) | active | edit quest, quest strip, gamify, edit_quest.pyw |
| [Music Ducking](#music-ducking) | Auto music ducking/levels panel for DaVinci + export limiter | active | music duck, ducking, panel.pyw, musicduck, limit.py, limiter |
| [Media Pool Router](#media-pool-router) | DaVinci Workflow Integration that sorts the media pool | active | media router, mediarouter, workflow integration |
| [Friends blur reveal](#friends-blur-reveal) | DaVinci Fusion comp blurring the friends list | active | friends blur, fusion, power bin, steam id |
| [Pipeline DaVinci Utility scripts](#pipeline-davinci-utility-scripts) | resolve_*.py scripts in DaVinci Scripts/Utility | active (not verified) | resolve_autocut, resolve_import, fusion scripts |
| [Finish T3 update shortcut](#finish-t3-update-shortcut) | Desktop .cmd that finishes a T3 update | active | finish t3 update, cmd |
| [T3 build prerequisite installer](#t3-build-prerequisite-installer) | Desktop .cmd/.ps1 for Visual Studio build tools | active (one-shot) | Install-T3-Build-Prerequisite, visual studio |
| [T3 ready-update / ready-apk folders](#t3-ready-update--ready-apk-folders) | Folders where verified desktop installers and phone APKs wait for T3's update buttons | active (env vars set 6 Dec; live after next T3 restart) | ready-update, ready-apk, T3CODE_SAFE_UPDATE_READY_DIR, update available |
| [T3 Firebase push secrets](#t3-firebase-push-secrets) | FCM service-account key in T3 server secrets + google-services.json for APK builds | active (6 Dec 2026) | fcm-service-account, google-services.json, secrets-build, Firebase, t3code-b8738 |
| [Highlight Pipeline launcher](#highlight-pipeline-launcher) | Old Desktop launcher for the Pipeline app | removed | Highlight Pipeline.cmd, run_app.py |
| [Android emulator (t3-phone)](#android-emulator-t3-phone) | Portable JDK 17 + Android SDK + emulator + AVD for T3's Device panel | active (6 Dec 2026) | android, emulator, avd, t3-phone, sdk, jdk, ANDROID_HOME, JAVA_HOME, whpx |
| [Agent coordination tools](#agent-coordination-tools) | board, checklist, compute claim, usage, Notion log scripts | active | board.py, checklist.py, compute_claim.py, usage.py |
| [Maxi presence check](#maxi-presence-check) | maxi_home.py: HOME / AWAY gate for heavy runs, no location kept | active | maxi_home, presence, at home, away, heavy run gate, tailscale ping, sunshine |
| [Plan watchdog tasks](#plan-watchdog-tasks) | Scheduled checks that plan-based builds stay on track | active | PlanWatchdog, plan_watchdog.py |
| [T3 release watcher](#t3-release-watcher) | Checks upstream T3 Code releases | disabled | T3 Code Maxi Release Watcher, release_watcher.py |
| [T3 Code hooks](#t3-code-hooks) | Six global T3 hooks (push block, report format, ...) | active | hooks, all-projects.json, turn_end |
| [Claude Code snip hook](#claude-code-snip-hook) | Rewrites Bash commands through snip to cut output | active | snip, snip-rewrite.sh, PreToolUse |
| [Claude Code read-limit hook](#claude-code-read-limit-hook) | Refuses a whole-file Read of a big file; explicit limit reads it all | active (9 Dec 2026) | check-read-limit, Read, PreToolUse, D257 |
| [Claude Code batch-nudge hook](#claude-code-batch-nudge-hook) | Nudges an agent to batch after two serial read-only shell calls; never blocks | active (10 Dec 2026) | batch-nudge, Bash, PostToolUse, R30, D264 |
| [Claude Code survey link check](#claude-code-survey-link-check) | Blocks surveys naming files not linked in chat first | active | check-survey-links, AskUserQuestion, #175 |
| [Mockup picture-check hook](#mockup-picture-check-hook) | Blocks linking a mockup until checks ran and pictures were opened | active (6 Dec 2026 22:49) | check-mockup-receipt, receipt.json, ui_compare, send_to_user, #188 |
| [Survey resource check](#survey-resource-check) | Blocks surveys while the asking thread still holds an emulator, claim or process | active (7 Dec 2026) | check-survey-resources, AskUserQuestion, emulator, D16 |
| [Weekly thread review](#weekly-thread-review) | Weekly Monday scan of all threads for waste and mistakes, with root-cause fixes | active (since 7 Dec 2026) | thread_review.py, weekly-thread-review, berlin_time.py, ledger.json, metrics.jsonl, D21 |
| [T3 upstream weekly](#t3-upstream-weekly) | Mondays 07:00: merges Theo's newest nightly into the fork, builds, installs at a quiet moment | active (since 8 Dec 2026) | T3 upstream weekly, scripts/fork-upstream, C:/t3s/weekly, ready-update, ready-apk, D25, D27 |
| [RAM Usage Audit](#ram-usage-audit) | One-week RAM logger (Oct 2026) | removed | ram audit, Collect-RamUsage |
| [G Hub 500 MB cap attempt](#g-hub-500-mb-cap-attempt) | First G Hub cap try (Nov), never activated | removed | lghub, 500 MB, updater disabled |
| [Claude Login Watch](#claude-login-watch) | Daily check that warns 5 days before the Claude sign-in ends | active | claude login, sign-in ends, setup-token, login expired |
| [Windows Search disabled](#windows-search-disabled) | Windows Search indexer service turned off (C: disk was saturated) | active (setting change) | wsearch, windows search, SearchIndexer, indexer, disk 100% |
| [Windows-MCP computer use](#windows-mcp-computer-use) | Gives every Claude thread screenshot, mouse and keyboard control on Windows | active | windows-mcp, computer use, mcp, uvx, CursorTouch, screenshot, click |
| [Neon delusion-max runner](#neon-delusion-max-runner) | Detached runner that keeps a Gemini Neon (agy) optimisation run going + skill delusion-maxxing | stopped (fallback only) | neon, delusion-maxxing, neon_runner, agy, wt-neon, pythonw |
| [Bug hunt T3 projects](#bug-hunt-t3-projects) | Three T3 sidebar projects (creator-upload, FlowLite, resolve-tools) made so review threads get their own worktrees | active (since 9 Dec 2026) | t3 project, sidebar, creator-upload (Clutch Cuts), FlowLite, resolve-tools, bug hunt, worktree |

# Active: Background tasks & caps

## G Hub RAM cap
- **Status:** active (since 5 Dec 2026)
- **What it is:** caps how much RAM Logitech G Hub can use and restarts it if it dies. Maxi kept G Hub (2026.7) because the only Logitech device, a Yeti Classic mic, runs Blue VO!CE effects through it.
- **Why (Maxi):** 5 Dec: "that shitty fucking app used like 15 gigabytes of RAM for just no reason at all" (while Wardogs stuttered). The exact words asking for the cap: request text not found.
- **What you would notice:** scheduled task `G Hub RAM Cap` (logon, hidden, not elevated); a `pythonw.exe` running `ghub_cap.py`.
- **Files:** `C:/Users/maximilian/Desktop/staging/OBS game clips/ghub_cap/` (ghub_cap.py, ghub-cap-config.json, install-task.ps1, ghub_cap.log, receipt.md).
- **How it works:** puts each G Hub process in a Windows Job Object with a commit cap: lghub_agent 1024 MB, lghub_system_tray 512 MB, lghub.exe UI 1536 MB. If the agent stays gone 15 s it restarts G Hub via WMI (max 5 restarts per 10 min). Self-test 9/9; forced-crash test recovered in 11 s.
- **Limits / side effects:** if the agent hits 1 GB and is restarted, Blue VO!CE mic effects drop for about 10-30 s. Not in GitHub (Maxi said it does not need it). Also from 16 Nov (see removed entry): service `LGHUBUpdaterService` is Disabled, so G Hub does not self-update.
- **Turn off / undo:** stop its pythonw process, then `Unregister-ScheduledTask -TaskName 'G Hub RAM Cap' -Confirm:$false`, then delete the ghub_cap folder.
- **Origin:** workstream "OBS game clips", thread [OBS game clips: G Hub RAM cap build](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Adb44281ce8c5ea2ab7ca96b0d1194e802ef91d958cbfe3bbec69cb812592f106) (G Hub question in [OBS game clips: waiting on Maxi's test Record click](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Aac5bc8d3d77e08085d299cb80e3f90aad26f9ac21321d21baec3bcd719e05994)), 5 Dec 2026, checklist #79/#80, receipt `ghub_cap/receipt.md`, STATE `C:/Users/maximilian/Desktop/staging/OBS game clips/STATE.md` (Owner 9).
- **Keywords:** ghub, g hub, lghub, lghub_agent, logitech, yeti, blue voice, RAM cap, memory leak, job object, ghub_cap, LGHUBUpdaterService.

## OBS No-Game Guard
- **Status:** active (since 5 Dec 2026; 30-day watch, alerts retire after 30 clean days)
- **What it is:** stops OBS's game-clip ring from writing to the SSD when no game runs. Built after OBS recorded ~0.9 TB with no game (3-4 Dec, accidental Alt+F5).
- **Why (Maxi):** 5 Dec ~02:50: "set up a watchdog that automatically starts this thread if that folder starts writing anything in the next 30 days ... when there's no game online ... until we have 30 days without OBS recording when it shouldn't, this watchdog should stay on."
- **What you would notice:** scheduled task `OBS No-Game Guard` (logon, Limited, hidden, restart 3x/1 min); a `pythonw.exe` running `obs_guard.py`; a deny-write entry for maximilian on `EDITING/OBS CAPTURE/OBS Game Clips/Ring` when no game runs; silent toasts and board notes from "OBS no-game guard" on incidents; a T3 webhook scheduled task `scheduled-task:1da3a939-6848-4abe-990f-6dceb4a901dc`.
- **Files:** `C:/Users/maximilian/Desktop/staging/OBS game clips/guard/` (obs_guard.py, guard-config.json, install-task.ps1, guard.log, guard-state.json, guard-game.txt, acl-backup/, test/, webhook.json).
- **How it works:** every 2 s detects a game (wardogs, rustclient, bodycam or a windowed exe under steamapps/common; excludes wallpaper, crosshairx, steam, occt). No game: stops replay buffer, turns OBS filter 'Game Disk Ring' off via websocket, puts the deny ACE on Ring/. Ring growth with no game = incident (toast, board note, webhook wakes the OBS game clips owner). Since 5 Dec 12:58 normal recording to Wardogs/ is allowed and only logged. `--stop-now`, `--self-test`, `--pause N` exist.
- **Limits / side effects:** the folder is live: game_clip_ring.lua needs `guard-game.txt`, so deleting the guard switches the clip ring off. Non-Steam games are not detected until added to `known_game_processes` in guard-config.json.
- **Turn off / undo:** `Disable-ScheduledTask 'OBS No-Game Guard'` (or Unregister); `icacls "<Ring dir>" /remove:d maximilian` (or restore `guard/acl-backup/Ring.acl`); restore `game_clip_ring.lua` and `GameClipManager.ps1` from `*.before-guard-20261205.bak`; delete the T3 webhook task above.
- **Origin:** workstream "OBS game clips", threads [OBS game clips: build no-game recording guard](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3A1c6d6e67-4249-4649-aee7-51eb7198b5d0), [OBS game clips: guard live, 30-day watch running](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Af8d4da00c50a9b079a4b165154660162f8f907748f6a4756af7ec24f94026afe), 5 Dec 2026, checklist #56-#58, STATE (sections "Guard", "Owner 8b"), report `staging/OBS game clips/OBS-no-game-recording-report.html`.
- **Keywords:** obs guard, no-game guard, obs_guard, game disk ring, deny ace, icacls, ssd, 0.9 TB, wardogs, ring, watchdog, webhook, 30 days.

## OBS game clip ring
- **Status:** active (since ~11 Oct 2026; changed 30 Nov and 5 Dec)
- **What it is:** while a game runs, OBS keeps the last 60 minutes on disk as 1-minute MKV segments; Speed Editor buttons or Ctrl+Alt+Shift+F5-F11 save the last 5-60 minutes as a clip.
- **Why (Maxi):** 11 Oct: "can we maybe set up a script that it auto-launches, that it auto-medically launches? OBS and starts clipping whenever I'm playing a game". He described it 31 Oct: "What basically happens when OBS is always running in the background, we start a game. The watcher noti…"
- **What you would notice:** tasks `OBS Game Clip Ring` (logon, Limited, powershell GameClipManager.ps1) and `OBS Game Clips Elevated Launch` (logon, Highest, obs64.exe, OBS starts elevated); OBS profile "Game Clips"; OBS scripts `game_clip_ring.lua` and `StatusOverlay/status_provider.lua` in scene collection Untitled; third-party OBS plugin `osi-branch-output.dll` (27 Sep 2026) in `C:/Program Files/obs-studio/obs-plugins/64bit`; filter 'Game Disk Ring'.
- **Files:** `C:/Users/maximilian/Desktop/EDITING/OBS CAPTURE/OBS Game Clips/` (README.txt, Install-GameClipAutomation.ps1, GameClipManager.ps1, game_clip_ring.lua, Export-Clip.ps1, Ring/, Clips/, Queue/, Config Backup/, backups/).
- **How it works:** GameClipManager writes `game-state.txt` every 3 s and launches OBS only when a game runs (fixed 30 Nov); the Lua script enables the ring filter only if that file and the guard heartbeat say "active"; the manager trims Ring to 61 segments (~36 GB) and cuts clips with FFmpeg stream copy.
- **Limits / side effects:** ~10 MB/s SSD writes while a game runs; OBS runs as admin.
- **Turn off / undo:** `Disable-ScheduledTask 'OBS Game Clip Ring'` and `Disable-ScheduledTask 'OBS Game Clips Elevated Launch'`; OBS config backups are in `Config Backup/` and `backups/`.
- **Origin:** Codex session `sessions/2026/10/11/rollout-2026-10-11T14-17-50-01a12ae5-df39-75b1-b8a6-a16c0e6b0426.jsonl.zst`, 11 Oct 2026; later fixes in [Speed editor setup fixes](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Aaccdd6fb-9cbc-4510-8736-5ce03bf4f232) (30-31 Oct), [Fix Clipping and Transcription Crashes](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/b970c379-9ffe-4f21-aa77-5c040023cb92) (31 Oct), [Plan v2 watchdog: handed off (successor af176687)](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Ad56e63c5-cdba-4e44-a5a9-cf3e93a60ac3) (30 Nov, OBS relaunch fix), then "OBS game clips" (5 Dec).
- **Keywords:** obs, game clips, clip ring, disk ring, GameClipManager, game_clip_ring.lua, osi-branch-output, branch output, elevated launch, Ring, Clips, ffmpeg.

## Game Clip Status Overlay
- **Status:** active (since Oct 2026; REC line added 5 Dec)
- **What it is:** a small HUD over supported games showing OBS recording, ring state, dropped frames, encoder pacing and NVENC load.
- **Why (Maxi):** 11 Oct: "Another thing that would be great is if you always have a little overlay on my main monitor that is not being recorded."
- **What you would notice:** task `Game Clip Status Overlay` (logon, Limited, hidden powershell Watch-GameClipStatusOverlay.ps1); process `GameClipStatusOverlay`; Ctrl+Alt+Shift+F3 hotkey; Speed Editor CAM8/CAM9 toggle it.
- **Files:** `EDITING/OBS CAPTURE/OBS Game Clips/StatusOverlay/` (README.md, IMPLEMENTATION-STATUS.md, versions/, overlay-runtime.txt points to the active build, dist/telemetry.json).
- **How it works:** visible only while a supported game is the foreground app; excluded from capture; reads Lua telemetry and guard state files.
- **Limits / side effects:** none known.
- **Turn off / undo:** `Disable-ScheduledTask 'Game Clip Status Overlay'` and end `GameClipStatusOverlay`.
- **Origin:** Codex session `sessions/2026/10/11/rollout-2026-10-11T14-17-50-01a12ae5-df39-75b1-b8a6-a16c0e6b0426.jsonl.zst`, 11 Oct 2026 (same session as the OBS game clip ring); mentioned in [Speed editor setup fixes](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Aaccdd6fb-9cbc-4510-8736-5ce03bf4f232) (31 Oct).
- **Keywords:** overlay, status overlay, GameClipStatusOverlay, hud, nvenc, Watch-GameClipStatusOverlay.

## OBS REC badge
- **Status:** active (since 5 Dec 2026; Maxi saw it work 5 Dec ~13:20)
- **What it is:** a red "● REC" line in the game overlay and a small red badge top-right of the screen whenever OBS normal recording runs.
- **Why (Maxi):** wanted "a way to always know" when OBS records (5 Dec ~03:10, STATE); chose the red REC line ~12:00.
- **What you would notice:** red "● REC" pill top-right (click-through, always on top, not captured) when no game is in front; red line in the HUD in game.
- **Files:** `StatusOverlay/RecIndicator.cs`, `RecBadgeWindow.cs`, `MainWindow.xaml(.cs)`; state file `StatusOverlay/dist/guard-record-state.json` written by the guard every 2 s.
- **How it works:** the No-Game Guard reads OBS record state over websocket and writes the JSON; the overlay shows the badge if it is "active" and <=10 s old.
- **Limits / side effects:** needs both the guard and the overlay running.
- **Turn off / undo:** restore `StatusOverlay/overlay-runtime.txt` from `*.before-owner8-20261205.bak` (points back to versions/20261020-212356) and restart the overlay.
- **Origin:** workstream "OBS game clips", [OBS game clips: waiting on Maxi's test Record click](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Aac5bc8d3d77e08085d299cb80e3f90aad26f9ac21321d21baec3bcd719e05994), 5 Dec 2026, checklist #63/#72, STATE (Owner 8, 8b).
- **Keywords:** rec, rec badge, recording indicator, red dot, guard-record-state, RecBadgeWindow.

## Speed Editor game controls
- **Status:** active (since Oct 2026)
- **What it is:** lets the DaVinci Speed Editor work as a game controller: clip buttons save game clips, SHTL/JOG/SCRL mute Discord mic/playback.
- **Why (Maxi):** 25 Oct: "THE SPEED EDITOR BROKE AGAIN" (fix request; original build request not found).
- **What you would notice:** task `Speed Editor Game Controls` (logon, Highest, hidden powershell with a SHA256 hash check of Watch-SpeedEditorController.ps1); process `SpeedEditorController`.
- **Files:** `EDITING/OBS CAPTURE/OBS Game Clips/SpeedEditorController/` (README.md, Program.cs, Watch-SpeedEditorController.ps1); log `OBS Game Clips/Logs/SpeedEditorController.log`.
- **How it works:** only active while a supported game is in front and DaVinci is closed; clip keys write `Queue/clip_<min>_*.req`, Discord keys send Ctrl+Alt+F11/F12 or Ctrl+Shift+M. It never sends OBS record hotkeys.
- **Limits / side effects:** if the script changes, the hash check stops the task from running it.
- **Turn off / undo:** `Disable-ScheduledTask 'Speed Editor Game Controls'` and end `SpeedEditorController`.
- **Origin:** [codex import thread, 25 Oct](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a17316-786b-74e3-9096-64f35732a47e), [Speed editor setup fixes](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Aaccdd6fb-9cbc-4510-8736-5ce03bf4f232) (30-31 Oct).
- **Keywords:** speed editor, SpeedEditorController, discord mute, clip buttons, CAM8, jog, shuttle.

## Monarch display toggle
- **Status:** active (since ~25 Oct 2026)
- **What it is:** keeps the `monarch-desktop` app running hidden so the Speed Editor display toggle works.
- **Why (Maxi):** 25 Oct: "Does Monarch have to be running? It has to be running for that, right? So can you set it up that it starts on boot in the background, but ideally not as an open visual visible window instead like just like a background task running in…"
- **What you would notice:** task `Monarch Display Toggle` (logon, Limited, hidden powershell -EncodedCommand that starts monarch-desktop.exe --start-hidden if not running); process `monarch-desktop`.
- **Files:** `EDITING/OBS CAPTURE/OBS Game Clips/DisplayToggle/monarch-desktop.exe`.
- **How it works:** one check at logon; no loop.
- **Limits / side effects:** none known.
- **Turn off / undo:** `Disable-ScheduledTask 'Monarch Display Toggle'`.
- **Origin:** [codex import thread, 25 Oct](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a17316-786b-74e3-9096-64f35732a47e).
- **Keywords:** monarch, monarch-desktop, display toggle, encodedcommand.

## FlowLite tasks
- **Status:** active (FlowLite has its own repo github.com/maximilianschroeder09437334-sys/flowlite; listed for what it installs)
- **What it is:** FlowLite is Maxi's local Wispr-Flow-style dictation app (faster-whisper on the GPU, Ctrl+Win to talk).
- **Why (Maxi):** 1 Dec (STATE digest): FlowLite "must not die"; free VRAM by unloading the model instead of killing it.
- **What you would notice:** tasks `FlowLite Dictation` (logon, Highest, FlowLite.exe), `FlowLite Keepalive` (timed, pythonw flowlite_ctl.py keepalive), `FlowLite Stop` (no trigger, Highest, `flowlite_ctl.py free` = unload only); processes named FlowLite; taskkill on it is denied by design.
- **Files:** `C:/Users/maximilian/Desktop/flowlite/flowlite/` (README.md, STATE.md, flowlite_ctl.py, register_tasks.ps1, install_startup.bat, uninstall_startup.bat).
- **How it works:** Whisper runs in a worker process; `flowlite_ctl.py status|unload|load|quit|free|keepalive` talks to it over a localhost token API. Keepalive restarts it unless it was quit on purpose.
- **Limits / side effects:** uses ~4 GB VRAM: since 10 Dec 2026 (D281, FlowLite main, replaces the D210 lazy model) the model is loaded 24/7 - at start, after a Keepalive restart, a crashed worker and whenever a VRAM claim ends; no idle unload. Other jobs claim the VRAM for a set time (`flowlite_ctl.py unload --owner <workstream> --ttl S`, only while Maxi is away, else exit 3); claims persist in `history/vram_leases.json`; 10 min (max half the ttl) before a claim lapses, Keepalive (every 3 min) posts one board note from FlowLite to the claimer's workstream (owner registry = latest successor); `unload` again renews, `release` ends it, a lapse reloads the model. Pipeline Whisper jobs reuse the loaded model (D190, control `whisper_info|whisper_job|whisper_rows|whisper_cancel`). A recording silent for 5 min (or >15 min with nobody at the PC) stops itself and is queued. Since 10 Dec 2026 (D279, FlowLite main 442402e) an agent's `flowlite_ctl.py quit` lasts at most 30 min or until Maxi is back at the PC; then Keepalive restarts FlowLite so the phone app can reach the PC. Maxi's own Quit (Ctrl+Alt+Q/tray) still keeps it off. Agents never quit or kill it (D281).
- **Turn off / undo:** quit with Ctrl+Alt+Q or `flowlite_ctl.py quit`; `uninstall_startup.bat` (not verified what it removes) or disable the three tasks.
- **Origin:** workstream "FlowLite", threads [FlowLite Crash Fix and VRAM Pause](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/854f692f-0e8c-4cf4-afee-c9bbc237db53), [FlowLite: done - new pill live, merged to main](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Ad282aee2fc6c98d2dd1d8e30ff5aa3aedbd8f20f6f8d9df762551af2ee7996af), 1-3 Dec 2026.
- **Mobile dictation (6 Dec 2026, in progress):** FlowLite listens on 127.0.0.1:8766 (flowlite_mobile.py); `tailscale serve --https=10000` publishes it tailnet-only as https://maxispc.tail0a278d.ts.net:10000 (undo: `tailscale serve --https=10000 off`). Token in `flowlite/history/mobile_settings.json`. Android APK signing key `C:/Users/maximilian/.flowlite-mobile/release.jks` + `release.pass` (keep: app updates need the same key). Added SDK packages `platforms;android-35` and `build-tools;35.0.0` to the Android SDK (see Android emulator entry). Exe is now onedir: `FlowLite.exe` + `_internal/` next to flowlite.py.
- **Keywords:** flowlite, dictation, whisper, wispr, vram, unload, keepalive, flowlite_ctl, FlowLite Stop, flowlite mobile, tailscale serve 10000, 8766, apk, release.jks.

## Mobile Hotspot auto-start
- **Status:** active (since 4 Oct 2026)
- **What it is:** turns on the saved Windows Mobile Hotspot 30 s after sign-in and 20 s after resume.
- **Why (Maxi):** 4 Oct: "allow me to have my... hotspot automatically restart on launch. There must be like a command whatever."
- **What you would notice:** task `Maxi-MobileHotspot-AutoStart` (logon + resume event, Limited, hidden powershell).
- **Files:** `C:/Users/maximilian/Desktop/Hotspot Auto Start/Start-MobileHotspot.ps1`, `hotspot-autostart.log`.
- **How it works:** uses the WinRT tethering API; never reads or changes SSID/password.
- **Limits / side effects:** hotspot is on after every login/resume.
- **Turn off / undo:** `Unregister-ScheduledTask -TaskName 'Maxi-MobileHotspot-AutoStart' -Confirm:$false`.
- **Origin:** [codex import thread, 4 Oct](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a103a4-7b32-7eb2-9142-329617de9be8).
- **Keywords:** hotspot, mobile hotspot, tethering, Maxi-MobileHotspot-AutoStart.

## Sunshine remote streaming
- **Status:** active (since 29 Nov 2026)
- **What it is:** Sunshine game-stream host so Maxi can control the PC from the iPad with Moonlight over Tailscale; plus a faster mouse pointer only during streams.
- **Why (Maxi):** 29 Nov: "yea set up sunshine pls e2e".
- **What you would notice:** service `SunshineService` (Automatic); firewall rules `Sunshine (Tailscale only) TCP/UDP`; task `Sunshine stream mouse speed` (logon, wscript launch-hidden.vbs -> hidden powershell); web UI https://localhost:47990.
- **Files:** `C:/Users/maximilian/Sunshine-setup/` (README.md, STATE.md, sunshine-login.txt, stream-mouse/ with stream-mouse.ps1, config.json, log); `C:/Program Files/Sunshine/config/sunshine.conf`.
- **How it works:** streams the MSI OLED via NVENC; never changes display mode; installer's broad firewall rule was replaced by Tailscale-only rules. stream-mouse sets pointer speed 20 while UDP 47998-48000 are open, restores 10 after (never saved).
- **Limits / side effects:** Sunshine set two NVIDIA profile prefs on first start (restored on uninstall).
- **Turn off / undo:** admin: `Set-Service SunshineService -StartupType Manual; Stop-Service SunshineService`; `Disable-ScheduledTask -TaskName 'Sunshine stream mouse speed'`. See README for more.
- **Origin:** [Set Up Self-Hosted Excalidraw](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/a5547923-c7d9-4f6b-aea0-4ebffb481b69) (request), [Sunshine: waiting for Maxi's iPad test](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A8e96715ddbe3da424fa40665b6524ba6b7afb2043e8e1f7ba75a99d3893c378c), 29-30 Nov 2026.
- **Keywords:** sunshine, moonlight, ipad, remote, tailscale, stream mouse, pointer speed, SunshineService.

## Chroma server autostart
- **Status:** removed (5 Dec 2026, Maxi ran the admin script; verified 6 Dec: Get-ScheduledTask finds no such task). History: (5 Dec 2026, Maxi: "delete both" for the Chroma and Ollama autostarts; only the autostart goes, the app and its data stay). The task was created with admin rights, so deleting it needs admin: Maxi runs an admin removal script (deleted after use) once (one UAC prompt), then an agent checks `Get-ScheduledTask AutoStart-Chroma` is gone and sets this to removed.
- **What it is:** starts a local Chroma vector database (127.0.0.1:8100) at logon.
- **Why (Maxi):** request text not found.
- **What you would notice:** task `AutoStart-Chroma` (logon, Highest, wscript Chroma_launcher_hidden.vbs); process `chroma.exe`.
- **Files:** `C:/Users/maximilian/Desktop/Chroma_launcher_hidden.vbs`, `Chroma_launcher_silent.bat` (kills any chroma.exe, then `chroma run`), `Chroma_launcher.bat` (visible version); data in `C:/Users/maximilian/chroma-server/data`.
- **How it works:** hidden vbs runs the silent bat in the chroma-server venv.
- **Limits / side effects:** what uses it is not verified.
- **Turn off / undo:** restore (admin PowerShell): `Register-ScheduledTask AutoStart-Chroma -Action (New-ScheduledTaskAction wscript.exe '"C:/Users/maximilian/Desktop/Chroma_launcher_hidden.vbs"') -Trigger (New-ScheduledTaskTrigger -AtLogOn) -RunLevel Highest`.
- **Origin:** not found in Codex sessions (searched: AutoStart-Chroma, Chroma_launcher); files date from 5 Jul 2026, before the first Codex session (16 Sep 2026), so built outside Codex.
- **Keywords:** chroma, chromadb, vector db, 8100, AutoStart-Chroma, Chroma_launcher.

## Ollama autostart task
- **Status:** removed (5 Dec 2026, Maxi ran the admin script; verified 6 Dec: Get-ScheduledTask finds no such task). History: (5 Dec 2026, Maxi: "delete both"; Ollama itself stays installed). Needs admin: Maxi runs an admin removal script (deleted after use) once, then an agent verifies and sets removed.
- **What it is:** starts the Ollama app at logon with admin rights (custom task, not Ollama's own startup entry).
- **Why (Maxi):** request text not found.
- **What you would notice:** task `AutoStart-Ollama` (logon, Highest) -> `AppData/Local/Programs/Ollama/ollama app.exe`.
- **Files:** none besides the task.
- **How it works:** plain logon launch.
- **Limits / side effects:** Ollama may hold VRAM; an elevated Ollama could not be stopped by agents (5 Nov).
- **Turn off / undo:** restore (admin PowerShell): `Register-ScheduledTask AutoStart-Ollama -Action (New-ScheduledTaskAction "$env:LOCALAPPDATA/Programs/Ollama/ollama app.exe") -Trigger (New-ScheduledTaskTrigger -AtLogOn) -RunLevel Highest`, or turn on Ollama's own start-at-login setting.
- **Origin:** not found in Codex sessions (searched: AutoStart-Ollama; Codex history starts 16 Sep 2026); a 25 Oct automation in [codex import thread](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a16fd8-afd9-7643-a8a4-4c85d04c1b1c) checked "whether Ollama still opens at sign-in".
- **Keywords:** ollama, AutoStart-Ollama, llm server.

## Creator upload agent task
- **Status:** active (part of the creator-upload project; listed for the task it installs)
- **What it is:** background agent of the creator upload / Clutch Cuts client-upload system.
- **Why (Maxi):** request text not found here; see the project's own docs.
- **What you would notice:** task `creator-upload-agent` (logon, Limited) running `pythonw.exe run_agent.pyw --config C:/Users/maximilian/AppData/Local/creator-upload/agent.json`.
- **Files:** `C:/Users/maximilian/Desktop/EDITING/highlight editing pipeline app/git/creator-upload/agent/`. Secrets (6 Dec 2026, P4): relay token in Windows Credential Manager `creator-upload/agent-token` plus `~/.secrets/creator-upload-agent-token-pc.dpapi` (setup reads it; old plain file deleted); Notion token read only from `~/.secrets/notion-token.dpapi` (Windows DPAPI, this user only). The plain `~/.secrets/notion-token` stays because the global notion_log.py tool reads it.
- **How it works:** downloads client uploads, checks them, and writes invoices/fees/clients into Notion (ledger). A `.dpapi` file can only be decrypted by Maxi's Windows account on this PC; delete it and put the plain file back to re-migrate.
- **Limits / side effects:** not verified. Since 6 Dec 2026 19:36 it also STARTS Pipeline jobs by itself (agent.json processor.auto_start = true): once every file of a client upload is downloaded and checked, it runs `python -m src.pipeline.job_cli start` in `git/engines/pipeline-jobs` (hidden). The Pipeline refuses (exit 2, retried every 5 min) while a game, Resolve or Maxi is active or compute is busy; unclear audio tracks = one editor notification, no retry.
- **Test creators (9 Dec 2026):** uploads of throwaway creators whose admin-set name starts with `TEST ` (live proofs) never start the Pipeline: the relay manifest says `test_creator` and the agent seals them without a start (`processor.seal ... test creator` in agent.log).
- **Turn off / undo:** `Disable-ScheduledTask 'creator-upload-agent'`. Auto-start only: set processor.auto_start to false in `C:/Users/maximilian/AppData/Local/creator-upload/agent.json` and restart the task.
- **Origin:** workstream "Creator upload stream", e.g. [Creator upload stream: waiting on Maxi: look at Notion Deadlines calendar](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Aff253199-ec97-499c-bcad-4887d47885e5), Dec 2026.
- **Keywords:** creator-upload, creator upload agent, clutch cuts, run_agent.pyw, upload.

## Rust Wiki weekly skins task
- **Status:** active (Pipeline-installed)
- **What it is:** weekly refresh of Rust Wiki item/skin snapshots for the Highlight Pipeline's inventory mapping; keeps all old snapshots.
- **Why (Maxi):** request text not found; 12 Nov plan step "add the weekly Thursday auto-check".
- **What you would notice:** task `Highlight Pipeline - Rust Wiki weekly skins` (daily trigger with a weekly gate, Limited, pythonw).
- **Files:** `.../git/git highlight pipeline/src/tools/inventory_mapping/rustwiki_weekly_update.py`; log `refs/inventory_mapping/items/rust_wiki_snapshots/update_runs.log`.
- **How it works:** plain code, no AI; runs daily, acts once a week.
- **Limits / side effects:** network access to the Rust Wiki.
- **Turn off / undo:** `Disable-ScheduledTask 'Highlight Pipeline - Rust Wiki weekly skins'`.
- **Origin:** [Pipeline 1440p — Feature Owner Recovery](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A9cd0c9b298a7a4cc7eac3ac1f5a0aa1703852b63c158a475e6783153a1368005), Nov 2026.
- **Keywords:** rust wiki, skins, weekly, inventory mapping, rustwiki_weekly_update.

## Usage Guard
- **Status:** removed (5 Dec 2026, Maxi ran the admin script; verified 6 Dec: Get-ScheduledTask finds no such task). History: (5 Dec 2026). Maxi first said "disable but keep", then on the missing script: "then kill and delete we dont need". Agent decision: the script is already gone, so nothing is left to keep; task XML saved below, Startup shortcut deleted 5 Dec. Deleting the task needs admin: Maxi runs an admin removal script (deleted after use) once, then an agent verifies and sets removed.
- **What it is:** tray app that counted online time on home Wi-Fi, warned before the quota/23:00 curfew and could go offline while away.
- **Why (Maxi):** request text not found (built before the T3 threads found).
- **What you would notice:** task `UsageGuard` (logon, Highest) and Startup shortcut `UsageGuard.lnk`; both point to `usage_guard.py`, which no longer exists (task last result 2; log ends 25 Jul 2026). Nothing runs.
- **Files:** `C:/Users/maximilian/Desktop/usage_guard/` (README.md, install_startup.bat, uninstall_startup.bat, home_network.json, usage_guard.log).
- **How it works:** n/a (code gone).
- **Limits / side effects:** a failed task at every logon.
- **Turn off / undo:** cannot run again without `usage_guard.py`. Exported task (5 Dec 2026), compact: `Principal RunLevel=HighestAvailable, LogonType=InteractiveToken; <LogonTrigger><StartBoundary>2026-07-25T01:44:00</StartBoundary></LogonTrigger>; <Exec><Command>"C:/Users/maximilian/AppData/Local/Programs/Python/Python311/pythonw.exe"</Command><Arguments>"C:/Users/maximilian/Desktop/usage_guard/usage_guard.py"</Arguments></Exec>` (paths shown with / here; the XML used backslashes). Startup shortcut `UsageGuard.lnk` ran the same command.
- **Origin:** not found in Codex sessions (searched: usage_guard, UsageGuard, usage guard); folder dates from 3 Jul 2026, before the first Codex session (16 Sep 2026), so built outside Codex.
- **Keywords:** usageguard, usage guard, internet quota, curfew, auto-offline, tray.

## Codex Software Update Worker
- **Status:** disabled (task exists, Disabled; last ran 29 Oct 2026)
- **What it is:** per-user software update queue (Steam-first, no automatic restart).
- **Why (Maxi):** request text not found.
- **What you would notice:** task `Codex Software Update Worker` (Disabled).
- **Files:** `.../highlight editing pipeline app/git/software_update_manager/` (worker.ps1, queue.json, events.jsonl).
- **How it works:** not verified beyond the task description.
- **Limits / side effects:** none while disabled.
- **Turn off / undo:** `Unregister-ScheduledTask -TaskName 'Codex Software Update Worker' -Confirm:$false`.
- **Origin:** [Automation: Weekly software and dependency update audit](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a17290-1d14-75e0-8dd8-8d52804a0bb9), Oct 2026.
- **Keywords:** software update, update worker, software_update_manager, winget, steam update.

## T3 Firebase push secrets
- **Status:** active (stored 6 Dec 2026 03:42)
- **What it is:** Firebase project `t3code-b8738` (Maxi's Google account, Spark/free) for Android phone push. The service-account key is the T3 server secret `C:/Users/maximilian/.t3/userdata/secrets/fcm-service-account.bin` (read by `WebPushNotifications.ts`); `C:/Users/maximilian/.t3/secrets-build/google-services.json` is the app config that APK builds read via `T3CODE_ANDROID_GOOGLE_SERVICES_FILE`.
- **What you would notice:** the folder `.t3/secrets-build/`; a service account `firebase-adminsdk-fbsvc` in the Firebase console.
- **Turn off / undo:** delete both files; in Firebase console > Project settings > Service accounts, revoke the key (or delete the project).
- **Origin:** workstream "T3 next features", owner mcp:217407c4 (FCM push, checklist #36).
- **Keywords:** fcm-service-account, google-services.json, secrets-build, Firebase, FCM, push.

## T3 ready-update / ready-apk folders
- **Status:** active (built 6 Dec 2026, .35)
- **What it is:** `C:/Users/maximilian/.t3/ready-update/` holds the verified desktop installer plus `ready-update.json`; `C:/Users/maximilian/.t3/ready-apk/` holds the phone APK plus `ready-apk.json`. T3's Settings "Install update" and the phone's "Update available" banner offer only what is listed there.
- **What you would notice:** user env vars `T3CODE_SAFE_UPDATE_READY_DIR` and `T3CODE_SAFE_UPDATE_READY_APK_DIR` (HKCU\Environment, set with setx 6 Dec 2026 by owner mcp:98e723f0) point at the folders; after the next T3 desktop restart, Settings "Install update" and the phone "Update available" banner offer what is listed there.
- **Files:** written by `scripts/write-ready-update-manifest.ts` and `scripts/write-ready-apk-manifest.ts` in the T3 fork; build scripts in `.../git/staging/T3 next features/desktop-build-scripts/`.
- **Turn off / undo:** `reg delete HKCU\Environment /v T3CODE_SAFE_UPDATE_READY_DIR /f` (same for `..._APK_DIR`), then restart T3; or delete the two folders.
- **Origin:** workstream "T3 next features", builds-35 child.
- **Keywords:** ready-update, ready-apk, T3CODE_SAFE_UPDATE_READY_DIR, T3CODE_SAFE_UPDATE_READY_APK_DIR, update available, install update.

# Active: App plugins & settings

## OBS record hotkeys removed
- **Status:** active (setting change, applied 5 Dec 2026 ~12:25)
- **What it is:** OBS keyboard shortcuts Start/Stop Recording (Alt+F5) and Save Replay (Alt+F8) were cleared in both OBS profiles ("Game Clips", "Untitled").
- **Why (Maxi):** 5 Dec ~03:10 (STATE): no plain keyboard combo should start recording, "definitely not one that is simply two buttons on a keyboard".
- **What you would notice:** OBS Settings > Hotkeys shows Start/Stop Recording and Replay Buffer Save empty. Record button and the clip ring still work.
- **Files:** `%APPDATA%/obs-studio/basic/profiles/*/basic.ini` (backups `basic.ini.before-hotkey-20261205.bak`); marker `staging/OBS game clips/guard/hotkey-strip-done.txt`.
- **How it works:** one-shot code in obs_guard.py ran when OBS was closed and never runs again, so keys Maxi binds later stay.
- **Limits / side effects:** none.
- **Turn off / undo:** re-bind in OBS Settings > Hotkeys, or restore the `.before-hotkey-20261205.bak` files while OBS is closed.
- **Origin:** workstream "OBS game clips", [OBS game clips: remove Alt+F5 record hotkey](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A3978669aa8770cf5c1bd86d41f510f38f30ed0f1f969be446d2b64f4e7be2721), 5 Dec 2026, checklist #61/#62.
- **Keywords:** alt+f5, alt+f8, obs hotkeys, start recording, replay buffer, basic.ini, accidental recording.

## Edit Timer
- **Status:** active (since 1 Dec 2026)
- **What it is:** the DaVinci editing time tracker that syncs to Notion (Freelance HQ > Projects): a small pill docked at Resolve's bottom bar with start/stop, session and project totals, reminders.
- **Why (Maxi):** 1 Dec (STATE digest): always-visible pill, "synced with Notion", red when DaVinci is open without a timer, reminders after 5 min / 10 min idle; later "only show it when relevant".
- **What you would notice:** Startup shortcut `Edit Timer.lnk` (pythonw edit_timer.pyw); two pythonw processes (supervisor + child); DaVinci menu Workspace > Workflow Integrations > "Edit Timer"; Notion columns Logged / Session (min) / Target (min) (target video length, empty = 60). While a timer runs: an `appmute.exe watch` process that mutes T3 Code's audio (since 5 Dec 2026, checklist #108) and Discord/Steam unless they use the mic for a call (6 Dec, #157); a dark "Back to DaVinci" cover when T3, Discord, Steam or YouTube/Twitch/Reddit/TikTok/Instagram/X come to the front (6 Dec, #161; "I need it" after 10 s gives a 5-min pass); `%LOCALAPPDATA%/EditTimer/editing.json` (editing true/false, read by maxi_editing.py, #158); pill shows phase Structure / Music + Polish and projected video length, reading DaVinci's timeline over the scripting API every 30 s (#159, #160). Since 9 Dec 2026 (#155, D195): Windows Do not disturb switches on (bell shows "Do not disturb on") and the default output device's System Sounds are muted; both go back to how they were when the timer stops. Since 10 Dec 2026 23:10 (#309, D311): Notion text columns Sessions (one line per session, breaks inside it counted, e.g. "Thu 10 Dec 20:38–21:36 · 59 min (45 min edited)") and Per day (edited time per day), newest first, rebuilt from `%LOCALAPPDATA%/EditTimer/sessions.jsonl` after every stop (filled once by `tools/time_log_setup.py --backfill`; the app keeps them current from its next restart). From that restart it also stops the running timer when Edit Quest writes `%LOCALAPPDATA%/EditTimer/stop-request` ([Take the break], #298a; requests older than 2 min are ignored).
- **Files:** `C:/Users/maximilian/Desktop/EDITING/resolve-tools/edit-timer/` (config.json, workflow-plugin/, tools/time_log_setup.py); plugin `C:/ProgramData/Blackmagic Design/DaVinci Resolve/Support/Workflow Integration Plugins/com.maxi.resolve.edittimer`; log `%LOCALAPPDATA%/EditTimer/edit-timer.log`; STATE `resolve-tools/STATE.md`.
- **How it works:** polls/writes Notion every 15 s; supervisor restarts the UI after crashes (max 5 in 10 min); Media Pool Router starts it when Resolve opens. T3 quiet (Maxi 5 Dec: timer runs -> T3 quiet, stop -> restore): edit-timer/t3_quiet.py mutes T3 Code's audio sessions via edit-timer/tools/appmute.exe (built by tools/build_appmute.ps1 with Windows csc, gitignored) and restores them on stop, quit or after a crash (state `%LOCALAPPDATA%/EditTimer/t3-quiet.json`); a mute Maxi set himself is kept. PC quiet: edit-timer/pc_quiet.py sets Windows' DND profile through the shell's internal QuietHoursSettings COM object (PriorityOnly = on, Unrestricted = off), saves the previous one in `%LOCALAPPDATA%/EditTimer/pc-quiet.json`, re-asserts it every 60 s and restores it on stop, quit, or the next start after a crash or PC restart.
- **Limits / side effects:** local git only (no GitHub, Maxi's choice). Restart = stop both pythonw edit_timer processes, supervisor first.
- **Turn off / undo:** Quit in its menu; delete `Edit Timer.lnk`; delete the com.maxi.resolve.edittimer plugin folder. T3 quiet only: set `t3_quiet.enabled` to false in edit-timer/config.json and restart the Edit Timer. Chat-app muting only: remove `t3_quiet.call_aware_names`. Cover: `focus_guard.enabled` false. Phase/length pill: `edit_guard.enabled` false. DND only: `pc_quiet.enabled` false (if DND is stuck on: Settings > System > Notifications > Do not disturb). System sounds only: remove "System Sounds" from `t3_quiet.process_names`. Time log only: remove `sessions_log` / `per_day_log` from `notion.props` (the Notion columns stay until deleted in Notion).
- **Origin:** workstream "DaVinci Editing Time Tracker", [DaVinci Editing Time Tracker](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/1421e631-eb54-4466-a3ad-8ca8fe7936d9), [DaVinci Editing Time Tracker: Maxi restart Resolve to check](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Aaa8e838c86bb0925047c42b9614587be922d9b5abe90e6a2d7fe700b5ee13390), 1-3 Dec 2026.
- **Keywords:** edit timer, time tracker, notion, timer pill, freelance hq, edit_timer.pyw, com.maxi.resolve.edittimer, indominus, appmute, t3 quiet, t3 muted, mute, focus guard, back to davinci cover, discord muted, steam muted, editing.json, phase, edit length, do not disturb, dnd, focus assist, quiet hours, system sounds, pc-quiet.json, sessions, per day, time log, sessions.jsonl, stop-request, take the break.

## Edit Quest
- **Status:** active (since 10 Dec 2026 01:17)
- **What it is:** a quest strip at the top of DaVinci (menu + toolbar rows, between Keyframes and Quick Export) that splits the Indominus rough cut into small timed quests with XP, levels, combo, loot, earned breaks, a Stuck helper and a sleep bonus.
- **Why (Maxi):** D261, 10 Dec 2026 00:08: "i need to get addicted to editing. i must. and that asap ... build me a system ... maybe gamify it".
- **What you would notice:** Startup shortcut `Edit Quest.lnk` (pythonw edit_quest.pyw, hidden); two more pythonw processes (supervisor + app); the strip only while the DaVinci project "Indominus trial ..." is open and in front (hidden over the full-screen viewer): timer off = one row "Next: <quest> (N min) – start the timer (pill)"; timer on = quest, countdown, [Done] [Stuck] (over the box [Good enough] [Park it] [Stuck]), Lv, combo, split; toasts and cards (break earned, Stuck tips, session summary) below it. During a break with DaVinci not in front: an away pill (window "Edit Quest away", one row, top centre of the front screen, hidden over full-screen apps) "Break 7:12 – back by 19:58" / "Break over – back now", [Back] brings DaVinci up (since 10 Dec 20:23). When the break ends: a "Break over" card on top of everything until clicked: [Back to DaVinci] (+15 XP if the timer runs again within 90 s), [5 more min] (once per break), [OK]. No sound (`sounds.enabled` false). Live since 10 Dec evening: Today N/M + streak on the strip and a glow on Done (#292), a level pill while DaVinci is not in front (level, XP to the next one, next quest; #293), the big break countdown pill green, yellow in the last minute, red in the last 30 s, blinking in the last 10 s, also over full-screen apps (#295, #300), quest texts that say where in the footage (#297, #301). Built, live at the next `tools/deploy_live.py` restart: x4 combo hover hint and [Undo Done] in the right-click menu (#296), Streak 2.0 ('N-day streak cracked', rest days booked the day before; #306), quest plan to Maxi's length targets and [Not in my footage] on the Stuck card (#303), 'N Scrap' + crates on the strip with [Open a crate] once today's goal is done, and treat coupons (#302). It reads the Edit Timer's `editing.json`; it never starts the timer, and from that restart its [Take the break] asks the Edit Timer to stop by writing `%LOCALAPPDATA%/EditTimer/stop-request` (#298a, D294).
- **Files:** `C:/Users/maximilian/Desktop/EDITING/resolve-tools/edit-quest/` (README.md, DESIGN.md, STATE.md, config.json, quests/indominus.json, tools/make_shortcut.py, tools/proof_driver.py); data and logs `%LOCALAPPDATA%/EditQuest/` (state.json, quest-now.json, edit-quest.log, supervisor.log, crash.log).
- **How it works:** supervisor (mutex `Local\MaxiEditQuest`) runs `edit_quest.pyw --child` with CREATE_NO_WINDOW and restarts it after a crash (max 5 in 10 min); 500 ms tick reads editing.json, the foreground app and DaVinci's timeline (resolve_timeline every 30 s, only while the timer runs); writes quest-now.json every ~5 s for other tools. Reuses edit-timer cards.py/winapi.py by import.
- **Limits / side effects:** local git only (resolve-tools has no remote). The proof driver attaches the virtual display; on 10 Dec 01:05 its apply-all briefly woke Maxi's off 2nd monitor (detached 01:06; the driver now detaches woken displays itself, skill virtual-display "Woken monitors"). Real-DaVinci docking not proven yet at ship time (stand-in screenshots only).
- **Turn off / undo:** right-click the strip > Quit; delete `Edit Quest.lnk` (or `python tools/make_shortcut.py --remove` in edit-quest/); delete `%LOCALAPPDATA%/EditQuest` to reset XP/progress.
- **Origin:** workstream "Editing system" (checklist #278), [Editing system: design](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A186775096024190b72da75b463f69b847a17bdc03ead4e7e2b8533faafa2dfdc) to [Editing system: ship (owner 7)](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A9d0de49e69d8fe8fb957b6f16307b8be093ff494e94cdf23df37db3b5756d704), 9-10 Dec 2026.
- **Keywords:** edit quest, quest strip, gamify, xp, level, combo, loot, stuck, park it, break earned, away pill, break over, back to davinci, sleep bonus, edit_quest.pyw, quest-now.json, MaxiEditQuest, indominus, addicted to editing, level pill, break countdown, streak cracked, rest day, undo done, scrap, crates, treat coupon, not in my footage, deploy_live.

## Music Ducking
- **Status:** active (since 3 Dec 2026)
- **What it is:** automatic music ducking under voice tracks and calmer clip levels in DaVinci, with on/off buttons drawn on the track headers.
- **Why (Maxi):** 3 Dec (STATE digest): volume in DaVinci is "a constant pain"; wants it solved "forever", automatic, across projects, without "17 buttons".
- **What you would notice:** Startup shortcut `Music Ducking.lnk` (pythonw panel.pyw); DaVinci Workflow Integration plugin `com.maxi.resolve.musicduck`; buttons/switch on Resolve track headers; ducked music tracks in bin Audio/Music ducking.
- **Files:** `C:/Users/maximilian/Desktop/EDITING/resolve-tools/music-duck/` (STATE.md, config.json, panel.pyw, engine.py, apply.py, rollback/); plugin under `C:/ProgramData/.../Workflow Integration Plugins/com.maxi.resolve.musicduck`; log `music-duck/out/panel.log`.
- **How it works:** bakes ducked WAV copies of the music, puts them on new tracks and disables the originals. Since 5 Dec: each edit starts a new build at once in a hidden bake_proc.py process (a newer edit kills the older build); the new mix goes in after about 1 s without input, never during a drag or playback. Child processes of the panel: `worker_proc.py --child` and `limit.py watch`.
- **Export limiter (limit.py watch, since 3 Dec):** reads DaVinci's render list every 5 s; a finished new PCM .mov export (60 s to 45 min) gets its sound replaced in place (to about -15.5 LUFS, max +6 dB, peaks -1.5 dB); picture untouched. Original sound kept as FLAC in `music-duck/out/limit` (last 5); undo with `python limit.py undo <file>`. Config key `limit` in config.json.
- **Limits / side effects:** track fader/EQ/compressor and crossfades of silenced music tracks are not carried over.
- **Turn off / undo:** panel "Turn off" (Engine.off) or `apply.py off`; delete `Music Ducking.lnk` and the musicduck plugin folder; timeline backups in `music-duck/rollback/`.
- **Origin:** workstream "Music ducking", e.g. [Music ducking: auto levels for voice, game and music](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Aae5bdb5532299ead6ead94f237b16f5b66fffabfa81e0e390c5b7e13b8cb135d), [Music ducking: levels approved, limiter yes/no open](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3A09953043-15df-4eea-bb22-6ca4f2b06df7), 3 Dec 2026.
- **Keywords:** music duck, ducking, sidechain, levels, limiter, panel.pyw, musicduck, fairlight.

## Media Pool Router
- **Status:** active (since Oct 2026; v0.1.23 deployed 1 Dec)
- **What it is:** DaVinci Workflow Integration that sorts new media pool items into bins, with a launcher button in Resolve's bottom-right.
- **Why (Maxi):** 23 Oct: "yea they should just be moved in the correct bins in davinci. and yea doing that via monitoring the media pool sounds good." 1 Dec (STATE digest): start automatically when Resolve opens; stop flattening timelines into `Timelines`.
- **What you would notice:** small launcher button and notices in Resolve's bottom bar; an electron process under Resolve; Workspace > Workflow Integrations entry.
- **Files:** source `C:/Users/maximilian/Desktop/EDITING/resolve-tools/media-router/` (README.md); installed `C:/ProgramData/Blackmagic Design/DaVinci Resolve/Support/Workflow Integration Plugins/com.maxi.resolve.mediarouter`.
- **How it works:** user placement wins; only stray items move, with a notice why. Also starts the Edit Timer.
- **Limits / side effects:** agents must not kill the router process.
- **Change 3 Dec 2026:** main.js `keepOverlayAboveResolve` returns early when Resolve is full screen or the overlay is hidden, so the router icon no longer blinks over full-screen playback (Music ducking workstream, [Music ducking: automatic limiter and steady full-screen icons](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3Af71f6cc64cbd310f36a38f73876e24679903c2fe4462c6edc745c4e28ddfe8ce)). Undo: revert that function in the source and reinstall the plugin.
- **Change 6 Dec 2026 (farming button, Maxi survey "copy it in now"):** `install-into-router.js` added 9 `farming*` files + `main.js` hooks to the source (uncommitted in its git, base a4be4e7) and the plugin was recopied (robocopy /E /XD tests .git). The button runs the farming Python from the detached worktree `C:/Users/maximilian/farming-button-checkout` (follows origin/farming-recall/main, 31731f482a since 7 Dec 17:20 (mark-merge fix: order-safe hit-point donors, GT events credited to the donor mark; plugin files unchanged, installer reran 17:20); before that a9513ee77e since 7 Dec 16:45 (button hits + tools, Maxi D61-D63: button in Resolve's bottom free row, each save marks First hit or Finishing hit, tool dropdown + Add tool; installed 7 Dec 16:45 Berlin with Resolve closed, router local commit c0a934f, plugin backup ~/.t3/backups/farming-plugin-20261207-1645; while the button is open the plugin also runs a hidden helper `pythonw/python -I farming-neighbours.py` (plugin folder, polls Resolve's window titles every 250 ms to find the free row; ends with the plugin); before: dc06404873 (cargo-vs-corpse: corpse runs with no corpse sound are dropped as 'unheard' loot; before: 0c274718e5 P4 pickup-popup gate D55: wood + animal corpses gated by pickups; before: 386f9faead P4 round 3: new audio model, wood piles on; before: 28be39e92e P4 types code + Maxi's wood/corpse hit times merged, model unchanged; before: 3ce559e4 P1 use-as-ref tick + P3 wood/corpse rules merged; P1 files installed into router source + plugin 6 Dec 20:20 Berlin with Resolve closed, router local commit, backup ~/.t3/backups/mediarouter-before-p1-20261206; live Resolve check not proven yet); path set in `farming-config.json` "repo") - do not delete that worktree while the button exists. Plugin copy before the change: `C:/Users/maximilian/.t3/backups/mediarouter-plugin-before-farming-20261206`. Undo: with Resolve closed, robocopy that backup back over the plugin folder (/MIR), then in the source `git checkout main.js` and delete the `farming*` files + `tests/farming.test.js`; full steps in `G/staging/Farming-recall-s8-davinci-20261201/README.md` "Rollback". Origin: [Pipeline rebuild + Farming recall](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3A169c41c1-d9c6-4a20-bbb3-a31042804d88).
- **Change 8 Dec 2026 00:04 Berlin (Maxi D69 + D70, Resolve closed by Maxi):** button paint fix (farming button placed and shown only after its page loaded; farming + router launcher windows clipped to their 36x32 button, so screenshot tools no longer show the cut-off titles 'Farming b...' / 'Media Po...'; router commit dbd683a) + popup 'First + Finishing hit' and +-30 s training samples per classified farming clip (samples in <classify root>/farming/chunks, ~4.4 MB per second of 1440p footage; config sample_pad_s). Checkout `C:/Users/maximilian/farming-button-checkout` now at farming-recall/main 9705ba3e; router local commit e9c1068; router tests 6/6. Plugin backup before: `C:/Users/maximilian/.t3/backups/farming-plugin-20261208-0020` (undo: Resolve closed, robocopy it back /MIR). Live Resolve check not proven yet.
- **Change 8 Dec 2026 08:15 Berlin (Maxi D86 + D70 round 3, Resolve closed):** clicking the farming button again closes the popup (blur-hide + reclick window farming-config popup.reclick_ms 400), did-fail-load logged, classify twin dedupe by hits + type and stored original source name. Checkout at farming-recall/main 4263130c; router commits d672e0f (launcher shown after page load) + 3e5fbcc; router tests 6/6. Plugin backup before: `C:/Users/maximilian/.t3/backups/mediarouter-plugin-20261208-0815` (undo: Resolve closed, robocopy it back /MIR). Live toggle check in Resolve not proven yet.
- **Change 8 Dec 2026 08:59 Berlin (Maxi D87 + D88, Resolve closed):** classify popup without the correct/missed/false choice (the pipeline's output decides found/missed via metadata; "Detected, but wrong" tick for false detections, which keep their type), untrained count + Train button (starts a T3 thread, Opus 5.5 xhigh, waits until Maxi is away, Resolve closed and compute CLEAR). Source farming-recall/main 2bfa1233 (Fable round 3 MERGE YES). Router commits feec666 + a659c34 (stale tests/farming.test.js dropped: the farming suite needs install-into-router.js and runs in the farming repo). Backup ~/.t3/backups/mediarouter-plugin-20261208-0859. Reinstall check from now on: 5 router suites + the 10 FILES byte-identical to the checkout (farming-config.json merged by design) + node --test tests/farming.test.js in the checkout. Undo: robocopy the backup back with Resolve closed.
- **Change 8 Dec 2026 18:05 Berlin (Maxi D175 + D176, Resolve OPEN, files only, D177):** popup 'First + Finishing hit' = one hit (playhead frame saved as first and finishing hit, no 'Set here'); 'Add type…' next to Type (kept in the classify store's category.json types, like Add tool…). Source farming-recall/main 6509b903; checkout `C:/Users/maximilian/farming-button-checkout` at 6509b903 (its Python still takes the old popup's --first-source, so the popup loaded in the open Resolve keeps working); router local commit 8cb5132 (tests 5/5); 4 plugin files replaced, 9 farming files byte-identical to the checkout. The new popup shows only after Resolve (or the router plugin) restarts. Backup `C:/Users/maximilian/.t3/backups/mediarouter-plugin-20261208-1804` (undo: Resolve closed, robocopy it back /MIR). Live Resolve check not proven yet.
- **Change 8 Dec 2026 18:18 Berlin (Fable review of D175, Resolve OPEN, no plugin file changed):** checkout `C:/Users/maximilian/farming-button-checkout` moved to farming-recall/main 12ac171c (classify fix: a Save with First hit / Finishing hit picked while the playhead is off the selected clip no longer wipes that clip's earlier hit points; 'No hit' still saves the clip without them). Live at once, the popup starts the Python per click; the 9 farming plugin files stay byte-identical to the checkout. Undo: `git -C C:/Users/maximilian/farming-button-checkout checkout --detach 6509b903f7`.
- **Change 8 Dec 2026 18:25 Berlin (owner fix of the review's should-fix, Resolve OPEN, no plugin file changed):** checkout `C:/Users/maximilian/farming-button-checkout` moved to farming-recall/main 4fbbeb54 (a hit save on a new clip with the playhead off it is refused instead of saving a hit-less mark). Undo: `git -C C:/Users/maximilian/farming-button-checkout checkout --detach 12ac171c`.
- **Turn off / undo:** close it in Resolve; delete the mediarouter plugin folder (source stays).
- **Origin:** Codex session `sessions/2026/10/23/rollout-2026-10-23T10-55-52-01a167f9-45bc-7521-be43-0f08f00ad16b.jsonl.zst`, 23 Oct 2026 (v0.1.1 installed 23 Oct); fixes in "DaVinci Editing Time Tracker" threads (1 Dec).
- **Keywords:** media router, media pool router, mediarouter, workflow integration, bins, timelines.

## Friends blur reveal
- **Status:** active (inside DaVinci only, since 3 Dec 2026)
- **What it is:** Fusion comp that keeps the in-game friends list blurred but reveals chosen players (green = teammates) with their Steam ID still blurred.
- **Why (Maxi):** 3 Dec (STATE digest): drag one rectangle onto a name, save as an adjustment clip in Power Bin "ADJ. Cl. blur friends bag list".
- **What you would notice:** green clips "Blur friends list + reveal" on V3 of timeline "t3 1" (project "Indominus trial 1440p"); Maxi's old yellow V2 clips disabled; Power Bin entry.
- **Files:** `C:/Users/maximilian/Desktop/EDITING/resolve-tools/friends-blur/` (STATE.md, "Blur friends list + reveal.comp", rollback/, scripts/).
- **How it works:** DRAG_ME_n rectangles drive SteamID_n masks into a MultiMerge.
- **Limits / side effects:** nothing installed on Windows.
- **Turn off / undo:** delete the V3 clips and re-enable the V2 clips; rollback/ has the before state.
- **Origin:** workstream "Friends blur reveal", [Selective Blur Exceptions in DaVinci](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/724ec771-4321-4a48-b771-6fcd2ef78fa5), 3 Dec 2026.
- **Keywords:** friends blur, friends list, steam id, fusion, power bin, reveal, DRAG_ME.

## Pipeline DaVinci Utility scripts
- **Status:** active (not verified who installed them)
- **What it is:** four Python scripts in DaVinci's Workspace > Scripts > Utility menu: resolve_autocut, resolve_import_farming, resolve_import_merged, resolve_import_montage_finished (dated 28 Jul 2026; names match the Highlight Pipeline).
- **Why (Maxi):** request text not found.
- **What you would notice:** entries under Workspace > Scripts > Utility in Resolve.
- **Files:** `%APPDATA%/Blackmagic Design/DaVinci Resolve/Support/Fusion/Scripts/Utility/resolve_*.py`.
- **How it works:** not verified.
- **Limits / side effects:** none known.
- **Turn off / undo:** delete the four files.
- **Origin:** not found in Codex sessions (searched: resolve_autocut, resolve_import_farming, resolve_import_merged); files created 21 Jun-2 Jul 2026, before the first Codex session (16 Sep 2026); likely Highlight Pipeline (not verified).
- **Keywords:** resolve_autocut, resolve_import_farming, resolve_import_merged, montage, fusion scripts, utility.

# Active: Helper tools & launchers

## Finish T3 update shortcut
- **Status:** active (since 18 Nov 2026)
- **What it is:** Desktop `Finish T3 update.cmd` that runs a PowerShell script to finish a T3 Code update after a restart, before T3 opens.
- **Why (Maxi):** request text not found; agent said 18 Nov: "Writing a one-click "finish update after restart" script, so the install runs before T3 opens".
- **What you would notice:** `C:/Users/maximilian/Desktop/Finish T3 update.cmd`.
- **Files:** script under `.../git/t3 code/thread note/mcp-launch-8e17615898460d425c5dfbe8d7b100e1d32aad28a6cf9f893b6b731c36ed78d1/`.
- **How it works:** one-shot, runs only when double-clicked.
- **Limits / side effects:** may be stale for later updates (not verified).
- **Turn off / undo:** delete the .cmd.
- **Origin:** [Relay overnight usage reduction](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A8e17615898460d425c5dfbe8d7b100e1d32aad28a6cf9f893b6b731c36ed78d1), 18 Nov 2026.
- **Keywords:** finish t3 update, t3 update, cmd, desktop.

## T3 build prerequisite installer
- **Status:** active (one-shot helper, 19 Nov 2026)
- **What it is:** Desktop `Install-T3-Build-Prerequisite.cmd/.ps1`: asks for admin and runs the Visual Studio Installer to add build tools needed to build T3 Code.
- **Why (Maxi):** request text not found.
- **What you would notice:** the two files on the Desktop.
- **Files:** `C:/Users/maximilian/Desktop/Install-T3-Build-Prerequisite.cmd`, `.ps1`.
- **How it works:** run once by double-click; nothing scheduled.
- **Limits / side effects:** none after it ran.
- **Turn off / undo:** delete the two files.
- **Origin:** Codex session `sessions/2026/11/19/rollout-2026-11-19T09-56-02-01a1f305-216f-7dd1-87cd-f14bc935b903.jsonl.zst`, 19 Nov 2026 (Codex run of T3 thread 6d948c84, successor of a35b9988; written after the elevated Visual Studio Installer call was cancelled).
- **Keywords:** Install-T3-Build-Prerequisite, visual studio, build tools, t3 build.

## Highlight Pipeline launcher
- **Status:** removed (5 Dec 2026, Maxi: "isnt it just a .exe? we dont need .bat anymore, just the .exe"). Maxi starts the app from the taskbar shortcuts `Highlight Pipeline` / `Highlight Pipeline (V_0.1.191)` -> `C:/Users/maximilian/Desktop/EDITING/highlight editing pipeline app/git/git highlight pipeline/APP/active/Highlight Pipeline.exe` (checked: exists).
- **What it is:** Desktop `Highlight Pipeline.cmd` (26 Jun 2026) that starts the Pipeline app from `EDITING/Auto Highlight editing pipeline/APP/run_app.py`.
- **Why (Maxi):** request text not found.
- **What you would notice:** double-clicking it fails: `run_app.py` at that path does not exist.
- **Files:** `C:/Users/maximilian/Desktop/Highlight Pipeline.cmd`.
- **How it works:** plain launcher.
- **Limits / side effects:** none.
- **Turn off / undo:** n/a; the .cmd was deleted 5 Dec 2026 (it pointed to a folder that no longer exists).
- **Origin:** not found in Codex sessions (searched: Highlight Pipeline.cmd); file dates from 26 Jun 2026, before the first Codex session (16 Sep 2026), so built outside Codex.
- **Keywords:** Highlight Pipeline.cmd, launcher, run_app.py, pipeline app.

## Android emulator (t3-phone)
- **Status:** active (installed 6 Dec 2026 ~11:50; not launched, the owner starts it from T3's Device panel). Checked 6 Dec 23:50: boots, device_open/device_screenshot/agent-device work; the T3 app on it (com.maximilian.t3code.mobile 2.2.9) stays on "Reconnecting to MaxisPC" although HTTP to 10.0.2.2:3773 answers (board #769, open).
- **What it is:** Android SDK (cmdline-tools 19.0, platform-tools, emulator 37.3.10), system image Android 15 / API 35 google_apis x86_64, a portable Temurin JDK 17 (17.0.21.1) and one AVD `t3-phone` (1080x2400 at 480 dpi = 360 dp wide like Maxi's phone, 4 GB RAM, audio in/out off, cold boot, no device frame, 8 GB data partition).
- **Why (Maxi, 6 Dec 11:39):** "install the emulator". Agents check the T3 phone app visually in T3's Device panel.
- **What you would notice:** `qemu-system-x86_64.exe` / `emulator.exe` only while the AVD runs; user env vars `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `JAVA_HOME`; folder `C:/Users/maximilian/AppData/Local/Android` (~5.1 GB); AVD files in `C:/Users/maximilian/.android/avd/t3-phone.avd` (+ `t3-phone.ini`). No Java on PATH, no PATH change, no service, no autostart. Acceleration: WHPX (Windows Hypervisor Platform) is installed and usable.
- **Files:** `C:/Users/maximilian/AppData/Local/Android/jdk`, `.../Android/Sdk` (cmdline-tools/latest, emulator, platform-tools, system-images/android-35/google_apis/x86_64, licenses). Android Studio is not installed.
- **How it works / notes:** cmdline-tools 19.0 was used because the newest zip (17093898) replaced the Java `sdkmanager` with a deprecated wrapper around `android.exe`. Run the tools headless without .bat: `java -Dcom.android.sdklib.toolsdir=<Sdk>/cmdline-tools/latest -cp "<Sdk>/cmdline-tools/latest/lib/*" com.android.sdklib.tool.sdkmanager.SdkManagerCli --sdk_root=<Sdk> ...` and `... com.android.sdklib.tool.AvdManagerCli ...`. Download zips were deleted after unpacking.
- **Turn off / undo:** delete `C:/Users/maximilian/AppData/Local/Android` and `C:/Users/maximilian/.android/avd/t3-phone*`, then remove the user env vars (`reg delete HKCU\Environment /v ANDROID_HOME /f`, same for `ANDROID_SDK_ROOT`, `JAVA_HOME`).
- **Origin:** workstream "T3 next features", thread "T3 next features" (thread link not looked up).
- **Connected to Maxi's real T3 (6 Dec 23:53, Maxi: "get the thingy to work, connect it to t3 on my pc"):** the emulator's T3 app (com.maximilian.t3code.mobile, i39 APK) is paired with his desktop T3 at http://10.0.2.2:3773 (= PC loopback port 3773). Shows up in `t3 auth session list` as client "Android emulator (agent tests)", expires 2027-01-05. Agents only look and screenshot there; never act in his threads. Undo: revoke that session (`t3 auth session revoke <id>`) or remove MaxisPC in the emulator app's Settings > Environments.
- **Keywords:** android, emulator, avd, t3-phone, sdk, jdk, temurin, ANDROID_HOME, ANDROID_SDK_ROOT, JAVA_HOME, whpx, device panel, sdkmanager, avdmanager, pairing, 10.0.2.2.

# Active: Agent infrastructure

## Agent coordination tools
- **Status:** active
- **What it is:** small scripts the AI agents use to coordinate: shared board (owners + notes), shared checklist of everything Maxi asked for, compute claim (who uses the PC for heavy jobs), Claude usage reader, Notion log client.
- **Why (Maxi):** rules in global AGENTS.md (board 25 Nov, checklist 5 Dec, compute claims).
- **What you would notice:** short-lived `python` runs; JSON state files in `C:/Users/maximilian/.codex/state`.
- **Files:** `C:/Users/maximilian/.codex/guidance/global/tools/` (board.py, checklist.py, compute_claim.py, usage.py, notion_log.py, notion_log.json, _state.py). Repo: github.com/maximilianschroeder09437334-sys/agent-guidance.
- **How it works:** command-line only; nothing runs in the background.
- **Limits / side effects:** usage.py reads the local Claude Code login (read-only GET). Since 6 Dec 2026 it also reads `usageResetPlans` from ~/.t3/userdata/settings.json (read-only): a reset credit Maxi scheduled in T3 moves the weekly headroom and a %/h budget to that time (T3 next features).
- **Turn off / undo:** n/a (agents depend on them).
- **Origin:** several T3 Code / guidance threads, Nov-Dec 2026 (not traced).
- **Keywords:** board.py, checklist.py, compute_claim.py, usage.py, notion_log, agent tools, .codex/state.

## Plan watchdog tasks
- **Status:** active
- **What it is:** scheduled checks that big plan-based builds stay on track and ping owners.
- **Why (Maxi):** global AGENTS.md rule "Big autonomous builds ... load plan-watchdog".
- **What you would notice:** tasks `PlanWatchdog-plan-v2`, `PlanWatchdog-farming-recall`, `PlanWatchdog-creator-upload`, `PlanWatchdog-progress-page`, `PlanWatchdog-upstream-merge-v2` (T3 upstream merge v2, 7 Dec 2026, config in staging/T3 next features/) (timed, Limited, pythonw).
- **Files:** `C:/Users/maximilian/.codex/skills/plan-watchdog/plan_watchdog.py`; configs `*.watchdog.json` in the Pipeline repo (`workflow/pipeline/watchdog/`, `workflow/pipeline/farming-recall/`, `creator-upload/docs/`); `progress_refresh.py`.
- **How it works:** reads plan state and sends pings to the owning thread.
- **Limits / side effects:** RED pings can wake threads.
- **Turn off / undo:** `Disable-ScheduledTask 'PlanWatchdog-<name>'` once a plan finishes.
- **Origin:** workstream "Plan v2 watchdog", e.g. [Plan v2 watchdog: handed off to successor](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3Alaunch%3A0c846f0581696212a748a7d4fa0cfac78a38a3647e4c5433b7c0d50bede9446b), Nov-Dec 2026.
- **Keywords:** plan watchdog, PlanWatchdog, plan_watchdog.py, progress page, farming recall.

## T3 release watcher
- **Status:** disabled 10 Dec 2026 (failed every 30 min since its T3 webhook task "Prepare new T3 Code releases" was disabled; replaced by the weekly upstream task Mon 07:00). Re-enable: `schtasks /Change /TN "T3 Code Maxi Release Watcher" /ENABLE`. Stable Release Checker: disabled.
- **What it is:** checks GitHub for new upstream T3 Code releases and requests an isolated preparation; never installs.
- **Why (Maxi):** request text not found.
- **What you would notice:** task `T3 Code Maxi Release Watcher` (timed + logon, Limited, pythonw); old task `T3 Code Maxi Stable Release Checker` (Disabled, pwsh check.ps1).
- **Files:** `C:/Users/maximilian/AppData/Local/T3CodeMaxi/release-watcher/` (release_watcher.py, config.json, state.json, status.json); old checker `.../git/backups/T3 Code/staging/stable-release-checker/check.ps1`.
- **How it works:** reads api.github.com/repos/pingdotgg/t3code/releases; signals T3 on a new tag.
- **Limits / side effects:** network call on schedule.
- **Turn off / undo:** `Disable-ScheduledTask 'T3 Code Maxi Release Watcher'`; `Unregister-ScheduledTask 'T3 Code Maxi Stable Release Checker' -Confirm:$false`.
- **Origin:** project "T3 Code Hooks", test threads e.g. [Release watcher trigger test](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/thread%3Aproject%3Amcp%253A7bdd8bff-5328-4681-acb5-a4e073ba6e36%3A579df594-e44c-42c7-b99a-d26060772ec9), Nov 2026.
- **Keywords:** release watcher, t3 code update, stable release checker, release_watcher.py, T3CodeMaxi.

## T3 Code hooks
- **Status:** active (6 global hooks; 20 older ones in `removed/`)
- **What it is:** scripts T3 runs on events: "Block pushes to main and master", "Protect Pipeline direct project writes", "Require browser recovery after failure", "Recover registered unfinished work", "Computer use estimate and timer", "Global Reports format v11" (report word limit/format).
- **Why (Maxi):** approved one by one in T3 (Nov 2026).
- **What you would notice:** blocked pushes to main, report-format warnings, blocked Pipeline file writes.
- **Files:** `C:/Users/maximilian/.t3/userdata/hooks/all-projects.json`, `projects/`, `removed/`.
- **How it works:** T3 runs each approved script with a SHA256 pin.
- **Limits / side effects:** may block agent actions by design.
- **Turn off / undo:** in T3 hook settings (Maxi approves changes).
- **Origin:** project "T3 Code Hooks", e.g. [T3 Code Hook Setup and Rebuild](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/ab65e81d-e377-4eec-a0d6-4543e689d1f1), Nov 2026.
- **Keywords:** t3 hooks, all-projects.json, turn_end, before_github_push, report format, hook.

## Claude Code snip hook
- **Status:** active (since 24 Nov 2026)
- **What it is:** Claude Code PreToolUse hook that rewrites Bash commands through `snip` to shorten their output (saves tokens).
- **Why (Maxi):** request text not found.
- **What you would notice:** "[full output: ...]" notes in Claude Bash results.
- **Files:** `C:/Users/maximilian/.claude/settings.json` ("hooks" > PreToolUse Bash), `C:/Users/maximilian/.claude/hooks/snip-rewrite.sh`, `C:/Users/maximilian/.local/bin/snip.exe`.
- **How it works:** falls back to the original command if snip or jq are missing.
- **Limits / side effects:** Bash output in Claude is filtered.
- **Turn off / undo:** remove the PreToolUse entry from `.claude/settings.json`.
- **Origin:** not found in Codex sessions (searched: snip-rewrite, snip.exe); snip.exe dates from 23 Nov and the hook from 24 Nov 2026, and Claude Code transcripts mention it (`~/.claude/projects/C--Users-maximilian--t3-scratch-2026-11-24-you-are-the-successor-of-*`), so it was likely built by Claude Code under T3 (not verified).
- **Keywords:** snip, snip-rewrite.sh, claude hook, PreToolUse, token killer.

## Claude Code read-limit hook
- **Status:** active since 9 Dec 2026 ~23:50 (Maxi's survey D257 item 4 = approval of this hook, D31). First entry (matcher `Read`) in `C:/Users/maximilian/.claude/settings.json` hooks.PreToolUse; verified live in the Claude doctor child session.
- **What it is:** Claude Code PreToolUse hook on Read: a Read with no `limit` on a text file over 40 KB, or over 400 lines and 16 KB, is refused once with its line count, size and token estimate. Reading it all anyway = Read again with `limit: <line count>` (always allowed; that is the confirmation Maxi asked for).
- **Why (Maxi):** 9 Dec 2026, Claude doctor: Read was 22% of 45M tokens of tool output in 7 days (avg 6.7k chars), and every result is re-read from cache on every later turn. D257: "if a thread needs all they may also use a command to read all, that first warns them about how big the file is and whether they rlly wanna read it".
- **What you would notice:** an agent's Read fails with "Read refused (read-limit hook, D257): <file> has N lines, K KB ..." and it Greps or reads a range instead.
- **Files:** `C:/Users/maximilian/.codex/guidance/global/hooks/read-limit/` (check-read-limit.cjs, .config.json, .test.cjs: `node check-read-limit.test.cjs`, 14 cases). Settings entry: `{"matcher": "Read", "hooks": [{"type": "command", "command": "node \"C:/Users/maximilian/.codex/guidance/global/hooks/read-limit/check-read-limit.cjs\"", "timeout": 5}]}`.
- **How it works:** stats the file, counts newlines (files up to 64 MB); skips images, PDFs (`pages`), notebooks, missing files, folders. Any internal error lets the Read through (fail open).
- **Limits / side effects:** Claude only (Codex reads through its shell, covered by the snip hook and quiet.py); costs one extra tool round-trip when a big file is really needed.
- **Turn off / undo:** set `"enabled": false` in check-read-limit.config.json, or remove the `Read` entry from `.claude/settings.json`. Thresholds: maxLines, maxBytes, minBytes in the config.
- **Origin:** Claude doctor workstream (child of thread "Claude doctor"), 9 Dec 2026, with quiet.py and the short defaults of board.py read / decisions.py list / checklist.py list.
- **Keywords:** read limit, read-limit, check-read-limit, Read, PreToolUse, big file, whole file, D257, usage, tokens.

## Claude Code batch-nudge hook
- **Status:** active since 10 Dec 2026 ~10:10 Berlin (Maxi's survey D264 "Turn it on (Recommended)", D31). Entry `hooks.PostToolUse` matcher `Bash` in `C:/Users/maximilian/.claude/settings.json`; verified live in the Weekly review owner session (nudge arrived after two serial reads).
- **What it is:** Claude Code PostToolUse hook on Bash. When this call and the previous tool call are both single read-only shell commands (git status/log/diff, ls, cat, grep, rg, sed -n, board/decisions/checklist read tools ...), issued one after another (exactly one tool result between, not a parallel batch), under 30 s apart and with under ~600 chars of thinking/text between, it adds one line of additionalContext telling the agent to chain reads or send parallel calls. Never blocks.
- **Why:** weekly review deep/a.md #1 (ledger R30): 11,836 of 134,041 requests (8.8%) in 21 days were such serial reads, ~$150-230 per 3 weeks. T3 hooks have no per-tool-call event, so this is a Claude Code hook (Claude threads only, not Codex).
- **What you would notice:** a system note "[batch-nudge R30] Your last two shell calls were separate read-only commands ..." in Claude agent transcripts; nothing visible to Maxi.
- **Files:** `C:/Users/maximilian/.codex/guidance/global/hooks/batch-nudge/` (batch-nudge.cjs, .config.json with the read-only allowlists and thresholds, .test.cjs: `node batch-nudge.test.cjs`, 28 classifier + 16 fixture cases and a timing check: ~0 ms over a bare node start). Settings entry: `{"matcher": "Bash", "hooks": [{"type": "command", "command": "node \"C:/Users/maximilian/.codex/guidance/global/hooks/batch-nudge/batch-nudge.cjs\"", "timeout": 5}]}`. The scanner counts the same pairs as check `serial-readonly-bash` (tools/thread_review.py readonly_shell, parity test tools/test_readonly_shell.py).
- **How it works:** reads the last 512 KB of the session transcript, finds this call by tool_use_id, walks back to the previous tool call; serial calls can share one message id, so structure decides (adjacent tool_use records = parallel). Any error or unknown case exits 0 silently.
- **Limits / side effects:** Claude only; a pair where the second read needs the first one's output (grep -n then sed -n on those lines) also gets nudged (the text says to ignore it then). ~60 ms per Bash call (node start).
- **Turn off / undo:** set `"enabled": false` in batch-nudge.config.json, or remove the PostToolUse `Bash` entry from `.claude/settings.json`.
- **Origin:** Weekly review workstream (deep review D258), 10 Dec 2026, owner thread mcp:launch:a0255892.
- **Keywords:** batch, batching, batch-nudge, serial reads, Bash, PostToolUse, R30, D264, usage.

## Claude Code survey link check
- **Status:** active (since 6 Dec 2026 20:40, Maxi switched it on by survey)
- **What it is:** Claude Code PreToolUse hook on AskUserQuestion: blocks a survey that names a file (html, png, md, pdf, ...) not yet posted as a clickable markdown link via send_to_user since Maxi's last message; the agent is told to post the link and ask again.
- **Why (Maxi):** 6 Dec 2026 18:20, angry that agents asked about files without linking them (checklist #175).
- **What you would notice:** an agent's survey gets refused once with "Survey blocked: post these files as clickable links with send_to_user first: ...".
- **Files:** `C:/Users/maximilian/.claude/settings.json` ("hooks" > PreToolUse AskUserQuestion), `C:/Users/maximilian/.claude/hooks/survey-link-check/` (check-survey-links.cjs, .config.json, README.md, tests + fixtures).
- **How it works:** reads the Claude transcript, matches file names case-insensitively; any internal error lets the survey through (fail open).
- **Limits / side effects:** Claude only (Codex request_user_input not covered); matches by file name, can't judge relevance; a child result arriving counts as a new message, so links must be reposted after it.
- **Turn off / undo:** remove the AskUserQuestion PreToolUse entry from `.claude/settings.json`, or set `"enabled": false` in check-survey-links.config.json.
- **Origin:** T3 next features workstream, thread mcp:f0c11294-ba98-469d-a5cf-f2b528717526 (draft child 2a554ffb).
- **Fix R20 (active since 9 Dec 2026 08:27, Maxi D225 "Switch it on"):** a file name with spaces written without quotes counts as linked when its full name was linked (it used to read only the last word). Tests 18/18, sha256 d733f869b82c4b04. Undo: copy check-survey-links.cjs.before-r20 (and .test.cjs.before-r20) back.
- **Keywords:** survey link check, AskUserQuestion, check-survey-links, clickable link, #175, PreToolUse.

## Survey resource check
- **Status:** active since 7 Dec 2026 (Maxi's survey, D18: "Switch it on"). Second hook in the AskUserQuestion matcher of `C:/Users/maximilian/.claude/settings.json` hooks.PreToolUse; loads in new Claude sessions.
- **What it is:** Claude Code PreToolUse hook on AskUserQuestion: refuses a survey while the asking session still holds an emulator (device_open without device_close shutdown:true), a live compute claim, an unreleased FlowLite VRAM request or a live process it started (background shell, dev server, watcher, build).
- **Why (Maxi):** 7 Dec 2026 08:11, D16, after a thread kept the qemu emulator (~6.7 cores) running from 23:40 while its 01:02 survey waited all night and spoiled the Pipeline speed legs: "never have that happen again".
- **What you would notice:** an agent's survey refused with "Survey blocked (rule \"Free the machine before waiting on Maxi\") ..." and the agent closing the emulator or stopping its tasks before asking again. Daytime questions may carry a "Keeps running: ..." line.
- **Files:** `C:/Users/maximilian/.claude/hooks/survey-resource-check/` (check-survey-resources.cjs, .config.json, README.md with the settings entry, .test.cjs).
- **How it works:** reads the Claude transcript, compute-status.json and the Windows process list (one hidden powershell call, ~0.5 s); any internal error lets the survey through (fail open).
- **Limits / side effects:** Claude only; surveys only (not turn ends); misses processes whose parent shell already exited. Ignores the Windows-MCP server that every Claude session starts (`"windows-mcp"` in ignoreCommandRes, 8 Dec 2026, Maxi D151, survey "Yes, add the ignore entry"); before that it blocked every survey in every Claude thread. Undo: remove that entry.
- **Turn off / undo:** remove its entry from the AskUserQuestion matcher in `.claude/settings.json`, or set `"enabled": false` in check-survey-resources.config.json; delete the folder if dropped.
- **Origin:** Agent rules fix workstream, launched by Overnight relay on 7 Dec 2026.
- **Waste guard (added 7 Dec 2026, Maxi's survey D47 "Install it"):** the same script also runs as a second PreToolUse entry (matcher Bash|PowerShell|mcp__t3-code__task_status|mcp__t3-code__device_screenshot|mcp__t3-code__t3_thread_organize) and, via waste-guard.cjs, blocks foreground shell waits of 30 s or more and poll loops, repeated task_status calls, a 5th screenshot with no action between, and agents settling/snoozing their own thread. You would notice "Foreground wait blocked (waste guard, D36)" or a similar reason in a thread. Off: remove that entry or set "wasteGuard": {"enabled": false} in the config; rollback copies *.before-waste-guard sit in the folder. Ledger R11.
- **Night guard (active since 9 Dec 2026 08:16, Maxi D223/D220, Weekly review R14):** night-guard.cjs + night-guard.test.cjs, required by check-survey-resources.cjs when config "nightGuard".enabled is true. Refuses a survey between 23:30 and 06:30 Berlin if Maxi sent no T3 message for 20 min, and tells the agent to decide-test-tell-later on its own pushed branch (only security questions wait for the morning). You would notice "Night guard (Weekly review R14 ...)" in a thread. Off: "nightGuard": {"enabled": false}; rollback copies *.before-night-guard sit in the folder.
- **Night sweep check (9 Dec 2026, D224):** `C:/Users/maximilian/.codex/guidance/global/tools/night_sweep.py` (read-only; prints GO plus surveys open >= 30 min at night while Maxi is inactive). The T3 scheduled tasks that act on it are listed in reviews/STATE.md "Mid-week owner 3" once created. Scheduled tasks (project "No project", unbound, freshSession, share one sweep thread): scheduled-task:51d5805d-8892-4ec7-a647-1eec709fbb87 (01:00), scheduled-task:8645a111-a8ad-4731-aeff-1f93711a1aaa (03:00), scheduled-task:2c08d022-1843-418e-ba0a-e0d8340e6157 (05:00) Berlin daily; on GO they dismiss each listed survey, tell its thread to decide-test-tell-later (D220) and post one board line. Undo: delete_scheduled_task for the three ids.
- **Keywords:** survey resource check, check-survey-resources, AskUserQuestion, emulator, qemu, compute claim, flowlite, D16, free the machine, waste guard, sleep poll, self-settle, D47, night guard, R14.

## Mockup picture-check hook
- **Status:** active since 6 Dec 2026 22:49 (Maxi's survey: "Switch it on"). Matcher `mcp__t3-code__send_to_user` in `C:/Users/maximilian/.claude/settings.json` hooks.PreToolUse; loads in new Claude sessions.
- **What it is:** Claude Code PreToolUse hook on send_to_user: a message linking a mockup `.html` is blocked unless mockup_check.mjs passed, one ui_compare.mjs check uses a real-app screenshot (`--ref-source web` + http(s) URL or `device` + emulator id; added 6 Dec 2026 23:55 after Maxi D7) and every side-by-side PNG for the current page version was opened with Read.
- **Why (Maxi):** 6 Dec 2026 ~22:00, survey-close mockup relinked with the old Android card and an invented bar nobody had looked at: "never have my decisions be lost ... figure out why and update instructions, skills, whatever" (checklist #188).
- **What you notice:** an agent's link message refused once with "Mockup link blocked (skill rework-real-ui, step 4): ...". Mockup folders gain `<page>.receipt.json` and a `checks/` folder of side-by-side PNGs (written by the tools, also without the hook).
- **Files:** `C:/Users/maximilian/.claude/hooks/mockup-receipt-check/` (check-mockup-receipt.cjs, .config.json, README.md with the settings entry, test file). Tools: `C:/Users/maximilian/.codex/guidance/global/tools/` (mockup_check.mjs, ui_capture.mjs, ui_compare.mjs, _ui.mjs, decisions.py).
- **How it works:** reads `<page>.receipt.json` and the Claude transcript; matches pictures by file name; any internal error lets the message through (fail open).
- **Limits / side effects:** Claude only; proves the pictures were opened, not judged; only paths containing "mockup" are checked.
- **Turn off / undo:** remove the `mcp__t3-code__send_to_user` matcher entry from `C:/Users/maximilian/.claude/settings.json` hooks.PreToolUse, or set `"enabled": false` in check-mockup-receipt.config.json; delete the folder if dropped.
- **Origin:** Agent rules fix workstream, thread mcp:launch:4d4dbdb81c8fbc2f17c61515753484e949755614c7fe83f162f30f24a685d457.
- **Keywords:** mockup hook, check-mockup-receipt, receipt.json, ui_compare, side by side, picture check, send_to_user, #188.

## T3 upstream weekly
- **Status:** active since 8 Dec 2026 (Maxi D24/D25/D27, plan step 5 of upstream merge v2): T3 scheduled task `scheduled-task:command:mcp:4d1eeae3-d719-4f73-8d5f-f65e29a38f45:schedule-task:t3-upstream-weekly-20261208` "T3 upstream weekly: merge newest nightly", Mondays 07:00 Berlin, new thread per run, first run Mon 14 Dec 2026.
- **What it is:** merges the newest official T3 nightly (pingdotgg/t3code) into the fork's `main` (= what is installed), runs tests and a review, builds the desktop app and APK, installs on the PC through `t3_safe_update` at a quiet moment (never 23:00-09:00), then offers the APK through the phone app's in-app update (D103).
- **What you would notice:** a "T3 upstream weekly: ..." thread on Monday mornings; `C:/t3s/weekly/` while it runs (deleted at the end); a T3 update notice; "Update available" in the Android app.
- **Files:** tools `scripts/fork-upstream/` in the fork repo (README there); prompt text is stored in the task itself; offers in `~/.t3/ready-update` and `~/.t3/ready-apk`; uses the Node 26.13.1 toolchain under `.../git/backups/T3 Code/staging/relay-completion-20261119/toolchain/` (keep it).
- **Undo:** disable or delete the scheduled task in T3 Settings > Scheduled tasks.
- **Origin:** T3 next features owner thread mcp:15ef6fc2-9a98-4fd7-a880-29e75fda582b.

## Weekly thread review
- **Status:** active since 7 Dec 2026 (Maxi D21/D22): T3 scheduled task `scheduled-task:8bcb7377-04e5-4e5a-9acc-f94d937aed42` "Weekly review", Mondays 09:00 Berlin, first run Mon 14 Dec 2026 (a default Maxi can change; the Claude weekly usage resets Fri 14:00 Berlin).
- **What it is:** a T3 scheduled task "Weekly review" (Mondays 09:00 Berlin, bound to the Weekly review thread, fresh session each run) that runs the `weekly-thread-review` skill: scan the last 7 days of threads for wrong, wasteful or stupid behaviour, find each root cause, fix it in the right layer and report.
- **Why (Maxi):** 7 Dec 2026 08:42: "can we get a weekly check in to just analyze the threads and look at what retarded stuff they did or bad or wrong or wasteful (time or usage) or stupid decisions they made and analyze what caused them and what needs to happen to fix it so that we get actual improvements here".
- **What you would notice:** a "Weekly review: ..." thread waking on Monday mornings; a short `python thread_review.py` run (reads ~2.5 GB of transcripts on all cores in about 10 s, queued through `compute_claim.py try --kind cpu`); a weekly HTML report linked in that thread; board posts `--to all` with causes and fixes.
- **Files:** scanner `C:/Users/maximilian/.codex/guidance/global/tools/thread_review.py` + `thread_review.json` (thresholds, complaint markers, regex `checks` per fixed finding); `tools/berlin_time.py` (Berlin time without a tz database); skill `C:/Users/maximilian/.codex/skills/weekly-thread-review/SKILL.md` (Claude sees it through the junction `C:/Users/maximilian/.claude/skills/weekly-thread-review`); findings ledger `guidance/global/reviews/ledger.json`, week trend `reviews/metrics.jsonl`, `reviews/STATE.md`; scan output and reports `C:/Users/maximilian/Desktop/EDITING/highlight editing pipeline app/git/workflow/weekly-review/<date>/`.
- **How it works:** the scanner opens the T3 database (`~/.t3/userdata/statev2.sqlite`) read-only, plus Claude transcripts, decisions.json and board.json, and writes scan.json + digest.md; the agent drills into flagged spots only, applies small fixes, drafts hooks inactive for Maxi's approval and sends bigger fixes to the Agent rules fix workstream.
- **Limits / side effects:** read-only on T3 data; Codex transcripts are counted but not scanned; costs are at API list prices (what the subscription use would cost), not billed money.
- **Turn off / undo:** pause or delete the scheduled task "Weekly review" (`scheduled-task:8bcb7377-04e5-4e5a-9acc-f94d937aed42`) in T3 (Settings > Scheduled tasks, or `schedule_task enabled=false`); the scripts do nothing on their own.
- **Origin:** Weekly review workstream, threads 7bfdbb41-36d8-48d5-a83b-4c4d274baa37, mcp:launch:2000dad04c93b2e77882f7fab9fccaf2230e68dadbe08a3b23313a04254e6b81, mcp:launch:91857236e87fa6576f6eb0910f1c8c1c32cf5acc89dd0e1e8339e5035af2cd01 and mcp:launch:406eac3c79377fa9388bcd8d315862ae11c49d10542815af0daf2888802e3f6f (the task is bound to the last one), 7 Dec 2026.
- **Keywords:** weekly review, thread review, thread_review.py, weekly-thread-review, berlin_time, ledger.json, metrics.jsonl, waste, root cause, D21.

## Bug hunt T3 projects
- **Status:** active (since 9 Dec 2026 00:10 Berlin; kept on purpose).
- **What it is:** three extra projects in T3's sidebar: "creator-upload (Clutch Cuts)" `mcp:245a4999-eced-4340-b2e6-bbc69b2dc7cf`, "FlowLite" `mcp:73b76e80-d181-4bf7-b941-664c7c82cd9c`, "resolve-tools" `mcp:2ba406aa-c8c5-4aa3-a635-6355f2078085`. Each points at the existing repo folder; T3 needs a project per repo to give a thread its own git worktree.
- **Why (Maxi):** D195, 9 Dec 00:01: "Bug-hunt reviews ... yes to all" as new Opus threads. delegate_task cannot target another project and the EDITING folder has no commit, so the Bug hunt owner made these projects for the 4 review threads.
- **What you would notice:** the three project names in T3's sidebar, each with a "Bug hunt: <repo> review" thread; while a review runs, a T3 worktree of that repo under T3's worktree folder (removed by the Bug hunt owner after its branches are verified on GitHub).
- **Undo:** delete the project in T3 (or `t3_project_delete`); the repo folders are not touched. Reusable by any later thread that needs a worktree in those repos.
- **Origin:** Bug hunt workstream, owner threads mcp:launch:d4b0f312e0d076301c27e267759934ed591d074d644d158f0a7f6ae57e815f77 (created them) and mcp:launch:b27fb4440d6b4e7773db928503b69e627556fb39bb6bd310c9f0a94329eddda1, checklist #251, STATE `C:/Users/maximilian/Desktop/EDITING/staging/Bug hunt/STATE.md`.
- **Keywords:** t3 project, sidebar, creator-upload, Clutch Cuts, FlowLite, resolve-tools, bug hunt, worktree, delegate_task.

# Removed

## RAM Usage Audit
- **Status:** removed (logger expired 1 Nov 2026; Startup shortcut gone)
- **What it was:** one-week logger sampling process RAM every 5 min (25 Oct - 1 Nov 2026) to find what used memory.
- **Removed:** the script stops itself after 1 Nov; a 25 Oct automation asked to "remove the RAM audit Startup shortcut". Its Desktop folder was deleted 7 Dec 2026 (checklist #203).
- **Origin:** [codex import thread, 25 Oct](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/import%3Acodex%3A01a16fd8-afd9-7643-a8a4-4c85d04c1b1c).
- **Keywords:** ram audit, ram usage, Collect-RamUsage, memory logger, MaxiRamUsageAudit.

## G Hub 500 MB cap attempt
- **Status:** removed (superseded by [G Hub RAM cap](#g-hub-ram-cap) on 5 Dec 2026)
- **What it was:** 16 Nov 2026 attempt to cap lghub_agent at 500 MB; the cap was never activated (blocked by an antivirus incident). That thread stopped G Hub, removed its login startup and disabled its updater.
- **Removed:** G Hub autostart is back (HKCU Run `LGHUB`); `LGHUBUpdaterService` is still Disabled.
- **Origin:** [Limit LGHUB Agent Memory Use](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/1a814473-2c45-4739-8d35-66f1e1ba9d80), 16 Nov 2026.
- **Keywords:** lghub, g hub, 500 MB, updater disabled, LGHUBUpdaterService, bitdefender.

## Windows Search disabled
- **Status:** active (setting change since 6 Dec 2026 ~21:10 Berlin)
- **What it is:** service `WSearch` (SearchIndexer.exe) stopped and set to StartupType Disabled. It saturated C: (disk 100-700%), which made Pipeline ffprobe and FlowLite model loads time out.
- **Why:** Maxi 6 Dec ~20:40 (survey): "i dont think we need it at all, if I can't find a file ill ask a thread. we might as well disable it entirely". Start-menu/Explorer file search content results will be slower or missing.
- **Undo:** elevated PowerShell: `Set-Service WSearch -StartupType AutomaticDelayedStart; Start-Service WSearch`. Log: `C:/Users/maximilian/.t3/backups/wsearch-disable-20261206.log`.
- **Origin:** Pipeline rebuild owner thread (workstream Pipeline rebuild), 6 Dec 2026.
- **Keywords:** wsearch, windows search, SearchIndexer, indexer, disk busy.

## Short-path Android build folders (C:/b, C:/w, C:/t3s)
- **Status:** C:/b and C:/w removed 7 Dec 2026 (moved off the drive root and deleted, checklist #203). Short build paths go under `C:/t3s/<name>` only (parent kept, children deleted after use).
- **What it is:** Gradle/Expo Android build output for the T3 dev client, put on short paths to dodge Windows path-length limits (i39 build, night of 6-7 Dec 2026).
- **Undo/cleanup:** not needed; the output rebuilds.
- **Origin:** T3 next features (#142/i39 Android builders), 6-7 Dec 2026.
- **Keywords:** C:/b, C:/w, C:/t3s, gradle build dir, short path, expo android build.
- **C:/t3s/other (junction, 10 Dec 2026):** junction -> C:/Users/maximilian/other, so Pipeline worktrees under C:/t3s find `other/team_awareness` (detect_teamstate.py walks up the folders for it; without it every leg dies on `No module named 'team_panel_detect'`). Made by Pipeline rebuild owner mcp:d7667ebf after q19 legs failed 10:41/10:58. Keep while Pipeline worktrees live under C:/t3s; removing it deletes only the link (`rmdir C:\t3s\other`), never the target.

## Claude Login Watch
- **Status:** active (since 8 Dec 2026 08:13 Berlin)
- **What it is:** hidden scheduled task `Claude Login Watch` (at logon +2 min and daily 10:00, catches up when the PC was off; Limited; pythonw) running `tools/claude_login_watch.py`. It watches (1) the stored sign-in via `claude auth status --text` with the token variable stripped ("Sign-in ends: between A and B"; usage.py still reads this login) and (2) the one-year token's end (creation date + 365 days from `claude_login_watch.json`). When either is `warn_days` (5) or less away it shows one silent Windows toast per day and posts to the board (`--from "Claude login watch" --to all`).
- **One-year token (D95, 8 Dec 08:20):** Maxi ran `claude setup-token`; the token is the Windows user variable `CLAUDE_CODE_OAUTH_TOKEN` (HKCU\Environment, plain text), which Claude Code uses before the stored login. Programs started before 08:20 (T3 included) only get it after a restart. Trade-offs: no claude.ai connectors and no Remote Control in Claude Code sessions. Renew: new `claude setup-token`, give it to an agent on a secret card, update `oauth_token_created`. Undo: `reg delete HKCU\Environment /v CLAUDE_CODE_OAUTH_TOKEN /f` (and revoke it on claude.ai).
- **Why (Maxi):** 8 Dec ~08:15, after the Claude subscription login hit its fixed ~30-day end at ~02:30 and stopped overnight work ("this login reached its time limit"): "can we fix that that either we never have to do it on my pc or that we get a warning a few days prior on pc?"
- **Files:** `C:/Users/maximilian/.codex/guidance/global/tools/claude_login_watch.py`, `claude_login_watch.json` (warn_days, token creation date), `claude_login_watch.task.xml` (task definition; register with a UTF-16LE+BOM copy), `claude_login_watch.state.json` (last check/warn, gitignored runtime state). `python claude_login_watch.py --check` prints the end date without warning.
- **Limits:** use does not extend the login; only `claude auth login` (or a `claude setup-token` one-year token in `CLAUDE_CODE_OAUTH_TOKEN`) does. The toast spawns hidden `powershell.exe` like the OBS guard.
- **Turn off / undo:** `schtasks /Delete /TN "Claude Login Watch" /F`, then delete the four files; remove the token variable as above.
- **Origin:** workstream "T3 next features", [owner thread](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/mcp%3A520921cf-2508-4645-9995-467171e11f69), checklist #213.
- **Keywords:** claude login, sign-in ends, auth status, login expired, time limit, setup-token, CLAUDE_CODE_OAUTH_TOKEN, toast.

## Drive-root and Desktop agent leftovers (sorted 7 Dec 2026)
- **Status:** removed. Agent build/test output, logs, probes and two junctions (`C:/t3-ipad-stage`, `C:/t3v1203`) are gone from `C:/` and the Desktop; still-useful material moved to `.../git/other/desktop-sorted-20261207/` (local LLM scripts, inventory audits, FreeBuff handoff, OBS track samples), `other/hit_probes/`, `other/glm_benchmarks/`, `reports/`.
- **What recreates them:** T3 server tests on Windows write `C:/workspace`, `C:/tmp` and `C:/$T3_WORKTREE_PROJECT_PATH` (fake POSIX workspace roots; `$VAR` shell commands).
- **Origin:** T3 next features (D53/D54), receipt `.../git/staging/T3 next features/cleanup-20261207/receipt.md`.
- **Keywords:** C:/tmp, C:/workspace, C:/c, T3_WORKTREE_PROJECT_PATH, T3PipelineTarget, desktop-sorted, rustclean (left: Rust dedicated server install from 21 Mar 2026, not agent-built).

# Checked, not attributed (5 Dec 2026)
Not built by a found agent thread; listed so nobody re-investigates from zero:
- Removed 5 Dec 2026 (Maxi: "figure it out, if not needed, kill it"): HKCU Run `GoogleChromeAutoLaunch_F0257D5CDD1AEB7379D7C8608DEF58F1` started a Playwright test Chromium (Chrome for Testing 148, unsigned) at login from `.../git/t3-code-hooks/backups/shared-browser-bounded-20261103-110030-333ff30ba5/new/playwright-browsers/`. Cause: a 3 Nov 2026 T3 shared-browser prototype stage (its REPORT.md: browser installed only under that stage, "Full stopped"); that Chromium wrote its own auto-launch value when it ran. Nothing used it (no skill, STATE or config references; not running). Deleted the Run value and the 683 MB `playwright-browsers` folder; the stage's reports (`MANIFEST.json`, `original/`, `new/*.md|json`) stay. Undo: not needed (Playwright re-downloads its browser).
- Resolved 5 Dec 2026: HKLM WOW6432 Run `Titanwolf Specialist` -> `C:/programs/Titanwolf Specialist.exe` (WD Plus GmbH, 2017, unsigned) is Maxi's own mouse software (Maxi: "mouse software"). Keep.
- Removed 5 Dec 2026 (Maxi: "yes" to uninstall): it was a per-user install, so instead of its uninstaller (no silent mode, would open a window) the agent deleted all three traces: `%APPDATA%/SYSCLEANER/` folder, Startup `sclhelper.lnk`, and HKCU Uninstall key `SYSCLEANER` (no tasks, services, Run values or other folders existed; not running). Undo: not needed. Was: Startup `sclhelper.lnk` -> `%APPDATA%/SYSCLEANER/sclhelper.exe` = "Syscleaner Helper" 1.1.5.0 of SYSCLEANER, a "PC cleaner" app by Esperanza Pte. Ltd. (Singapore; valid signature). Installed 3 Mar 2026 with its own uninstaller (Apps list: SYSCLEANER; `%APPDATA%/SYSCLEANER/uinst.exe`). Not built by an agent; cleaner apps like this usually come bundled with other downloads and antivirus vendors treat them as unwanted (PUP). Recommendation: uninstall via Settings > Apps > SYSCLEANER after Maxi's OK.
- Desktop: `autoclicker/AutoClicker.exe` (OP Auto Clicker, signed), `RustServer.bat` (SteamCMD Rust server, May 2026), `Settings Backups/` (OBS, Rust, DaVinci keybinds, fan profile, 2025-Mar 2026): look like Maxi's own.

## Maxi presence check
- **Status:** active (since 8 Dec 2026)
- **What it is:** `maxi_home.py` tells agents only HOME / AWAY / UNKNOWN, so heavy runs start at once when Maxi is away instead of waiting 20 min on input he made by streaming in from his iPad.
- **Why (Maxi):** 8 Dec 13:29 (D127/D128): "Why are you waiting for no input ffs? Im not home holy ... you only get a at home or away from home, never the location".
- **What you would notice:** nothing running in the background; it runs only when called. It calls `tailscale status --json` and `tailscale ping` hidden, and reads the Sunshine log tail.
- **Files:** `C:/Users/maximilian/.codex/guidance/global/tools/maxi_home.py`, `maxi_home.json` (devices to watch, paths, limits), `test_maxi_home.py`; cache `C:/Users/maximilian/.codex/state/maxi_home.json` (only {state, ts}). Used by `staging/Pipeline rebuild/overnight_queue12.py` (wait_away) in the highlight editing pipeline app workspace.
- **How it works:** a direct Tailscale path from the iPad to the home LAN or the PC's own public address = HOME, to another public address = AWAY; relay/offline = no evidence (then the last known state, up to 12 h). PC input inside a Sunshine streaming session is remote and never counts; local input after a last-known AWAY means he is back. `gate --away-min 20`: AWAY -> GO, else GO iff no local input in 20 min.
- **Limits / side effects:** follows the iPad, not his phone (phone not on Tailscale); an iPad left at home reads HOME (safe side). Windows keeps only the latest input time, so local input followed by remote input looks remote.
- **Turn off / undo:** delete the three tool files and the cache file; overnight_queue12.py then falls back to the plain 20-min input test.
- **Origin:** Pipeline rebuild + Farming recall owner threads, 8 Dec 2026 13:35-14:00 CET (checklist #224).
- **Keywords:** maxi_home, presence, at home, away, heavy run gate, idle gate, tailscale, sunshine, moonlight, ipad.

## Windows-MCP computer use
- **Status:** active since 8 Dec 2026 (load test passed: fresh T3 Claude thread got 21 mcp__windows-mcp__ tools; Snapshot + Screenshot worked, no visible console).
- **What it is:** the open-source Windows-MCP server (CursorTouch/Windows-MCP, MIT, v0.9.1 pinned) registered as a user-scope MCP server for Claude Code, so every new Claude thread (T3 included) gets `mcp__windows-mcp__*` tools: screenshots, window/UI list, click, type, scroll, launch apps.
- **Why (Maxi):** 8 Dec: "Why dont you have access to claudes computer use? Figure it out and fix it for good, to never run into this issue ever" (survey: Windows-MCP). Anthropic's own computer use in Claude Code is macOS-only and interactive-only, so T3's Claude (Agent SDK on Windows) never had it; the `anthropic-skills:computer-use` skill loaded in older threads but never brought tools.
- **What you would notice:** a `uvx.exe` / `python` (windows-mcp serve) process under each running Claude session; entry `windows-mcp` in `claude mcp list`.
- **Files:** `C:/Users/maximilian/.claude.json` top-level `mcpServers.windows-mcp` (command: WinGet `uvx.exe windows-mcp==0.9.1 serve`, env `ANONYMIZED_TELEMETRY=false`); package cached by uv.
- **Limits / side effects:** any Claude thread can control the PC without a prompt (T3 runs full-access); global rules on editing/gaming/visible use still apply. T3's "Computer use estimate and timer" hook keys on native computer-use tools, so it does not time these. Version pinned: update on purpose only.
- **Turn off / undo:** `claude mcp remove windows-mcp -s user`.
- **Origin:** [Gemini Neon test thread, 8 Dec](https://app.t3.codes/threads/fe3cfa8a-114c-4860-85d7-7f3a64ee0e06/39dfc0fc-159d-4442-89b9-063fcf4d8924).
- **Keywords:** windows-mcp, computer use, mcp__windows-mcp, uvx, CursorTouch, screenshot, mouse, keyboard.

## Antigravity CLI (agy)
- **Status:** active since 8 Dec 2026 (v1.5.26), signed in with the 09437334 Gmail (Google AI Pro); `agy models` lists Gemini 4 Neon low-xhigh; test prompt answered in 8 s.
- **What it is:** Google's official command-line coding agent, signed in with Maxi's Google AI Pro plan; used to reach Gemini 4 Neon for the Neon vs Claude test (checklist #231).
- **Why (Maxi):** 8 Dec: "Paid, get it connected pls" (D158), after buying Google AI Pro.
- **What you would notice:** `agy.exe` in `%LOCALAPPDATA%/agy/bin` (added to the user PATH by its installer); it updates itself in the background; credentials in Windows Credential Manager; a staging folder `%LOCALAPPDATA%/antigravity`.
- **T3 provider:** 8 Dec (Maxi: "can you connect it in t3?") `providerInstances.antigravity` enabled in `~/.t3/userdata/settings.json` with `config.binaryPath` = the agy.exe above; T3 then needs its own Google sign-in (Settings > Providers > Antigravity) to load models. Undo: set `enabled` false there.
- **Turn off / undo:** delete `%LOCALAPPDATA%/agy` and `%LOCALAPPDATA%/antigravity`, remove `...\agy\bin` from the user PATH, delete the Antigravity entry in Credential Manager.
- **Origin:** Gemini Neon test owner thread, 8 Dec 2026 (successor of mcp:cc323266).
- **Keywords:** agy, antigravity, gemini cli, gemini 4 neon, google ai pro.

## Neon delusion-max runner
- **Status:** running since 8 Dec 2026 16:42 Berlin (Maxi approved the prompt, D164-D167); stop = create staging/Pipeline rebuild/neon/STOP.
- **What it is:** skill `delusion-maxxing` (`C:/Users/maximilian/.codex/skills/delusion-maxxing/`, Claude junction in `~/.claude/skills`) with `scripts/neon_runner.py` + `scripts/launch.py`. When running: a hidden `pythonw.exe ... neon_runner.py <run_dir>` that starts `agy.exe -p` turns (Gemini Neon) in a worktree and holds a heavy compute claim "Pipeline rebuild neon". First run: run_dir `G/staging/Pipeline rebuild/neon/`, worktree `C:/Users/maximilian/wt-neon` (branch neon/delusion-max-20261208 on GitHub git-highlight-pipeline).
- **Why (Maxi):** 8 Dec D161 "set it up, give it a seperate local worktree ... just let it do it's thing. we need to delusion max here"; D163 skill name.
- **What you would notice:** pythonw.exe + agy.exe + py.exe pipeline legs in Task Manager, GPU busy, compute status "BUSY: Pipeline rebuild neon".
- **Turn off / undo:** create `<run_dir>/STOP` (runner kills the agy turn and releases the claim); `git worktree remove C:/Users/maximilian/wt-neon` once the branch is pushed.
- **Origin:** Pipeline rebuild + Farming recall owner thread mcp:launch:e6098a1d134bcd4cdab0e1891d830b981d6149b0f196b6d9e84035b3faf44685, 8 Dec 2026.
- **Keywords:** neon, delusion-maxxing, neon_runner, agy, wt-neon.
