---
name: t3-safe-update
description: Install a T3 Code desktop build and restart T3 on its Windows host, including when the user drives it remotely, without killing T3 or orphaning threads. Use whenever a task would install, update, restart, or stop the running T3 Code app.
---

# Safe T3 Code update

`t3_safe_update` is the only sanctioned way to install a build and restart T3.
Never run a T3 installer, `taskkill`/`Stop-Process` on T3, `t3 service restart`,
or reboot the host yourself: that kills the thread you run in. Approved
`before_tool` hooks block those commands, and the server refuses an update
restart unless a safe update is paused and armed.

## Before you call it

1. Get the user's explicit go-ahead. Installing and restarting are always gated.
2. Build or download the NSIS installer (`T3-Code-<version>-x64.exe`) and get
   its SHA-256: `(Get-FileHash -Algorithm SHA256 <path>).Hash`.
3. Commit or checkpoint your own work. Your turn ends when T3 closes.

## Call

`t3_safe_update({ installerPath, sha256, targetVersion })`, optional `installDir`
(defaults to the running app's). It refuses on a hash or version mismatch and
while another update is active, then queues the update:

1. Every thread with an active run is asked for an ETA. Answer for your own
   thread with `t3_update_eta({ minutes, savePoint })`: minutes until you can
   stop at a safe point with your subagents and background jobs stopped.
2. All threads get one save-point time (the largest ETA, capped; silent threads
   do not extend it and get a reminder then). Reach it: commit/push, stop
   background jobs and subagents, end your turn. If everyone is idle earlier,
   it proceeds at once.
3. From the save point on, new runs are held (messages queue, nothing is lost).
   Nothing is ever interrupted. If threads are still busy after the grace
   period, the update is cancelled, held runs are released and you are told why.
4. At queue time a detached, hidden Scheduled Task starts the watchdog. While
   threads still work it arms: target and rollback installers verified, disk
   room for the database save point, preflight on a database copy. If it
   refuses, the update is cancelled at once. Once everything is idle, the
   paused threads are recorded and the armed watchdog is released: it closes
   only the exact install, saves the database, installs and relaunches, and
   rolls back (previous installer plus database restore) if the installed files
   are not the build the preflight tested (main exe, `app.asar`, `server.asar`)
   or the new server does not acknowledge itself. If T3's server exits on its
   own after the release (a crash), it closes and installs nothing.

The watchdog's install logic lives outside the app, in the t3-safe-update
skill (`scripts/t3-update-watchdog.ps1`). Without
`T3CODE_SAFE_UPDATE_WATCHDOG_SCRIPT` pointing at it nothing is queued. It also
needs `T3CODE_SAFE_UPDATE_PREFLIGHT_SCRIPT` (the skill's `scripts/t3-preflight.ps1`,
which starts the target's unpacked build on a standalone database copy, or `none`
to skip the preflight explicitly) and the running version's installer in the rollback
store (`T3CODE_SAFE_UPDATE_INSTALLER_STORE`, default
`<T3 home>\safe-update\installers\<version>.exe` plus `<version>.exe.sha256`).
Each verified install adds itself there as the next rollback. Dry run on
isolated state (fake installers and app, real watchdog task, this worktree's
server as the restarted T3): in `apps/server`,
`SAFE_UPDATE_DRY_RUN_WATCHDOG=<skill>\scripts\t3-update-watchdog.ps1 vp test run src/safeUpdate/SafeUpdateDryRun.integration.test.ts`
(three cases, about 6 min).

End your turn when you reach the save point. After the restart every paused
thread, yours included, gets a continuation with the result
(`T3 Code was updated to <version>` / `rolled back to <version>`). Threads that
do not start a run within a few minutes get one retry; then you are alerted.

Limits (minutes unless noted) come from the server's environment:
`T3CODE_SAFE_UPDATE_ETA_REPLY_MINUTES` (5), `_ALIGNED_CAP_MINUTES` (90),
`_PICKUP_MINUTES` (3), `_ARM_TIMEOUT_MINUTES` (20: how long
the watchdog may take to prove the rollback; new runs are held only after that,
so threads keep working while it arms), `_HOLD_CAP_MINUTES` (5: once new runs are
held, the update is cancelled or failed and the hold released if it has not been
released to the watchdog by then), `_GO_TIMEOUT_MINUTES` (10, margin on top of the whole wait),
`_CLOSE_STALL_MINUTES` (5: a released watchdog that has not closed T3 or
reported progress by then is called off through `close.claim`; held runs resume
and you are told),
`_VERDICT_WAIT_MINUTES` (4), `_ACK_TIMEOUT_SECONDS` (480), `_POLL_SECONDS` (5).

## Install update button

Settings (About) and a composer banner offer "Install update" for a built installer, without an agent
calling `t3_safe_update`. Set `T3CODE_SAFE_UPDATE_READY_DIR` to a folder, then after a verified
desktop build run
`node scripts/write-ready-update-manifest.ts --installer <T3-Code-x.y.z-x64.exe>` (version and
source head come from the `artifact-verification.json` beside or above the installer). It copies
the installer into that folder (replacing the previous ready one) and writes `ready-update.json`
there; the button shows while that version is newer than the running one, and only for an `.exe`
inside the folder. The click runs this same flow with the user as issuer, and the installer's hash
is checked again at queue time.

## Remotely

The flow is the same from the phone or another device. Expect the connection
to drop for one to three minutes. The keepalive watchdog
(`scripts/safe-update/keepalive.ps1 -Install`) relaunches T3 at logon and after a
crash, and it stays out of the way while an update is installing or after a
failed rollback.

## After the restart

- `installed`: check the version in Settings, open one paused thread to see it
  resumed, and continue your task.
- `rolled back` or `failed`: report the result line to the user. The previous
  build is running. Details are in
  `<T3 home>\runtime\safe-update\<id>\watchdog.log` and `status.json`.
- Rollback failed: T3 stays closed (keepalive too) and a board alert goes out.
  `<T3 home>\runtime\safe-update\rollback-failed.json` lists the save point,
  both installers and the recovery steps; delete it and `updating.lock` after
  recovering.
- No continuation message after about five minutes: ask the user to check that
  T3 is open. The database save point is in `<T3 home>\backups\before-<version>-<id>`.

## Rolling back by hand

Only with the user's go-ahead: run `t3_safe_update` again with the previous
build's installer. When T3 cannot start at all, close T3, mirror the rollback
copy over the install directory
(`robocopy <rollback> "%LOCALAPPDATA%\Programs\t3code" /MIR`), and start T3.

## Mobile builds

Send IPA/APK artifacts to a phone with Taildrop:
`scripts/safe-update/send-mobile-build.ps1 -Device <tailnet device name> -Path <file or folder>`.

### Publishing an APK for the phone's own update

The Maxi Android app (`T3CODE_MAXI_ANDROID=1`) shows "Update available" when the PC offers a build other
than the one it was built from, downloads it over its connection, checks its SHA-256 and opens the Android
installer. Set `T3CODE_SAFE_UPDATE_READY_APK_DIR` on the server to a folder, then after a verified build run
`node scripts/write-ready-apk-manifest.ts --apk <app-release.apk>` (`--dir`, `--build-id`, `--version-name`,
`--version-code` override the env folder, `git rev-parse HEAD` and `app.config.ts`). It copies the APK there,
writes `ready-apk.json` and deletes the APK the previous manifest offered. Build the APK from the commit you
publish: the app embeds `git rev-parse HEAD` (or `T3CODE_APK_BUILD_ID`) at build time, and signing must stay
the same key or Android refuses the update. A build with no embedded id offers nothing.
