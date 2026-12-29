import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SafeUpdateService from "../../../safeUpdate/SafeUpdateService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";

const SafeUpdateTool = Tool.make("t3_safe_update", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SafeUpdateService.SafeUpdateService,
  ],
  description:
    "The only sanctioned way to install a T3 Code desktop build and restart (Windows host). Checks SHA-256 and version, then queues the update: running threads report an ETA, all reach one save point, nothing is interrupted, a watchdog installs and rolls back on failure, and every paused thread is continued with the result. One update at a time. Needs the user's go-ahead; see the t3-safe-update skill.",
  parameters: Schema.Struct({
    installerPath: Schema.String.annotate({ description: "Absolute path to the installer .exe." }),
    sha256: Schema.String.annotate({ description: "Expected SHA-256 of the installer (hex)." }),
    targetVersion: Schema.String.annotate({
      description: "Exact version the installer contains.",
    }),
    installDir: Schema.optionalKey(
      Schema.String.annotate({ description: "Defaults to the running app's." }),
    ),
  }),
  success: Schema.Struct({
    intentId: Schema.String,
    phase: Schema.String,
    message: Schema.String,
  }),
}).annotate(Tool.Destructive, true);

const UpdateEtaTool = Tool.make("t3_update_eta", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SafeUpdateService.SafeUpdateService,
  ],
  description:
    "Answer a queued T3 Code update: minutes until this thread reaches a safe save point with its own subagents and background jobs stopped. Set `ready` once you are there.",
  parameters: Schema.Struct({
    minutes: Schema.Int.annotate({ description: "Minutes until your save point; 0 if now." }),
    savePoint: Schema.String.annotate({ description: "What the save point is." }),
    ready: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "At the save point, nothing left running." }),
    ),
  }),
  success: Schema.Struct({
    intentId: Schema.String,
    phase: Schema.String,
    savePointAt: Schema.NullOr(Schema.String),
    message: Schema.String,
  }),
});

export const UpdateToolkit = Toolkit.make(SafeUpdateTool, UpdateEtaTool);
