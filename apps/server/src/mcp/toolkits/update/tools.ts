import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as SafeUpdateService from "../../../safeUpdate/SafeUpdateService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const SafeUpdateTool = Tool.make("t3_safe_update", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SafeUpdateService.SafeUpdateService,
  ],
  description:
    "The only sanctioned way to install a T3 Code desktop build and restart (Windows host). Checks SHA-256 and version, pauses other threads, then a watchdog installs, restarts and rolls back on failure; your thread is continued with the result. Needs the user's go-ahead; see the t3-safe-update skill.",
  parameters: Schema.Struct({
    installerPath: Schema.String.annotate({ description: "Absolute path to the installer .exe." }),
    sha256: Schema.String.annotate({ description: "Expected SHA-256 of the installer (hex)." }),
    targetVersion: Schema.String.annotate({
      description: "Exact version the installer contains.",
    }),
    installDir: Schema.optionalKey(
      Schema.String.annotate({ description: "Defaults to the running app's." }),
    ),
    quiesceTimeoutSeconds: Schema.optionalKey(
      Schema.Int.annotate({
        description: "Wait for other threads before pausing them. Default 60.",
      }),
    ),
  }),
  success: Schema.Struct({
    intentId: Schema.String,
    pausedThreads: Schema.Array(Schema.Struct({ threadId: Schema.String, title: Schema.String })),
    message: Schema.String,
  }),
}).annotate(Tool.Destructive, true);

export const UpdateToolkit = Toolkit.make(SafeUpdateTool);
