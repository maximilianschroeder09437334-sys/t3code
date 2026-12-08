// Copies the live server settings into this worktree's isolated .t3, with everything that could
// spend model usage or write outside the dev state switched off. Run from the repository root.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const source = NodePath.join(NodeOS.homedir(), ".t3", "userdata", "settings.json");
const targetDir = NodePath.resolve(".t3", "userdata");
const settings = JSON.parse(NodeFS.readFileSync(source, "utf8"));

delete settings.usageResetPlans;
settings.idleCompaction = "off";
settings.autoResumeLimitedThreads = false;
for (const instance of Object.values(settings.providerInstances ?? {})) {
  if (instance?.config?.idleCompaction) instance.config.idleCompaction = "off";
}

NodeFS.mkdirSync(targetDir, { recursive: true });
NodeFS.writeFileSync(NodePath.join(targetDir, "settings.json"), JSON.stringify(settings, null, 2));
console.log(`settings written to ${targetDir}`);
