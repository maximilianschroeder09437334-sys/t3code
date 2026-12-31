// oxlint-disable-next-line effecttsgo/node-builtin-import -- Windows file sharing needs a second process.
import * as NodeChildProcess from "node:child_process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { safeUpdateClockLabel } from "@t3tools/client-runtime/state/safe-update";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopUpdateNotice from "./DesktopUpdateNotice.ts";

const NOW = Date.parse("2026-12-06T17:30:00.000Z");
const BACK_AT = "2026-12-06T17:42:00.000Z";

/** A runtime dir with the files an update in flight leaves behind. */
const withRuntime = (
  files: Readonly<Record<string, string>>,
  input: { readonly relaunchedByWatchdog?: boolean; readonly nowMs?: number } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runtimeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-notice-" });
    for (const [name, contents] of Object.entries(files)) {
      const file = path.join(runtimeDir, name);
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, contents);
    }
    return yield* DesktopUpdateNotice.readUpdateNotice({
      runtimeDir,
      nowMs: input.nowMs ?? NOW,
      relaunchedByWatchdog: input.relaunchedByWatchdog ?? false,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const lock = (at = "2026-12-06T17:25:00.000Z") => JSON.stringify({ id: "u1", at });

describe("DesktopUpdateNotice", () => {
  it.effect("shows the notice with the back time while the watchdog holds the lock", () =>
    Effect.gen(function* () {
      const notice = yield* withRuntime({
        "updating.lock": lock(),
        "u1/go.json": JSON.stringify({ id: "u1", at: "2026-12-06T17:25:00.000Z", backAt: BACK_AT }),
        "u1/status.json": JSON.stringify({ phase: "installing" }),
      });
      assert.deepStrictEqual(notice, Option.some({ backAtMs: Date.parse(BACK_AT) }));
    }),
  );

  it.effect("still shows it without a back time (old go.json, or a time already past)", () =>
    Effect.gen(function* () {
      const old = yield* withRuntime({
        "updating.lock": lock(),
        "u1/go.json": JSON.stringify({ id: "u1", at: "2026-12-06T17:25:00.000Z" }),
      });
      assert.deepStrictEqual(old, Option.some({ backAtMs: null }));
      const late = yield* withRuntime(
        { "updating.lock": lock(), "u1/go.json": JSON.stringify({ backAt: BACK_AT }) },
        { nowMs: Date.parse(BACK_AT) + 60_000 },
      );
      assert.deepStrictEqual(late, Option.some({ backAtMs: null }));
    }),
  );

  it.effect("shows nothing without a lock", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone(yield* withRuntime({})));
      assert.isTrue(
        Option.isNone(yield* withRuntime({ "u1/go.json": JSON.stringify({ backAt: BACK_AT }) })),
      );
    }),
  );

  it.effect("lets the watchdog's own relaunch through", () =>
    Effect.gen(function* () {
      assert.isTrue(
        Option.isNone(
          yield* withRuntime({ "updating.lock": lock() }, { relaunchedByWatchdog: true }),
        ),
      );
    }),
  );

  it.effect("retires a legacy lock only for its own final result without a recovery hold", () =>
    Effect.gen(function* () {
      const stale = { "updating.lock": lock("2026-12-06T10:00:00.000Z") };
      const done = { id: "u1", phase: "done", outcome: "installed" };
      for (const outcome of ["installed", "rolled_back", "failed"]) {
        const files = { ...stale, "u1/status.json": JSON.stringify({ ...done, outcome }) };
        assert.isTrue(Option.isNone(yield* withRuntime(files)), outcome);
        assert.isTrue(
          Option.isSome(yield* withRuntime({ ...files, "rollback-failed.json": "{}" })),
        );
        assert.isTrue(
          Option.isSome(yield* withRuntime({ ...files, "u1/watchdog.live/child": "" })),
        );
      }
      for (const status of [
        { phase: "done" },
        { ...done, id: "U1" },
        { ...done, phase: "installing" },
        { ...done, outcome: "pending" },
        { ...done, outcome: "unknown" },
      ]) {
        assert.isTrue(
          Option.isSome(yield* withRuntime({ ...stale, "u1/status.json": JSON.stringify(status) })),
        );
      }
    }),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
    "keeps the notice during a live rollback after sleep and until the watchdog releases its handle",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const runtimeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-live-rollback-" });
        const dir = path.join(runtimeDir, "u1");
        yield* fs.makeDirectory(dir);
        yield* fs.writeFileString(
          path.join(runtimeDir, "updating.lock"),
          lock("2026-12-06T10:00:00.000Z"),
        );
        const recovery = path.join(runtimeDir, "rollback-failed.json");
        yield* fs.writeFileString(recovery, "{}");
        const read = DesktopUpdateNotice.readUpdateNotice({
          runtimeDir,
          nowMs: NOW,
          relaunchedByWatchdog: false,
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const child = yield* Effect.acquireRelease(
              Effect.sync(() =>
                NodeChildProcess.spawn(
                  "powershell.exe",
                  [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    `$ErrorActionPreference = 'Stop'
             $file = [IO.File]::Open((Join-Path $PWD 'watchdog.live'), 'CreateNew', 'Write', 'Read')
             [Console]::Out.WriteLine('held')
             [void][Console]::In.ReadLine()
             $file.Dispose()`,
                  ],
                  { cwd: dir, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
                ),
              ),
              (process) =>
                Effect.callback<void>((resume) => {
                  if (process.exitCode !== null || process.signalCode !== null)
                    return resume(Effect.void);
                  process.once("close", () => resume(Effect.void));
                  process.stdin.end("\n");
                }),
            );
            const held = yield* Effect.callback<boolean>((resume) => {
              child.once("error", () => resume(Effect.succeed(false)));
              child.once("exit", () => resume(Effect.succeed(false)));
              child.stdout.once("data", (answer) =>
                resume(Effect.succeed(String(answer).startsWith("held"))),
              );
            });
            assert.isTrue(held);
            assert.isTrue(Option.isSome(yield* read));
            yield* fs.remove(recovery);
            yield* fs.writeFileString(
              path.join(dir, "status.json"),
              JSON.stringify({ id: "u1", phase: "done", outcome: "rolled_back" }),
            );
            assert.isTrue(Option.isSome(yield* read));
          }),
        );
        assert.isTrue(Option.isNone(yield* read));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("requires both an old lock and a released watchdog before assuming a crash", () =>
    Effect.gen(function* () {
      const lockedAt = Date.parse("2026-12-06T17:25:00.000Z");
      const fresh = yield* withRuntime(
        { "updating.lock": lock(), "u1/watchdog.live": "" },
        { nowMs: lockedAt + DesktopUpdateNotice.LOCK_MAX_AGE_MS - 60_000 },
      );
      assert.isTrue(Option.isSome(fresh));
      const stale = yield* withRuntime(
        { "updating.lock": lock(), "u1/watchdog.live": "" },
        { nowMs: lockedAt + DesktopUpdateNotice.LOCK_MAX_AGE_MS + 60_000 },
      );
      assert.isTrue(Option.isNone(stale));
      for (const files of [{}, { "u1/watchdog.live/child": "" }] as const) {
        const unknown = yield* withRuntime(
          { "updating.lock": lock(), ...files },
          { nowMs: lockedAt + 2 * DesktopUpdateNotice.LOCK_MAX_AGE_MS },
        );
        assert.isTrue(Option.isSome(unknown));
      }
      assert.strictEqual(DesktopUpdateNotice.LOCK_MAX_AGE_MS, 60 * 60_000);
    }),
  );

  it("offers Open anyway as the second dialog button", () => {
    assert.deepStrictEqual([...DesktopUpdateNotice.UPDATE_NOTICE_BUTTONS], ["OK", "Open anyway"]);
    assert.strictEqual(DesktopUpdateNotice.OPEN_ANYWAY_RESPONSE, 1);
    const detail = DesktopUpdateNotice.updateNoticeDetail("home/runtime/safe-update/updating.lock");
    assert.include(detail, "updater, installer and rollback have all stopped");
    assert.include(detail, 'renaming "home/runtime/safe-update/updating.lock"');
  });

  it.effect("shows the notice for an unreadable or unsafe lock without following its path", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isSome(yield* withRuntime({ "updating.lock": "not json" })));
      assert.isTrue(
        Option.isSome(
          yield* withRuntime({
            "updating.lock": JSON.stringify({ id: "..\\x", at: "2026-12-06T17:25:00.000Z" }),
          }),
        ),
      );
    }),
  );

  it("words the notice the same as the banner and the toast", () => {
    const backAtMs = Date.parse(BACK_AT);
    assert.strictEqual(
      DesktopUpdateNotice.updateNoticeMessage({ backAtMs }),
      `T3 is updating, back ~${safeUpdateClockLabel(backAtMs)}. It reopens by itself.`,
    );
  });

  it("shows the local return time in 12-hour format", () => {
    for (const [hour, clock] of [
      [0, "12:05 AM"],
      [12, "12:05 PM"],
      [19, "7:05 PM"],
    ] as const) {
      // oxlint-disable-next-line effecttsgo/global-date -- local wall time in the host time zone
      const backAtMs = new Date(2026, 11, 6, hour, 5).getTime();
      assert.strictEqual(
        DesktopUpdateNotice.updateNoticeMessage({ backAtMs }),
        `T3 is updating, back ~${clock}. It reopens by itself.`,
      );
    }
    assert.strictEqual(
      DesktopUpdateNotice.updateNoticeMessage({ backAtMs: null }),
      "T3 is updating. It reopens by itself.",
    );
  });
});
