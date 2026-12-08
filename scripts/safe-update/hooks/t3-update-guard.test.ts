import { describe, expect, it } from "vite-plus/test";

import { t3HookDraft } from "./definitions.ts";

type Decision = { readonly decision: "allow" | "block"; readonly message?: string };
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
// Exactly what the T3 hook runner executes.
const hook = new AsyncFunction("input", t3HookDraft.script) as (
  input: unknown,
) => Promise<Decision>;

const codex = (command: string, toolName = "shell") =>
  hook({
    event: "before_tool",
    payload: {
      event: "before_tool",
      toolName,
      toolInput: JSON.stringify({ command: ["powershell", "-Command", command] }),
    },
  });
const claude = (command: string, tool_name = "Bash") =>
  hook({ event: "before_tool", payload: { tool_name, tool_input: { command } } });

const blocked = [
  'taskkill /F /IM "T3 Code (Nightly).exe"',
  'Stop-Process -Name "T3 Code (Nightly)" -Force',
  'Get-Process "T3 Code*" | Stop-Process -Force',
  '& "$env:TEMP\\T3-Code-0.1.9-nightly.20261117.1-x64.exe" /S',
  'Start-Process "C:\\dl\\T3-Code-0.1.9-x64.exe" -ArgumentList "/S"',
  '& "$env:LOCALAPPDATA\\Programs\\t3code\\Uninstall T3 Code (Nightly).exe" /S',
  "t3 service restart",
  "t3.exe service stop",
  "shutdown /r /t 0",
  "Restart-Computer -Force",
];
const allowed = [
  "git status",
  "cd C:\\Users\\me\\.t3\\worktrees\\t3-code-hooks && vp run check:changed",
  'Get-Process "T3 Code*"',
  "taskkill /PID 4242 /F",
  "Stop-Process -Id 4242",
  "rg t3code apps/server",
  "winget upgrade --id Git.Git",
  "t3 pair",
];

describe("t3 update guard", () => {
  it.each(blocked)("blocks %s for Codex and Claude", async (command) => {
    expect((await codex(command)).decision).toBe("block");
    expect((await claude(command, "PowerShell")).decision).toBe("block");
  });

  it.each(allowed)("allows %s", async (command) => {
    expect((await codex(command)).decision).toBe("allow");
    expect((await claude(command)).decision).toBe("allow");
  });

  it("always allows t3_safe_update and non-command tools", async () => {
    expect(
      (
        await hook({
          payload: {
            toolName: "mcp__t3-code__t3_safe_update",
            toolInput: { targetVersion: "T3 Code" },
          },
        })
      ).decision,
    ).toBe("allow");
    expect(
      (await hook({ payload: { tool_name: "Read", tool_input: { file_path: "a.ts" } } })).decision,
    ).toBe("allow");
  });

  it("tells the agent the sanctioned path", async () => {
    expect((await claude("t3 service restart")).message).toContain("t3_safe_update");
  });

  it("fits the hook script limit", () => {
    expect(new TextEncoder().encode(t3HookDraft.script).length).toBeLessThanOrEqual(16 * 1024);
  });
});
