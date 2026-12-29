import type { OrchestrationV2ConversationMessage, ThreadId } from "@t3tools/contracts";
import type { AgentLaunch, AgentRules } from "@t3tools/provider-core/server/AgentRules";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/**
 * An agent wrote this text: not a person, and not T3's own notice, result or continuation. A
 * schedule keeps its creator when a person rewrites its prompt, so its runs say nothing about
 * the author; the agent that writes a prompt is asked when it saves the schedule.
 */
export const isAgentWritten = (
  message: Pick<
    OrchestrationV2ConversationMessage,
    "createdBy" | "creationSource" | "scheduledTaskId" | "textBy"
  >,
) =>
  message.textBy === undefined
    ? message.createdBy === "agent" &&
      message.creationSource === "mcp" &&
      message.scheduledTaskId === undefined
    : message.textBy === "agent";

const THREAD_READ_DEADLINE = Duration.seconds(2);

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
    // Detached: a stuck read may not be interruptible, so the deadline waits on the join alone.
    Effect.forkDetach,
    Effect.flatMap((read) =>
      Fiber.join(read).pipe(
        Effect.timeout(THREAD_READ_DEADLINE),
        Effect.onError(() => Effect.forkDetach(Fiber.interrupt(read))),
      ),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("Agent rule check could not read the thread; the message is sent.", {
        threadId,
        cause,
      }).pipe(Effect.as(null)),
    ),
  );
});
