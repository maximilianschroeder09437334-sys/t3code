// oxlint-disable effecttsgo/node-builtin-import -- Plain Node script, no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { describe, expect, it } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "keepalive.ps1");

/** keepalive.ps1 -Status against a throwaway T3 home and an empty install dir. */
const held = (markers: ReadonlyArray<string>) => {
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
        `(& ${quote(script)} -Status -InstallDir ${quote(home)} -T3Home ${quote(home)}).Held`,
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
    it("requests a hidden process when relaunching after a crash", () => {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-relaunch-"));
      try {
        NodeFS.writeFileSync(NodePath.join(home, "T3 Code Fixture.exe"), "");
        const done = NodeChildProcess.spawnSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `$source = Get-Content -Raw -LiteralPath $env:FIXTURE_SCRIPT
             $run = [scriptblock]::Create($source.Replace('Local\\T3CodeKeepalive', [guid]::NewGuid().ToString()))
             function Start-Process($FilePath, $WorkingDirectory, $WindowStyle) {
               Write-Output "launch=$WindowStyle"
             }
             function Start-Sleep { throw 'end of first pass' }
             try { & $run -Run -InstallDir $env:FIXTURE_HOME -T3Home $env:FIXTURE_HOME }
             catch { if ($_.Exception.Message -ne 'end of first pass') { throw } }
             exit 0`,
          ],
          {
            encoding: "utf8",
            windowsHide: true,
            env: {
              ...HostProcess.Environment.defaultValue(),
              FIXTURE_SCRIPT: script,
              FIXTURE_HOME: home,
            },
          },
        );
        expect(done.status, done.stderr).toBe(0);
        expect(done.stdout.trim()).toBe("launch=Hidden");
      } finally {
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
    });

    it("never relaunches T3 after a failed rollback, however old the update lock is", () => {
      expect(held([])).toBe("False");
      expect(held(["rollback-failed.json"])).toBe("True");
    });
  },
);
