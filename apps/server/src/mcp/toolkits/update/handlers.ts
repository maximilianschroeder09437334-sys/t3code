import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as SafeUpdateService from "../../../safeUpdate/SafeUpdateService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { UpdateToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(UpdateToolkit, {
  t3_safe_update: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* SafeUpdateService.SafeUpdateService;
      return yield* service
        .start({
          ...input,
          ...(scope.thread === undefined ? {} : { issuingThreadId: scope.thread.threadId }),
        })
        .pipe(
          Effect.mapError(
            (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.reason }),
          ),
        );
    }),
  ),
});
