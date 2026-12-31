// oxlint-disable effecttsgo/node-builtin-import -- Plain Node script, no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { describe, expect, it } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "keepalive.ps1");

/** Load the real functions without starting the task or a desktop. */
const probe = (markers: ReadonlyArray<string>, setup = "", inspect = "$result.Held") => {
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
         $result = . ${quote(script)} -Status -InstallDir ${quote(home)} -T3Home ${quote(home)}
         ${inspect}`,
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
      { status: finished, live: true, expected: "True" },
    ])("checks identity, result and recovery before releasing an old lock %j", (example) => {
      const setup = `
        $lock = Join-Path $state 'updating.lock'
        [IO.File]::WriteAllText($lock, '{"id":"u1"}')
        [IO.File]::SetLastWriteTimeUtc($lock, [DateTime]::UtcNow.AddHours(-2))
        $dir = [IO.Directory]::CreateDirectory((Join-Path $state 'u1'))
        [IO.File]::WriteAllText((Join-Path $dir.FullName 'status.json'), '${JSON.stringify(example.status)}')
        ${"live" in example ? "$handle = [IO.File]::Open((Join-Path $dir.FullName 'watchdog.live'), 'CreateNew', 'Write', 'Read')" : ""}
      `;
      expect(probe("recovery" in example ? ["rollback-failed.json"] : [], setup)).toBe(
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
      expect(probe([], stale)).toBe("True");
      expect(probe([], live)).toBe("True");
      expect(probe([], `${live} $handle.Dispose()`)).toBe("False");
    });

    it("restores only a lone save-point fence after the watchdog dies, never a rollback", () => {
      const results = probe(
        [],
        "",
        `
        $exePath = Join-Path $InstallDir 'T3 Code.exe'
        $fence = "$exePath.t3fence"
        $dir = Join-Path $state 'u1'
        [void][IO.Directory]::CreateDirectory($dir)
        [IO.File]::WriteAllText($fence, 'original')
        [IO.File]::WriteAllText((Join-Path $state 'updating.lock'), '{"id":"u1"}')
        $plan = @{ id = 'u1'; installDir = $InstallDir } | ConvertTo-Json
        [IO.File]::WriteAllText((Join-Path $dir 'plan.json'), $plan)
        $statusFile = Join-Path $dir 'status.json'
        $saving = '{"id":"u1","phase":"waiting_for_exit","outcome":"pending"}'
        [IO.File]::WriteAllText($statusFile, $saving)
        function Assert-Fenced {
          Restore-SavePointExe
          if (-not (Test-Path -LiteralPath $fence)) { throw 'Restored too early' }
        }
        Assert-Fenced
        $handle = [IO.File]::Open((Join-Path $dir 'watchdog.live'), 'CreateNew', 'Write', 'Read')
        Assert-Fenced
        $handle.Dispose()
        foreach ($marker in @('rollback-failed.json', 'keepalive.paused', 'u1/rollback.claim')) {
          $file = Join-Path $state $marker
          [IO.File]::WriteAllText($file, '')
          Assert-Fenced
          [IO.File]::Delete($file)
        }
        [IO.File]::WriteAllText($statusFile, $saving.Replace('waiting_for_exit', 'installing'))
        Assert-Fenced
        [IO.File]::WriteAllText($statusFile, 'broken')
        Assert-Fenced
        [IO.File]::WriteAllText($statusFile, $saving)
        $extra = Join-Path $InstallDir 'T3 Code 2.exe.t3fence'
        [IO.File]::WriteAllText($extra, '')
        Assert-Fenced
        [IO.File]::Delete($extra)
        Restore-SavePointExe
        [IO.File]::ReadAllText($exePath)
      `,
      );
      expect(results).toBe("original");
    });

    it("never relaunches T3 after a failed rollback, however old the update lock is", () => {
      expect(probe([])).toBe("False");
      expect(probe(["rollback-failed.json"])).toBe("True");
    });
  },
);
