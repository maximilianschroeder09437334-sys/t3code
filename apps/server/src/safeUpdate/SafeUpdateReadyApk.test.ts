import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ReadyApk from "./SafeUpdateReadyApk.ts";

const SHA = "AB".repeat(32);

const setup = Effect.fn("test.readyApkSetup")(function* (
  manifest: Record<string, unknown> | null = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ready-apk-" });
  const dir = path.join(base, "ready");
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, "app.apk"), "apk-bytes");
  yield* fs.writeFileString(path.join(dir, "notes.txt"), "not an apk");
  yield* fs.writeFileString(path.join(base, "outside.apk"), "outside");
  if (manifest !== null)
    yield* fs.writeFileString(
      path.join(dir, "ready-apk.json"),
      JSON.stringify({
        apkPath: "app.apk",
        sha256: SHA,
        buildId: "abc123",
        versionName: "2.2.9",
        versionCode: 17,
        builtAt: "2026-12-05T10:00:00.000Z",
        ...manifest,
      }),
    );
  return { dir, base };
});

describe("SafeUpdateReadyApk", () => {
  it.layer(NodeServices.layer)((it) => {
    it.effect(
      "offers the APK the manifest describes with its size, resolved inside the folder",
      () =>
        Effect.gen(function* () {
          const { dir } = yield* setup();
          const path = yield* Path.Path;
          const ready = Option.getOrThrow(yield* ReadyApk.readReadyApk(dir));
          expect(ready).toEqual({
            apkPath: path.join(dir, "app.apk"),
            sha256: SHA.toLowerCase(),
            buildId: "abc123",
            versionName: "2.2.9",
            versionCode: 17,
            sizeBytes: 9,
            builtAt: "2026-12-05T10:00:00.000Z",
          });
          const labelled = yield* setup({ buildLabel: "i51" });
          expect(Option.getOrThrow(yield* ReadyApk.readReadyApk(labelled.dir))).toMatchObject({
            buildLabel: "i51",
          });
        }),
    );

    it.effect("offers nothing without a manifest", () =>
      Effect.gen(function* () {
        const { dir } = yield* setup(null);
        expect(Option.isNone(yield* ReadyApk.readReadyApk(dir))).toBe(true);
      }),
    );

    it.effect("ignores a malformed manifest or an APK that is not a file inside the folder", () =>
      Effect.gen(function* () {
        for (const manifest of [
          { sha256: "not-a-hash" },
          { buildId: "../evil" },
          { versionCode: 0 },
          { versionCode: 1.5 },
          { builtAt: "yesterday" },
          { apkPath: "gone.apk" },
          { apkPath: "../outside.apk" },
          { apkPath: "notes.txt" },
          { apkPath: "." },
          { apkPath: "" },
        ]) {
          const { dir } = yield* setup(manifest);
          expect(Option.isNone(yield* ReadyApk.readReadyApk(dir))).toBe(true);
        }
      }),
    );

    it.effect("refuses an absolute path to an APK outside the folder", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { dir, base } = yield* setup();
        const outside = path.join(base, "outside.apk");
        yield* (yield* FileSystem.FileSystem).writeFileString(
          path.join(dir, "ready-apk.json"),
          JSON.stringify({
            apkPath: outside,
            sha256: SHA,
            buildId: "abc123",
            versionName: "2.2.9",
            versionCode: 17,
            builtAt: "2026-12-05T10:00:00.000Z",
          }),
        );
        expect(Option.isNone(yield* ReadyApk.readReadyApk(dir))).toBe(true);
      }),
    );

    it.effect("refuses a link inside the folder that points to an APK outside it", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dir, base } = yield* setup({ apkPath: "linked.apk" });
        const linked = yield* fs
          .symlink(path.join(base, "outside.apk"), path.join(dir, "linked.apk"))
          .pipe(Effect.option);
        // Windows without symlink rights cannot create the link; nothing to test there.
        if (Option.isNone(linked)) return;
        expect(Option.isNone(yield* ReadyApk.readReadyApk(dir))).toBe(true);
      }),
    );

    it.effect("reads the folder from the environment setting and treats blank as unset", () =>
      Effect.gen(function* () {
        const { dir } = yield* setup();
        const withDir = (value: string) =>
          ReadyApk.currentReadyApk.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({ env: { T3CODE_SAFE_UPDATE_READY_APK_DIR: value } }),
              ),
            ),
          );
        expect(Option.isSome(yield* withDir(dir))).toBe(true);
        expect(Option.isNone(yield* withDir("  "))).toBe(true);
        expect(Option.isNone(yield* ReadyApk.currentReadyApk)).toBe(true);
      }),
    );
  });
});
