import type { OrchestrationV2ConversationMessage, ThreadId } from "@t3tools/contracts";
import type { AgentLaunch, AgentRules } from "@t3tools/provider-core/server/AgentRules";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** An agent wrote this message: not a person, and not T3's own notice, result or continuation. */
export const isAgentWritten = (
  message: Pick<OrchestrationV2ConversationMessage, "createdBy" | "creationSource">,
) => message.createdBy === "agent" && message.creationSource === "mcp";

/**
 * Why the agent rules keep this text from a thread's model, or null. The thread's first message
 * may have set the rule for all of it, so a refusal reads that one too. Failing to read it lets
 * the message through, as every problem with these rules does.
 */
export const refuseAgentMessage = Effect.fn("refuseAgentMessage")(function* <E>(input: {
  readonly rules: typeof AgentRules.Service;
  readonly target: Omit<AgentLaunch, "texts">;
  readonly text: string;
  /** The thread the text goes to, or none when it starts one. */
  readonly threadId: ThreadId | undefined;
  readonly getThreadRecords: (
    ...args: Parameters<ProjectionStoreV2Shape["getThreadRecords"]>
  ) => Effect.Effect<Effect.Success<ReturnType<ProjectionStoreV2Shape["getThreadRecords"]>>, E>;
}) {
  const refuse = (texts: ReadonlyArray<string>) =>
    input.rules.refuseLaunch({ ...input.target, texts });
  const refusal = yield* refuse([input.text]);
  const { threadId } = input;
  if (refusal === null || threadId === undefined) return refusal;
  return yield* Effect.gen(function* () {
    // All runs: the ones a turn start loads leave out older ones, the first included.
    const { runs } = yield* input.getThreadRecords(threadId, ["runs"]);
    const briefId = runs.find((run) => run.ordinal === 1)?.userMessageId;
    if (briefId === undefined) return refusal;
    const { messages } = yield* input.getThreadRecords(threadId, ["messages"], {
      messageIds: [briefId],
    });
    return yield* refuse([input.text, ...messages.map((message) => message.text)]);
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Agent rule check could not read the thread; the message is sent.", {
        threadId,
        cause,
      }).pipe(Effect.as(null)),
    ),
  );
});
