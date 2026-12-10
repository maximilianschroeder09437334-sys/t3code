import {
  type NodeId,
  type OrchestrationV2DomainEvent,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderSessionId,
  type ProviderThreadId,
  type ProviderTurnId,
  type RunAttemptId,
  type RunId,
  RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as TurnItemPositionStore from "../orchestration-v2/TurnItemPositionStore.ts";
import * as HookOverrides from "./HookOverrideService.ts";

type Actor = Parameters<HookOverrides.HookOverrideService["Service"]["prepare"]>[1];
type Input = {
  readonly denialId: string;
  readonly actor: Actor;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly attemptId: RunAttemptId;
  readonly rootNodeId: NodeId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId | null;
  readonly providerSessionId: ProviderSessionId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly runOrdinal: number;
};
type Choice = "once" | "chat" | "chat_and_subagents" | "decline";

export class HookOverridePrompt extends Context.Reference<{
  readonly request: (input: Input) => Effect.Effect<Choice, HookOverrides.HookOverrideError>;
}>("t3/hooks/HookOverridePrompt", {
  defaultValue: () => ({ request: () => Effect.fail(new HookOverrides.HookOverrideError({})) }),
}) {}

const make = Effect.gen(function* () {
  const overrides = yield* HookOverrides.HookOverrideService;
  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const positions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;
  const isOverrideError = Schema.is(HookOverrides.HookOverrideError);
  return HookOverridePrompt.of({
    request: Effect.fn("HookOverridePrompt.request")(function* (input) {
      if (input.actor.threadId !== input.threadId || input.actor.runId !== input.runId)
        return yield* new HookOverrides.HookOverrideError({});
      const pending = yield* overrides.prepare(input.denialId, input.actor);
      const requestId = RuntimeRequestId.make(pending.id);
      const nodeId = ids.derive.approvalNode({ requestId });
      const turnItemId = ids.derive.approvalTurnItem({ requestId });
      return yield* Effect.gen(function* () {
        const now = yield* DateTime.now;
        const ordinal = yield* positions.allocate({
          threadId: input.threadId,
          runId: input.runId,
          turnItemId,
          runOrdinal: input.runOrdinal,
        });
        const eventIds = yield* Effect.all([
          ids.allocate.event({ threadId: input.threadId }),
          ids.allocate.event({ threadId: input.threadId }),
          ids.allocate.event({ threadId: input.threadId }),
        ]);
        const options = pending.options.map((choice) => {
          switch (choice) {
            case "once":
              return { decision: "accept" as const, label: "Allow once" };
            case "chat":
              return { decision: "acceptForSession" as const, label: "Allow this chat" };
            case "chat_and_subagents":
              return { decision: "acceptAlways" as const, label: "Allow chat and subagents" };
            case "decline":
              return { decision: "decline" as const, label: "Decline" };
          }
        });
        const description = pending.denial.actionDescription ?? "The blocked action";
        const prompt = `${pending.denial.hookName ?? "Hook"}: ${pending.denial.reason}\nAction: ${description}\nChat-level approval also permits future actions blocked by this hook in the selected scope.`;
        const node = {
          id: nodeId,
          threadId: input.threadId,
          runId: input.runId,
          parentNodeId: input.rootNodeId,
          rootNodeId: input.rootNodeId,
          kind: "approval_request" as const,
          status: "waiting" as const,
          countsForRun: false,
          providerThreadId: input.providerThreadId,
          providerTurnId: input.providerTurnId,
          nativeItemRef: null,
          runtimeRequestId: requestId,
          checkpointScopeId: null,
          startedAt: now,
          completedAt: null,
        };
        const item = {
          id: turnItemId,
          threadId: input.threadId,
          runId: input.runId,
          nodeId,
          providerThreadId: input.providerThreadId,
          providerTurnId: input.providerTurnId,
          nativeItemRef: null,
          parentItemId: null,
          ordinal,
          status: "waiting" as const,
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "approval_request" as const,
          requestId,
          requestKind: "permission" as const,
          appName: "Hook exception",
          prompt,
          options,
        };
        const request = {
          id: requestId,
          nodeId,
          providerTurnId: input.providerTurnId,
          nativeRequestRef: null,
          hookOverride: true as const,
          hookOverrideAttemptId: input.attemptId,
          kind: "permission" as const,
          status: "pending" as const,
          responseCapability: { type: "live" as const, providerSessionId: input.providerSessionId },
          createdAt: now,
          resolvedAt: null,
        };
        const shared = {
          threadId: input.threadId,
          runId: input.runId,
          nodeId,
          providerInstanceId: input.providerInstanceId,
          driver: input.driver,
          occurredAt: now,
        };
        const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
          { id: eventIds[0]!, type: "node.updated", ...shared, payload: node },
          { id: eventIds[1]!, type: "turn-item.updated", ...shared, payload: item },
          { id: eventIds[2]!, type: "runtime-request.updated", ...shared, payload: request },
        ];
        const written = yield* sink.writeIfRunCurrent({
          threadId: input.threadId,
          runId: input.runId,
          activeAttemptId: input.attemptId,
          expectedStatus: "running",
          events,
        });
        if (!written.committed) return yield* new HookOverrides.HookOverrideError({});
        return yield* overrides.wait(pending.id);
      }).pipe(
        Effect.mapError((cause) =>
          isOverrideError(cause) ? cause : new HookOverrides.HookOverrideError({ cause }),
        ),
        Effect.ensuring(overrides.cancel(pending.id)),
      );
    }),
  });
});
export const layer = Layer.effect(HookOverridePrompt, make);
