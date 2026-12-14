// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- synchronous Node builtin outside an Effect context; wall-clock Date for display, comparison or a fixed instant
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { writeReadyApkManifest } from "./write-ready-apk-manifest.ts";

describe("writeReadyApkManifest", () => {
  it("copies the APK into the folder and records its hash, build and version", () => {
    using stage = tempDir();
    const apk = NodePath.join(stage.path, "app-release.apk");
    NodeFS.writeFileSync(apk, "apk-bytes");
    const dir = NodePath.join(stage.path, "ready");
    const { manifest } = writeReadyApkManifest({
      apk,
      dir,
      buildId: "abc123",
      buildLabel: "i51",
      versionName: "2.2.9",
      versionCode: 17,
      now: new Date("2026-12-05T10:00:00.000Z"),
    });
    expect(manifest).toEqual({
      apkPath: "app-release.apk",
      sha256: NodeCrypto.createHash("sha256").update("apk-bytes").digest("hex"),
      buildId: "abc123",
      versionName: "2.2.9",
      buildLabel: "i51",
      versionCode: 17,
      builtAt: "2026-12-05T10:00:00.000Z",
    });
    expect(JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "ready-apk.json"), "utf8"))).toEqual(
      manifest,
    );
    expect(NodeFS.readFileSync(NodePath.join(dir, "app-release.apk"), "utf8")).toBe("apk-bytes");
  });

  it("replaces the previously offered APK and leaves unrelated files", () => {
    using stage = tempDir();
    const dir = NodePath.join(stage.path, "ready");
    NodeFS.mkdirSync(dir);
    NodeFS.writeFileSync(NodePath.join(dir, "keep.txt"), "mine");
    for (const name of ["old.apk", "new.apk"]) {
      const apk = NodePath.join(stage.path, name);
      NodeFS.writeFileSync(apk, name);
      writeReadyApkManifest({ apk, dir, buildId: name, versionName: "1.0.0", versionCode: 1 });
    }
    expect(NodeFS.readdirSync(dir).toSorted()).toEqual(["keep.txt", "new.apk", "ready-apk.json"]);
  });

  it("republishes an APK already in the folder without deleting it", () => {
    using stage = tempDir();
    const apk = NodePath.join(stage.path, "app.apk");
    NodeFS.writeFileSync(apk, "x");
    for (const buildId of ["one", "two"])
      writeReadyApkManifest({
        apk,
        dir: stage.path,
        buildId,
        versionName: "1.0.0",
        versionCode: 1,
      });
    expect(NodeFS.existsSync(apk)).toBe(true);
  });

  it("reads the version from app.config.ts and refuses a missing or non-apk file", () => {
    using stage = tempDir();
    const appConfig = NodePath.join(stage.path, "app.config.ts");
    NodeFS.writeFileSync(
      appConfig,
      'const MAXI_ANDROID_MARKETING_VERSION = "2.2.9";\nconst MAXI_ANDROID_VERSION_CODE = 17;\n',
    );
    const apk = NodePath.join(stage.path, "a.apk");
    NodeFS.writeFileSync(apk, "x");
    const { manifest } = writeReadyApkManifest({ apk, dir: stage.path, buildId: "b", appConfig });
    expect(manifest).toMatchObject({ versionName: "2.2.9", versionCode: 17 });
    expect(() => writeReadyApkManifest({ apk, dir: stage.path, buildId: "b" })).not.toThrow();
    expect(() =>
      writeReadyApkManifest({
        apk,
        dir: stage.path,
        buildId: "b",
        appConfig: NodePath.join(stage.path, "none.ts"),
      }),
    ).toThrow();
    expect(() =>
      writeReadyApkManifest({
        apk: NodePath.join(stage.path, "none.apk"),
        dir: stage.path,
        buildId: "b",
        versionName: "1",
        versionCode: 1,
      }),
    ).toThrow("APK not found");
    const notApk = NodePath.join(stage.path, "a.zip");
    NodeFS.writeFileSync(notApk, "x");
    expect(() =>
      writeReadyApkManifest({
        apk: notApk,
        dir: stage.path,
        buildId: "b",
        versionName: "1",
        versionCode: 1,
      }),
    ).toThrow("Not an .apk");
  });

  it("dates a real commit by its commit time, the same one the APK embeds, and needs a build id", () => {
    using stage = tempDir();
    const apk = NodePath.join(stage.path, "app.apk");
    NodeFS.writeFileSync(apk, "x");
    const git = (args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("git", [...args], {
        encoding: "utf8",
        windowsHide: true,
      }).trim();
    const head = git(["rev-parse", "HEAD"]);
    const committedAt = new Date(git(["show", "-s", "--format=%cI", head])).toISOString();
    const base = { apk, dir: stage.path, versionName: "1", versionCode: 1, now: new Date(0) };
    expect(writeReadyApkManifest({ ...base, buildId: head }).manifest.builtAt).toBe(committedAt);
    expect(() => writeReadyApkManifest({ ...base, buildId: " " })).toThrow("No build id");
  });
});

function tempDir() {
  const path = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ready-apk-manifest-"));
  return { path, [Symbol.dispose]: () => NodeFS.rmSync(path, { recursive: true, force: true }) };
}
