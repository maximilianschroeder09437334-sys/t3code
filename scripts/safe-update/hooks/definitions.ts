// oxlint-disable effecttsgo/global-console, effecttsgo/node-builtin-import -- Plain Node script, no Effect runtime.
// Rollout definitions for the T3 update guard. Print them with:
//   node scripts/safe-update/hooks/definitions.ts
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { t3UpdateGuard } from "./t3-update-guard.mjs";

/** Input for `t3_hook_draft`. Codex reaches it through the PreToolUse bridge (`t3_hook_event`). */
export const t3HookDraft = {
  name: "Block T3 install, kill and restart outside t3_safe_update",
  event: "before_tool",
  scope: "all-projects",
  script: `${t3UpdateGuard.toString()}\nreturn t3UpdateGuard(input);`,
} as const;

/** Entry for Claude Code `settings.json` -> hooks.PreToolUse. */
export function claudeSettingsHook(repoRoot: string) {
  return {
    matcher: "Bash|PowerShell",
    hooks: [
      {
        type: "command",
        command: `node "${NodePath.join(repoRoot, "scripts", "safe-update", "hooks", "claude-pre-tool-use.mjs")}"`,
        timeout: 10,
      },
    ],
  };
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const repoRoot = NodePath.resolve(
    NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
    "../../..",
  );
  console.log(
    JSON.stringify({ t3HookDraft, claudePreToolUse: claudeSettingsHook(repoRoot) }, null, 2),
  );
}
