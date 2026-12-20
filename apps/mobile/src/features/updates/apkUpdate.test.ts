import { describe, expect, it, vi } from "vite-plus/test";

import { type ApkUpdateSteps, parseInstalledApkBuild, runApkUpdate } from "./apkUpdate";

const offer = { sha256: "AB".repeat(32), sizeBytes: 100 };

function steps(overrides: Partial<ApkUpdateSteps> = {}) {
  const calls: string[] = [];
  const all: ApkUpdateSteps = {
    download: vi.fn(async (onProgress) => {
      calls.push("download");
      onProgress(0.5);
    }),
    inspect: vi.fn(async () => {
      calls.push("inspect");
      return { sizeBytes: 100, sha256: "ab".repeat(32) };
    }),
    whenForeground: vi.fn(async () => {
      calls.push("foreground");
    }),
    openInstaller: vi.fn(async () => {
      calls.push("install");
    }),
    remove: vi.fn(() => {
      calls.push("remove");
    }),
    ...overrides,
  };
  return { all, calls };
}

describe("runApkUpdate", () => {
  it("installs a file matching the offer, then deletes it", async () => {
    const { all, calls } = steps();
    const seen: string[] = [];
    const outcome = await runApkUpdate(offer, all, (status, progress) =>
      seen.push(`${status}:${progress}`),
    );
    expect(outcome).toEqual({ ok: true });
    expect(calls).toEqual(["download", "inspect", "foreground", "install", "remove"]);
    expect(seen).toEqual([
      "downloading:null",
      "downloading:0.5",
      "verifying:null",
      "installing:null",
    ]);
  });

  it("deletes a file with the wrong hash and never opens the installer", async () => {
    const { all, calls } = steps({
      inspect: async () => ({ sizeBytes: 100, sha256: "cd".repeat(32) }),
    });
    const outcome = await runApkUpdate(offer, all, () => {});
    expect(outcome).toMatchObject({ ok: false, kind: "mismatch" });
    expect(calls).toEqual(["download", "remove"]);
    expect(all.openInstaller).not.toHaveBeenCalled();
  });

  it("refuses a file of the wrong size even when the hash matches", async () => {
    const { all } = steps({
      inspect: async () => ({ sizeBytes: 99, sha256: "ab".repeat(32) }),
    });
    expect(await runApkUpdate(offer, all, () => {})).toMatchObject({
      ok: false,
      kind: "mismatch",
    });
    expect(all.openInstaller).not.toHaveBeenCalled();
    expect(all.remove).toHaveBeenCalledOnce();
  });

  it("reports a failed download or installer and still deletes the file", async () => {
    const download = steps({
      download: async () => {
        throw new Error("Network lost");
      },
    });
    expect(await runApkUpdate(offer, download.all, () => {})).toEqual({
      ok: false,
      kind: "failed",
      message: "Network lost",
    });
    expect(download.all.remove).toHaveBeenCalledOnce();
    expect(download.all.inspect).not.toHaveBeenCalled();

    const installer = steps({
      openInstaller: async () => {
        throw new Error("No installer");
      },
    });
    expect(await runApkUpdate(offer, installer.all, () => {})).toMatchObject({
      ok: false,
      kind: "failed",
    });
    expect(installer.all.remove).toHaveBeenCalledOnce();
  });
});

describe("parseInstalledApkBuild", () => {
  it("reads the embedded build id and time", () => {
    expect(
      parseInstalledApkBuild({ apkBuildId: "abc", apkBuiltAt: "2026-12-05T10:00:00.000Z" }),
    ).toEqual({ buildId: "abc", builtAt: "2026-12-05T10:00:00.000Z" });
    expect(parseInstalledApkBuild({ apkBuildId: "abc" })).toEqual({
      buildId: "abc",
      builtAt: null,
    });
  });

  it("reads the build's own name when it embedded one", () => {
    expect(parseInstalledApkBuild({ apkBuildId: "abc", apkBuildLabel: "i62" })).toEqual({
      buildId: "abc",
      builtAt: null,
      buildLabel: "i62",
    });
    expect(parseInstalledApkBuild({ apkBuildId: "abc", apkBuildLabel: "" })).toEqual({
      buildId: "abc",
      builtAt: null,
    });
  });

  it("is none for a build that embedded no id", () => {
    expect(parseInstalledApkBuild(undefined)).toBeNull();
    expect(parseInstalledApkBuild({})).toBeNull();
    expect(parseInstalledApkBuild({ apkBuildId: "" })).toBeNull();
    expect(parseInstalledApkBuild({ apkBuildId: 7 })).toBeNull();
  });
});
