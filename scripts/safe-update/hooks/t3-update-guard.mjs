// Blocks installing, killing or restarting T3 Code outside t3_safe_update.
// Codex sends { toolName, toolInput } through t3_hook_event; the Claude Code
// PreToolUse bridge sends { tool_name, tool_input }. Both shapes are read here.
// Self-contained: its source becomes the T3 hook script (see definitions.ts).
export function t3UpdateGuard(input) {
  const payload = (input && input.payload) || {};
  const toolName = String(payload.toolName ?? payload.tool_name ?? "");
  let toolInput = payload.toolInput ?? payload.tool_input;
  if (typeof toolInput === "string") {
    try {
      toolInput = JSON.parse(toolInput);
    } catch {
      // A raw command string.
    }
  }
  const pick = (value) =>
    typeof value === "string" ? value : Array.isArray(value) ? value.join(" ") : "";
  const command =
    typeof toolInput === "string"
      ? toolInput
      : toolInput && typeof toolInput === "object"
        ? [toolInput.command, toolInput.cmd, toolInput.script, toolInput.code, toolInput.args]
            .map(pick)
            .join(" ")
        : "";
  if (/(^|[._])t3_safe_update$/.test(toolName) || command.trim() === "") {
    return { decision: "allow" };
  }

  const text = command.replace(/\s+/g, " ");
  // The T3 desktop app, its CLI and boot service, not paths that merely contain "t3code".
  const t3Target =
    /T3[ -]?Code[^\\/"']*\.exe|["']T3 Code[^"']*["']|\bT3[ -]Code\b|\bt3code\.exe\b|\bt3(\.exe)?\s+service\b|-Name\s+["']?T3/i;
  const rules = [
    {
      test: /\b(taskkill|Stop-Process|kill|pkill|killall|spps)\b/i,
      needsTarget: true,
      why: "stops T3 Code",
    },
    {
      test: /\bGet-Process\b[^|]*\|\s*(Stop-Process|kill)\b/i,
      needsTarget: true,
      why: "stops T3 Code",
    },
    {
      test: /T3[-_ ]Code[^\s"']*\.(exe|msi)\b|Uninstall T3 Code|\bmsiexec\b|\bwinget\s+(install|upgrade|uninstall)\b/i,
      needsTarget: true,
      why: "runs a T3 Code installer",
    },
    {
      test: /\bt3(\.exe)?\s+service\s+(install|uninstall|restart|stop|update)\b|\bt3(\.exe)?\s+update\b/i,
      needsTarget: false,
      why: "restarts the T3 server",
    },
    {
      test: /\b(Restart-Computer|Stop-Computer)\b|\bshutdown(\.exe)?\s+\/[rsg]\b/i,
      needsTarget: false,
      why: "restarts this machine and every T3 thread on it",
    },
    {
      test: /\b(Restart-Service|Stop-Service|schtasks(\.exe)?\s+\/(End|Delete|Run))\b/i,
      needsTarget: true,
      why: "restarts T3 Code",
    },
  ];
  for (const rule of rules) {
    if (rule.test.test(text) && (!rule.needsTarget || t3Target.test(text))) {
      return {
        decision: "block",
        message: `Blocked: this command ${rule.why}. Install or restart T3 Code only with the t3_safe_update tool (see the t3-safe-update skill), so threads are paused, resumed and continued.`,
      };
    }
  }
  return { decision: "allow" };
}
