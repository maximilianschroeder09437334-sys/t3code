# Fork build scripts (Android APK + Windows desktop installer)

Hand-run build recipes for this fork, kept here so GitHub holds them (they used to live only in a local
staging folder). They build only; nothing here installs T3 Code. `../fork-upstream/` holds the weekly
upstream catch-up tools (its `apk-build.sh` / `build_desktop.py` are the automated variants of these).

Every script has a usage header. No secrets live here: signing password, keystore and
`google-services.json` are read from the toolchain folder outside the repo at build time.

## Android APK (`android/`, built in WSL)

Run from Git Bash; the scripts call `wsl.exe -e bash -l build.sh <step> <sha>`. `bash -l` can return 1 on
success, so the `step=<step> exit=<code>` line is authoritative. Logs go to
`~/.local/share/t3code-mobile-<work>/logs/` inside WSL.

Settings (env, forwarded into WSL by `wslenv.sh`):

| Variable                               | Meaning                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `T3_APK_VERSION_CODE`                  | required, Android versionCode (must match `MAXI_ANDROID_VERSION_CODE` in `apps/mobile/app.config.ts`) |
| `T3_APK_LABEL`                         | required, build label in the APK name, e.g. `i51`                                                     |
| `T3_APK_OUT`                           | APK output folder as a WSL path (default `$T3_APK_TOOLCHAIN/apk-out`)                                 |
| `T3_APK_TOOLCHAIN`                     | java/, sdk/, gradle/, node/, signing/ (default `~/.local/share/t3code-maxi-build-20261101`)           |
| `T3_APK_GOOGLE_SERVICES`, `..._SHA256` | Firebase config file and its expected hash                                                            |
| `T3_APK_REPO`, `T3_APK_CERT_PREFIX`    | source repo, expected signing certificate prefix                                                      |
| `T3_APK_MARKERS_PRESENT` / `_ABSENT`   | `\|`-separated strings the JS bundle must / must not contain                                          |

- `build.sh <fetch\|deps\|prebuild\|gradle\|verify\|clean> <sha> [work]`: one step. fetch uses `git init` +
  `git fetch --depth 1 origin <sha>` from GitHub; never `git clone` the /mnt/c repo (3.9 GB .git, >10 min).
  prebuild checks the Expo config (`check-config.py`), patches release signing (`patch-signing.py`) and loads
  the public Clerk/relay config (`load-public-config.sh`); verify checks certificate, versionCode, ABIs,
  `apkBuildId` and markers (`check-apk.py`) and copies the APK + `.sha256` to `T3_APK_OUT`.
- `run-apk.sh <sha> [work]`: deps -> prebuild -> gradle -> verify. `all.sh <sha> [work]`: fetch + the rest under
  one compute claim (`compute_claim.py`, released on exit). `build-wait.sh` retries `all.sh` every 3 min while
  the claim is refused or DaVinci Resolve runs: Pipeline runs get the machine first (D28). `GIVEUP_EPOCH` sets
  an optional deadline.
- `machine-guard.py`: a free claim does not prove a free machine (11 Dec 2026: an emulator kept running after
  its claim was released, an APK build then grew WSL to 31 GB and a Pipeline leg died with WinError 1455).
  `all.sh` (before and after the claim), `test-wait.sh` and `d232-ab-wait.sh` refuse (exit 2, retried) while
  Windows free commit memory is below `T3_GUARD_COMMIT_MIN_GB` (20 / 16 / 12; 36 was never reached on an idle PC) or the GPU is above
  `T3_GUARD_GPU_UTIL_MAX` (30 %). WSL keeps its page cache after a build
  (vmmemWSL stayed at 16 GB), so `all.sh` drops it every 2 min during the build, and `all.sh` and `test-wait.sh` run
  `wsl-drop-cache.sh` as root on exit.
- `test.sh <sha> [work] [paths]` (WSL) / `test-wait.sh` (Git Bash, under a claim): unit tests at the build SHA.
- `compare-config.py a.apk b.apk`: relay + Clerk public config identical in two APKs.

### D232 emulator speed check (every mobile update)

Set `AGENT_DEVICE` to the agent-device command `device_open` returned for the emulator (`ADB_SERIAL`
defaults to `emulator-5554`).

- `d232-ab-wait.sh`: waits until Resolve is gone or the presence gate says GO, then takes the claim.
- `emulator-release.sh`: the only way to end emulator work (D232, proofs): ends your agent-device session, shuts
  the emulator, waits until qemu is gone, then releases the claim. Run it with `AGENT_DEVICE` still set and before
  `device_close` (which removes that command); a session left open locks the next thread out (`DEVICE_IN_USE`).
  Never release the claim by hand while the emulator runs.
- `d232-ab.sh <out> <base-label> <base.apk> <base-vc> <cand-label> <cand.apk> <cand-vc>`: blocks
  base/cand/base/cand, 3 reopens each after 3 min in background, installs with `-r -d` (keeps data and
  pairing). `BLOCKS="b4:<label>"` resumes. Uses `d232-overhead.sh` and `d232-timing.sh`.
- `d232-ab-table.py <out> <base-label> <cand-label>`: table + medians; FAIL when the candidate median
  is more than 0.3 s slower.
- `d232-cold.sh`: single cold-open timing. `usage-walk.sh`, `mark.py`, `mark-pair.py`: proof screenshots.

## Windows desktop installer (`desktop/`)

Never installs. Run hidden from Bash:

1. Short path: `MSYS2_ARG_CONV_EXCL='*' subst Y: '<folder holding the checkout>'` (makensis fails on paths
   > 260 chars; the build checks the worktree path is at most 40 chars). Remove later with `subst Y: /D`.
2. Source: a fork checkout with its own pnpm install, at the reviewed SHA, clean. The SHA must be on the
   published `-Branch`.
3. Put the pinned pnpm 12.14.0 `pnpm\bin` folder (`%LOCALAPPDATA%\vite-plus\data\package_manager\pnpm\<version>\pnpm\bin`)
   first on PATH in the launching Bash, else the staged `vp install --prod` fails with "No usable pnpm was
   found on PATH". The same applies to `node <checkout>/node_modules/vite-plus/bin/vp install --frozen-lockfile`
   in a fresh build checkout (~75 s; the react-native-enriched-markdown postinstall tar error is harmless).
4. `C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden
   -ExecutionPolicy Bypass -File desktop/run-worker.ps1 -Worktree Y:\<checkout> -ExpectedHead <sha>
   -Version <0.1.14-nightly.YYYYMMDD.NN> -Branch <branch> -Stage <output folder> -FeatureMarkers 'a|b'
   -NodeDir <folder with node.exe>` (or set `T3_BUILD_NODE_DIR`). Run it in the foreground via Bash
   `run_in_background`; the WMI launch (`launch-build.ps1`, `build-desktop.ps1` without `-Worker`) does not
   see the subst drive. ~10-12 min at BelowNormal / 4 cores; log files only, `worker.out` stays empty until
   it ends. Take the compute claim by hand around it (`compute_claim.py claim/release --heavy`).
5. Resumable: re-run with the same inputs to continue after a failed step; status in
   `<Stage>/desktop-build-status.json`.
6. Offer it: `bash desktop/offer.sh <Stage> <version> <fork checkout with deps> [previous NN]` writes the
   ready-update manifest, copies `win-unpacked` to `~/.t3/ready-update/win-unpacked` and checks the sha256 of
   `T3 Code (Nightly).exe`, `resources/app.asar`, `resources/server.asar` against `payloadHashes` in
   `artifact-verification.json` (kept as `artifact-verification-NN.json`). An install was once refused
   without `win-unpacked`.

Feature markers: add one per new feature (a string that survives minification; server-side Effect.fn span
names and log strings work too, found in `server.asar`). Never fewer than 8 chars.

Lessons:

- `.ps1` files carry a UTF-8 BOM (Windows PowerShell 5.1 needs it for non-ASCII); edit them with a
  BOM-preserving tool.
- pnpm 12.14.0 cannot reach the registry on some setups (os error 10013) and falls back to stale metadata,
  so the sidecar install can fail with ERR_PNPM_NO_MATCHING_VERSION: copy the failed stage's `server/`
  package.json (drop `packageManager`), pnpm-workspace.yaml and patches/ to a temp folder, run pnpm 12.26.0
  `install --prod --ignore-scripts` there with the home store, delete the failed stage and re-run. The builder
  already points `pnpm_config_store_dir` at the home store, which avoids most downloads.
- A wait-for-claim wrapper (loop `compute_claim.py try`, subst, worker, release, `subst Y: /D`) runs it
  unattended.
