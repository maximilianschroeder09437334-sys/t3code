import { assert, it } from "@effect/vitest";
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as TurnItemPositionStore from "../orchestration-v2/TurnItemPositionStore.ts";
import * as HookOverrideService from "./HookOverrideService.ts";
import * as HookOverridePrompt from "./HookOverridePrompt.ts";

it.effect("shows an action-bound human approval and waits for the chosen scope", () =>
  Effect.gen(function* () {
    const seen =
      yield* Deferred.make<Parameters<EventSink.EventSinkV2["Service"]["writeIfRunCurrent"]>[0]>();
    const sink = Layer.mock(EventSink.EventSinkV2)({
      writeIfRunCurrent: (input) =>
        Deferred.succeed(seen, input).pipe(Effect.as({ committed: true, storedEvents: [] })),
    });
    const deps = Layer.mergeAll(
      HookOverrideService.layer,
      IdAllocator.layer,
      sink,
      Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({
        allocate: () => Effect.succeed(5),
      }),
    );
    const run = Effect.gen(function* () {
      const broker = yield* HookOverrideService.HookOverrideService;
      const prompt = yield* HookOverridePrompt.HookOverridePrompt;
      const actor = {
        threadId: "thread",
        runId: "run",
        providerSessionId: "mcp-session",
        caller: "root" as const,
      };
      const denial = yield* broker.recordDenial({
        ...actor,
        actionId: "action",
        reason: "Protected file",
        actionDescription: "Write protected.txt",
        hook: {
          id: "guard",
          event: "before_file_write",
          scope: "project",
          projectId: "project",
          scriptSha256: "a".repeat(64),
        },
      });
      const fiber = yield* Effect.forkChild(
        prompt.request({
          denialId: denial.id,
          actor,
          threadId: ThreadId.make("thread"),
          runId: RunId.make("run"),
          attemptId: RunAttemptId.make("attempt"),
          rootNodeId: NodeId.make("root"),
          providerThreadId: ProviderThreadId.make("provider-thread"),
          providerTurnId: null,
          providerSessionId: ProviderSessionId.make("provider-session"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
          runOrdinal: 1,
        }),
      );
      const written = yield* Deferred.await(seen);
      const requestEvent = written.events.find((event) => event.type === "runtime-request.updated");
      const itemEvent = written.events.find((event) => event.type === "turn-item.updated");
      assert.isDefined(requestEvent);
      assert.isDefined(itemEvent);
      if (
        requestEvent?.type !== "runtime-request.updated" ||
        itemEvent?.type !== "turn-item.updated" ||
        itemEvent.payload.type !== "approval_request"
      )
        throw new Error("Expected approval events.");
      assert.isTrue(requestEvent.payload.hookOverride);
      assert.include(itemEvent.payload.prompt ?? "", "Protected file");
      assert.include(itemEvent.payload.prompt ?? "", "future actions blocked by this hook");
      assert.deepEqual(
        itemEvent.payload.options?.map((option) => option.label),
        ["Allow once", "Allow this chat", "Allow chat and subagents", "Decline"],
      );
      yield* broker.resolve(requestEvent.payload.id, "once");
      assert.equal(yield* Fiber.join(fiber), "once");
    });
    yield* run.pipe(Effect.provide(HookOverridePrompt.layer.pipe(Layer.provideMerge(deps))));
  }),
);

it.effect("does not show an approval in a different thread or run", () =>
  Effect.gen(function* () {
    let writes = 0;
    const sink = Layer.mock(EventSink.EventSinkV2)({
      writeIfRunCurrent: () =>
        Effect.sync(() => {
          writes++;
          return { committed: false, storedEvents: [] };
        }),
    });
    const deps = Layer.mergeAll(
      HookOverrideService.layer,
      IdAllocator.layer,
      sink,
      Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({
        allocate: () => Effect.succeed(5),
      }),
    );
    const run = Effect.gen(function* () {
      const broker = yield* HookOverrideService.HookOverrideService;
      const prompt = yield* HookOverridePrompt.HookOverridePrompt;
      const actor = {
        threadId: "thread",
        runId: "run",
        providerSessionId: "mcp-session",
        caller: "root" as const,
      };
      const denial = yield* broker.recordDenial({
        ...actor,
        actionId: "action",
        reason: "Protected",
        hook: {
          id: "guard",
          event: "before_file_write",
          scope: "project",
          projectId: "project",
          scriptSha256: "a".repeat(64),
        },
      });
      const result = yield* prompt
        .request({
          denialId: denial.id,
          actor,
          threadId: ThreadId.make("another-thread"),
          runId: RunId.make("run"),
          attemptId: RunAttemptId.make("attempt"),
          rootNodeId: NodeId.make("root"),
          providerThreadId: ProviderThreadId.make("provider-thread"),
          providerTurnId: null,
          providerSessionId: ProviderSessionId.make("provider-session"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
          runOrdinal: 1,
        })
        .pipe(Effect.exit);
      assert.equal(result._tag, "Failure");
      assert.equal(writes, 0);
    });
    yield* run.pipe(Effect.provide(HookOverridePrompt.layer.pipe(Layer.provideMerge(deps))));
  }),
);
