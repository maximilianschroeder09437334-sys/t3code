---
name: t3-safe-update
description: Install a T3 Code desktop build and restart T3 on its Windows host, including when the user drives it remotely, without killing T3 or orphaning threads. Use whenever a task would install, update, restart, or stop the running T3 Code app.
---

# Safe T3 Code update

`t3_safe_update` is the only sanctioned way to install a build and restart T3.
Never run a T3 installer, `taskkill`/`Stop-Process` on T3, `t3 service restart`,
or reboot the host yourself: that kills the thread you run in. Approved
`before_tool` hooks block those commands, and the server refuses an update
restart without a recorded resume intent.

## Before you call it

1. Get the user's explicit go-ahead. Installing and restarting are always gated.
2. Build or download the NSIS installer (`T3-Code-<version>-x64.exe`) and get
   its SHA-256: `(Get-FileHash -Algorithm SHA256 <path>).Hash`.
3. Commit or checkpoint your own work. Your turn ends when T3 closes.

## Call

`t3_safe_update({ installerPath, sha256, targetVersion })`. Optional
`installDir` (defaults to the running app's) and `quiesceTimeoutSeconds`
(default 60). It:

- refuses on a hash or version mismatch, or while another thread waits on an
  approval (resolve it, then retry);
- keeps a rollback copy, waits for other threads, then pauses those still running;
- hands off to a detached Scheduled Task that closes T3 about 20 s later,
  installs, relaunches, and rolls back if the new server does not come up
  within 3 minutes.

End your turn right after it returns. This thread is continued after the
restart with `Update to <version> finished: <result>`, and the paused threads
are resumed.

## Remotely

The flow is the same from the phone or another device. Expect the connection
to drop for one to three minutes. The keepalive watchdog
(`scripts/safe-update/keepalive.ps1 -Install`) relaunches T3 at logon and after a
crash, and it stays out of the way while an update is installing.

## After the restart

- `installed`: check the version in Settings, open one paused thread to see it
  resumed, and continue your task.
- `rolled back` or `failed`: report the result line to the user. The previous
  build is running. Details are in
  `<T3 home>\runtime\safe-update\<id>\watchdog.log` and `status.json`.
- No continuation message after about five minutes: ask the user to check that
  T3 is open. The rollback copy is in `<T3 home>\runtime\safe-update\<id>\rollback`.

## Rolling back by hand

Only with the user's go-ahead: run `t3_safe_update` again with the previous
build's installer. When T3 cannot start at all, close T3, mirror the rollback
copy over the install directory
(`robocopy <rollback> "%LOCALAPPDATA%\Programs\t3code" /MIR`), and start T3.

## Mobile builds

Send IPA/APK artifacts to a phone with Taildrop:
`scripts/safe-update/send-mobile-build.ps1 -Device <tailnet device name> -Path <file or folder>`.
