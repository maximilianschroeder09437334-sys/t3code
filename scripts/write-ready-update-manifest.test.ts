// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { writeReadyUpdateManifest } from "./write-ready-update-manifest.ts";

describe("writeReadyUpdateManifest", () => {
  it("takes version and source head from artifact-verification.json and hashes the installer", () => {
    using stage = tempDir();
    const release = NodePath.join(stage.path, "windows-release");
    NodeFS.mkdirSync(release);
    const installer = NodePath.join(release, "T3-Code-1.2.3-x64.exe");
    NodeFS.writeFileSync(installer, "installer");
    NodeFS.writeFileSync(
      NodePath.join(stage.path, "artifact-verification.json"),
      JSON.stringify({ version: "1.2.3-fork.1", sourceHead: "abc123" }),
    );
    const dir = NodePath.join(stage.path, "ready");
    const { manifest } = writeReadyUpdateManifest({
      installer,
      dir,
      now: new Date("2026-12-05T10:00:00.000Z"),
    });
    expect(manifest).toEqual({
      installerPath: installer,
      sha256: NodeCrypto.createHash("sha256").update("installer").digest("hex"),
      version: "1.2.3-fork.1",
      sourceHead: "abc123",
      builtAt: "2026-12-05T10:00:00.000Z",
    });
    expect(
      JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "ready-update.json"), "utf8")),
    ).toEqual(manifest);
  });

  it("falls back to the installer file name and refuses a missing installer", () => {
    using stage = tempDir();
    const installer = NodePath.join(stage.path, "T3-Code-4.5.6-x64.exe");
    NodeFS.writeFileSync(installer, "x");
    const { manifest } = writeReadyUpdateManifest({ installer, dir: stage.path });
    expect(manifest.version).toBe("4.5.6");
    expect(() =>
      writeReadyUpdateManifest({
        installer: NodePath.join(stage.path, "none.exe"),
        dir: stage.path,
      }),
    ).toThrow("Installer not found");
  });
});

function tempDir() {
  const path = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ready-manifest-"));
  return { path, [Symbol.dispose]: () => NodeFS.rmSync(path, { recursive: true, force: true }) };
}
