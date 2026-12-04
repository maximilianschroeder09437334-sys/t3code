// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Schema from "effect/Schema";

import { WatchdogStatus } from "./SafeUpdateIntent.ts";
import { UPDATE_WATCHDOG_PS1 } from "./watchdogScript.ts";

/** Windows PowerShell and Task Scheduler exist only there. */
const WINDOWS = HostProcess.Platform.defaultValue() === "win32";

const decodeStatus = Schema.decodeUnknownSync(Schema.fromJsonString(WatchdogStatus), {
  onExcessProperty: "error",
});

/** Runs the launcher as the Scheduled Task does, against a plan in a temp dir. */
const launch = (watchdogScript: string | undefined, setup?: (dir: string) => void) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-watchdog-launcher-"));
  try {
    const statusFile = NodePath.join(dir, "status.json");
    const launcher = NodePath.join(dir, "watchdog.ps1");
    const plan = NodePath.join(dir, "plan.json");
    NodeFS.writeFileSync(launcher, UPDATE_WATCHDOG_PS1);
    NodeFS.writeFileSync(
      plan,
      JSON.stringify({ id: "launcher-test", targetVersion: "9.9.9", statusFile }),
    );
    setup?.(dir);
    const result = NodeChildProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        launcher,
        "-PlanFile",
        plan,
        ...(watchdogScript === undefined
          ? []
          : ["-WatchdogScript", NodePath.join(dir, watchdogScript)]),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const status = NodeFS.existsSync(statusFile) ? NodeFS.readFileSync(statusFile, "utf8") : null;
    const marker = NodePath.join(dir, "ran.txt");
    return {
      code: result.status,
      status,
      ran: NodeFS.existsSync(marker) ? NodeFS.readFileSync(marker, "utf8").trim() : null,
    };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

it.skipIf(!WINDOWS)(
  "refuses with a failed status the server can decode when no watchdog is configured or found",
  () => {
    for (const [script, reason] of [
      [undefined, "no watchdog script is configured"],
      ["missing.ps1", "missing.ps1 is missing"],
    ] as const) {
      const { code, status } = launch(script);
      expect(code).toBe(1);
      const decoded = decodeStatus(status);
      expect(decoded).toMatchObject({
        id: "launcher-test",
        phase: "done",
        outcome: "failed",
        targetVersion: "9.9.9",
      });
      expect(decoded.message).toContain(reason);
    }
  },
);

it.skipIf(!WINDOWS)("never overwrites existing status evidence", () => {
  const { code, status } = launch(undefined, (dir) =>
    NodeFS.writeFileSync(NodePath.join(dir, "status.json"), "evidence"),
  );
  expect(code).toBe(1);
  expect(status).toBe("evidence");
});

it.skipIf(!WINDOWS)(
  "runs the configured watchdog with the plan and passes its exit code through",
  () => {
    const { code, status, ran } = launch("watchdog-impl.ps1", (dir) =>
      NodeFS.writeFileSync(
        NodePath.join(dir, "watchdog-impl.ps1"),
        "param([string]$PlanFile)\nSet-Content -LiteralPath (Join-Path (Split-Path $PlanFile) 'ran.txt') -Value (Split-Path -Leaf $PlanFile)\nexit 7\n",
      ),
    );
    expect(code).toBe(7);
    expect(ran).toBe("plan.json");
    expect(status).toBeNull();
  },
);
