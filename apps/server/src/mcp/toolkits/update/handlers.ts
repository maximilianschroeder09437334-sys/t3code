import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as SafeUpdateService from "../../../safeUpdate/SafeUpdateService.ts";
import type * as SafeUpdateIntent from "../../../safeUpdate/SafeUpdateIntent.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { UpdateToolkit } from "./tools.ts";

const invalid = (error: SafeUpdateIntent.SafeUpdateError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.reason });

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "An agent thread is required.",
    });
  return scope.thread.threadId;
});

export const layer = McpToolAccess.toLayer(UpdateToolkit, {
  t3_safe_update: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const issuingThreadId = yield* callerThread;
      const service = yield* SafeUpdateService.SafeUpdateService;
      return yield* service
        .enqueue({ ...input, issuingThreadId })
        .pipe(Effect.mapError(invalid));
    }),
  ),
  t3_update_eta: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const threadId = yield* callerThread;
      const service = yield* SafeUpdateService.SafeUpdateService;
      return yield* service.reportEta({ ...input, threadId }).pipe(Effect.mapError(invalid));
    }),
  ),
});
