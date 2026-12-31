// oxlint-disable effecttsgo/node-builtin-import -- Plain Node script, no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { describe, expect, it } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "keepalive.ps1");

/** keepalive.ps1 -Status against a throwaway T3 home and an empty install dir. */
const held = (markers: ReadonlyArray<string>, setup = "") => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-keepalive-"));
  try {
    const state = NodePath.join(home, "runtime", "safe-update");
    NodeFS.mkdirSync(state, { recursive: true });
    for (const marker of markers) NodeFS.writeFileSync(NodePath.join(state, marker), "{}");
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const done = NodeChildProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `$ErrorActionPreference = 'Stop'
         $state = ${quote(state)}
         ${setup}
         (& ${quote(script)} -Status -InstallDir ${quote(home)} -T3Home ${quote(home)}).Held`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    expect(done.status, done.stderr).toBe(0);
    return done.stdout.trim();
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
};

describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "keepalive (Windows only: it is a PowerShell task)",
  () => {
    const finished = { id: "u1", phase: "done", outcome: "installed" };
    it.each([
      { status: finished, expected: "False" },
      { status: { ...finished, outcome: "rolled_back" }, expected: "False" },
      { status: { ...finished, outcome: "failed" }, expected: "False" },
      { status: { ...finished, id: "U1" }, expected: "True" },
      { status: { ...finished, phase: "installing" }, expected: "True" },
      { status: { ...finished, outcome: "pending" }, expected: "True" },
      { status: { phase: "done" }, expected: "True" },
      { status: finished, recovery: true, expected: "True" },
      { status: finished, live: true, expected: "False" },
      { status: { ...finished, outcome: "rolled_back" }, live: true, expected: "False" },
      { status: finished, live: true, recovery: true, expected: "True" },
      { status: { ...finished, outcome: "failed" }, live: true, expected: "True" },
      { status: { ...finished, id: "U1" }, live: true, expected: "True" },
      {
        status: { ...finished, phase: "installing", outcome: "pending" },
        live: true,
        expected: "True",
      },
    ])("checks identity, result and recovery before releasing an old lock %j", (example) => {
      const setup = `
        $lock = Join-Path $state 'updating.lock'
        [IO.File]::WriteAllText($lock, '{"id":"u1"}')
        [IO.File]::SetLastWriteTimeUtc($lock, [DateTime]::UtcNow.AddHours(-2))
        $dir = [IO.Directory]::CreateDirectory((Join-Path $state 'u1'))
        [IO.File]::WriteAllText((Join-Path $dir.FullName 'status.json'), '${JSON.stringify(example.status)}')
        ${"live" in example ? "$handle = [IO.File]::Open((Join-Path $dir.FullName 'watchdog.live'), 'CreateNew', 'Write', 'Read')" : ""}
      `;
      expect(held("recovery" in example ? ["rollback-failed.json"] : [], setup)).toBe(
        example.expected,
      );
    });

    it("still holds after sleep until Windows releases this update's watchdog handle", () => {
      const stale = `
        $lock = Join-Path $state 'updating.lock'
        [IO.File]::WriteAllText($lock, '{"id":"u1"}')
        [IO.File]::SetLastWriteTimeUtc($lock, [DateTime]::UtcNow.AddHours(-2))
        $dir = [IO.Directory]::CreateDirectory((Join-Path $state 'u1'))
      `;
      const live = `${stale}
        $handle = [IO.File]::Open((Join-Path $dir.FullName 'watchdog.live'), 'CreateNew', 'Write', 'Read')
      `;
      expect(held([], stale)).toBe("True");
      expect(held([], live)).toBe("True");
      expect(held([], `${live} $handle.Dispose()`)).toBe("False");
    });

    it("never relaunches T3 after a failed rollback, however old the update lock is", () => {
      expect(held([])).toBe("False");
      expect(held(["rollback-failed.json"])).toBe("True");
    });
  },
);
