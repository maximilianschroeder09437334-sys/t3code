# Weekly upstream catch-up

Tools for merging the newest official nightly into this fork. `main` is what is installed; each run
merges into `upstream-weekly/<YYYY-MM-DD>` and moves `main` only after the install is healthy.

The nightly is the `v<x.y.z>-nightly.<date>.<run>` tag of `pingdotgg/t3code` with the highest
(date, run). Nothing newer than what `main` contains means nothing to do.

Logs and outputs go to folders outside the checkout. Every script has `--help` or a usage header.

| Script             | Does                                                                  | Used in           |
| ------------------ | --------------------------------------------------------------------- | ----------------- |
| `nightly.py`       | newest nightly, dry merge, conflicts by area, new migrations, version | first             |
| `tsc.py`           | typecheck; with baselines only new errors count                       | after merge       |
| `tests.py`         | tests per package with one log each                                   | after merge       |
| `basecmp.py`       | which failures neither the installed build nor upstream has           | after merge       |
| `wait_clear.py`    | waits until no other heavy run holds the machine                      | before heavy runs |
| `build_desktop.py` | builds, verifies and publishes the Windows installer                  | build             |
| `apk-build.sh`     | signed Android APK in WSL (`apk_checks.py` verifies it)               | build             |
| `quiet_check.py`   | not editing, gaming, using the PC or night                            | install           |

`desktop-markers.json` lists strings of our features the packaged app must contain. When upstream
rewording breaks one on purpose, replace it; a lost feature is a failed merge. Bump
`MAXI_ANDROID_VERSION_CODE` in `apps/mobile/app.config.ts` before building the APK.

## Migration ledger trap

Our migrations live in `t3_custom_migrations`, upstream's in `effect_sql_migrations`. New upstream
migrations merge without conflict but the server then refuses the existing database ("Unknown schema
history") until their histories are in `migrationSchemaCatalog.json`: run
`node scripts/generate-migration-schema-catalog.ts` in `apps/server` and prove the upgrade on a
database copy (`vp run migrate-dev-db`). An older build refuses an upgraded database, so a rollback
must restore the database with the app, as the safe update does.
