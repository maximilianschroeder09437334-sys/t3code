// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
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
const launch = (
  watchdogScript: string | undefined,
  setup?: (dir: string) => void,
  env: Record<string, string> = {},
) => {
  // Like the real layout: <root>/<id>/plan.json, with updating.lock written into <root>.
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-watchdog-launcher-"));
  const dir = NodePath.join(root, "launcher-test");
  NodeFS.mkdirSync(dir);
  try {
    const statusFile = NodePath.join(dir, "status.json");
    const launcher = NodePath.join(dir, "watchdog.ps1");
    const plan = NodePath.join(dir, "plan.json");
    NodeFS.writeFileSync(launcher, UPDATE_WATCHDOG_PS1);
    NodeFS.writeFileSync(
      plan,
      JSON.stringify({
        id: "launcher-test",
        targetVersion: "9.9.9",
        statusFile,
        goFile: NodePath.join(dir, "go.json"),
      }),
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
      {
        encoding: "utf8",
        windowsHide: true,
        // Never show a real toast from a test: the XML goes to a file instead.
        env: {
          ...process.env,
          T3_UPDATE_NO_TOAST: "1",
          T3_UPDATE_TOAST_XML_FILE: NodePath.join(root, "toast.xml"),
          ...env,
        },
      },
    );
    const status = NodeFS.existsSync(statusFile) ? NodeFS.readFileSync(statusFile, "utf8") : null;
    const marker = NodePath.join(dir, "ran.txt");
    const toast = NodePath.join(root, "toast.xml");
    return {
      code: result.status,
      status,
      ran: NodeFS.existsSync(marker) ? NodeFS.readFileSync(marker, "utf8").trim() : null,
      toastXml: NodeFS.existsSync(toast) ? NodeFS.readFileSync(toast, "utf8") : null,
      toastPath: toast,
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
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

it.skipIf(!WINDOWS)(
  "marks the watchdog's own relaunch so T3 knows it is not a person double-clicking",
  () => {
    const { ran } = launch("watchdog-impl.ps1", (dir) =>
      NodeFS.writeFileSync(
        NodePath.join(dir, "watchdog-impl.ps1"),
        "param([string]$PlanFile)\nSet-Content -LiteralPath (Join-Path (Split-Path $PlanFile) 'ran.txt') -Value $env:T3_UPDATE_WATCHDOG_RELAUNCH\n",
      ),
    );
    expect(ran).toBe("1");
  },
);

it.skipIf(!WINDOWS)(
  "sends one silent toast with the back time once the watchdog writes updating.lock",
  () => {
    const backAt = "2026-12-06T17:42:00.000Z";
    const { toastXml } = launch(
      "watchdog-impl.ps1",
      (dir) => {
        NodeFS.writeFileSync(
          NodePath.join(dir, "go.json"),
          JSON.stringify({ id: "launcher-test", at: "2026-12-06T17:30:00.000Z", backAt }),
        );
        // The real watchdog writes the lock right before it closes T3, then works for minutes.
        NodeFS.writeFileSync(
          NodePath.join(dir, "watchdog-impl.ps1"),
          'param([string]$PlanFile)\n$root = Split-Path (Split-Path $PlanFile)\nSet-Content -LiteralPath (Join-Path $root \'updating.lock\') -Value \'{"id":"launcher-test","at":"2026-12-06T17:30:00.000Z"}\'\nStart-Sleep -Seconds 4\n',
        );
      },
      { T3_UPDATE_NO_TOAST: "0" },
    );
    const pad = (value: number) => String(value).padStart(2, "0");
    // oxlint-disable-next-line effecttsgo/global-date -- the expected local clock time of a fixed instant
    const local = new Date(backAt);
    expect(toastXml).toContain(
      `T3 is updating, back ~${pad(local.getHours())}:${pad(local.getMinutes())}`,
    );
    expect(toastXml).toContain("Don't reopen it. It reopens by itself.");
    expect(toastXml).toContain('<audio silent="true"/>');
  },
);

it.skipIf(!WINDOWS)("sends no toast for another update's lock", () => {
  const { toastXml } = launch(
    "watchdog-impl.ps1",
    (dir) =>
      NodeFS.writeFileSync(
        NodePath.join(dir, "watchdog-impl.ps1"),
        'param([string]$PlanFile)\n$root = Split-Path (Split-Path $PlanFile)\nSet-Content -LiteralPath (Join-Path $root \'updating.lock\') -Value \'{"id":"older","at":"2026-12-06T17:30:00.000Z"}\'\nStart-Sleep -Seconds 2\n',
      ),
    { T3_UPDATE_NO_TOAST: "0" },
  );
  expect(toastXml).toBeNull();
});
