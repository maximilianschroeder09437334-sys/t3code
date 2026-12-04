// Claude Code PreToolUse command hook: reads the hook JSON on stdin, exits 2 to block.
import { t3UpdateGuard } from "./t3-update-guard.mjs";

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}
const result = t3UpdateGuard({ event: "before_tool", payload });
if (result.decision === "block") {
  process.stderr.write(result.message);
  process.exit(2);
}
