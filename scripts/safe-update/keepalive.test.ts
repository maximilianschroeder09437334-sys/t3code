import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "keepalive.ps1");

/** keepalive.ps1 -Status against a throwaway T3 home and an empty install dir. */
const held = (markers: ReadonlyArray<string>) => {
  const home = mkdtempSync(join(tmpdir(), "t3-keepalive-"));
  try {
    const state = join(home, "runtime", "safe-update");
    mkdirSync(state, { recursive: true });
    for (const marker of markers) writeFileSync(join(state, marker), "{}");
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const done = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `(& ${quote(script)} -Status -InstallDir ${quote(home)} -T3Home ${quote(home)}).Held`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    expect(done.status, done.stderr).toBe(0);
    return done.stdout.trim();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

describe.skipIf(process.platform !== "win32")("keepalive (Windows only: it is a PowerShell task)", () => {
  it("never relaunches T3 after a failed rollback, however old the update lock is", () => {
    expect(held([])).toBe("False");
    expect(held(["rollback-failed.json"])).toBe("True");
  });
});
