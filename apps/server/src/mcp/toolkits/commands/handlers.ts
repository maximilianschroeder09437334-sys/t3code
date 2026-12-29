import * as Effect from "effect/Effect";
import * as BatchCommandRunner from "../../../commandRunner/BatchCommandRunner.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { CommandsToolkit } from "./tools.ts";

const handlers = {
  t3_run_commands: McpToolAccess.actsAsFullAccessCaller(
    "Running shell commands through T3 needs a live full-access/default calling thread; use your own shell tool, which asks for approval.",
    ({ matchPatterns, ...input }) =>
      Effect.gen(function* () {
        const runner = yield* BatchCommandRunner.BatchCommandRunner;
        return yield* runner.run({ ...input, extraMatchPatterns: matchPatterns }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code:
                  error._tag === "BatchCommandInputError"
                    ? "invalid_request"
                    : "orchestration_error",
                message: error.message,
              }),
          ),
        );
      }),
  ),
} satisfies McpToolAccess.Handlers<typeof CommandsToolkit.tools>;

export const layer = McpToolAccess.toLayer(CommandsToolkit, handlers);
