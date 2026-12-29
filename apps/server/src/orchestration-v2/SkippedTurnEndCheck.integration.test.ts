import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts";
import type {
  ProviderAdapter,
  ProviderAdapterEvent,
  ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as HookRegistry from "../hooks/HookRegistry.ts";
import * as HookScriptRunner from "../hooks/HookScriptRunner.ts";
import * as HookStagingManager from "../hooks/HookStagingManager.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };
const projectId = ProjectId.make("project:skipped-check");
const threadId = ThreadId.make("thread:skipped-check");

/** A provider that starts turns and leaves every later event to the test. */
const fakeProvider = Effect.gen(function* () {
  const cwd = yield* checkpointWorkspace("skipped-turn-end-check");
  const events = yield* Queue.unbounded<ProviderAdapterEvent>();
  const started: Array<{
    readonly input: ProviderAdapterTurnInput;
    readonly turn: OrchestrationV2ProviderTurn;
  }> = [];
  const adapter: ProviderAdapter["Service"] = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (open) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        return {
          instanceId,
          driver,
          providerSessionId: open.providerSessionId,
          providerSession: {
            id: open.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: modelSelection.model,
            capabilities: CodexProviderCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: (thread) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${thread.threadId}`),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: open.providerSessionId,
              appThreadId: thread.threadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: "native-thread", strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (input) =>
            Effect.gen(function* () {
              const turn: OrchestrationV2ProviderTurn = {
                id: ProviderTurnId.make(`provider-turn:${input.attemptId}`),
                providerThreadId: input.providerThread.id,
                nodeId: input.rootNodeId,
                runAttemptId: input.attemptId,
                nativeTurnRef: {
                  driver,
                  nativeId: `native:${input.attemptId}`,
                  strength: "strong",
                },
                ordinal: input.providerTurnOrdinal,
                status: "running",
                startedAt: now,
                completedAt: null,
              };
              started.push({ input, turn });
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: turn,
              });
            }),
          steerTurn: () => Effect.die("unused"),
          interruptTurn: () => Effect.die("unused"),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
  return { cwd, events, started, adapter };
});

type CheckOutcome =
  | HookScriptRunner.HookScriptRunnerError["reason"]
  | Readonly<Record<string, string | boolean>>;

/**
 * Ends one run whose turn-end check has the given outcome on every try, with the real hook
 * registry, ingestor, run execution and orchestrator, and returns what the thread shows then.
 */
const finishRun = Effect.fn("finishRun")(function* (input: {
  readonly outcome: CheckOutcome;
  readonly finalText: string;
  /** Prepares a staging folder for the run, with these new files in it. */
  readonly staged?: ReadonlyArray<string>;
}) {
  const fake = yield* fakeProvider;
  const layerRegistry = HookRegistry.layer.pipe(
    Layer.provide(
      Layer.succeed(HookScriptRunner.HookScriptRunner, {
        run: () =>
          typeof input.outcome === "string"
            ? Effect.fail(new HookScriptRunner.HookScriptRunnerError({ reason: input.outcome }))
            : Effect.succeed(input.outcome),
      }),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-skipped-check-" })),
    Layer.provide(NodeServices.layer),
  );
  const layerHooks = ProviderEventIngestor.layerProviderTurnEndHooks.pipe(
    Layer.provideMerge(layerRegistry),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:skipped-check")),
      }),
    ),
  );
  return yield* Effect.gen(function* () {
    const registry = yield* HookRegistry.HookRegistry;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const draft = yield* registry.createDraft({
      projectId,
      name: "Report format",
      event: "turn_end",
      script: 'return { decision: "allow" };',
    });
    yield* registry.approve({ projectId, hookId: draft.id, reviewedSha256: draft.scriptSha256 });

    const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
      orchestrator.streamDomainEvents.pipe(
        Stream.filter(predicate),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create"),
      threadId,
      projectId,
      title: "Skipped check",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "feature/x",
      worktreePath: fake.cwd,
      createdBy: "user",
      creationSource: "web",
    });
    const running = yield* watch(
      (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
    );
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send"),
      threadId,
      messageId: MessageId.make("message:send"),
      text: "Build the page.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* worker
      .drain()
      .pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.repeat({ until: () => running.pollUnsafe() !== undefined }),
      );
    yield* Fiber.join(running);

    const { input: startedInput, turn } = fake.started[0]!;
    if (input.staged !== undefined) {
      const { staged } = input;
      const session = HookStagingManager.makeHookStageSession({
        workspaceRoot: fake.cwd,
        threadId,
        runId: startedInput.runId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(session);
        for (const path of staged)
          await HookStagingManager.stageHookFile(session, { path, create: true });
      });
    }
    const now = yield* DateTime.now;
    const ended = yield* watch(
      (event) =>
        event.type === "run.updated" &&
        (event.payload.status === "completed" || event.payload.status === "failed"),
    );
    yield* Queue.offer(fake.events, {
      type: "turn_item.updated",
      driver,
      turnItem: {
        id: TurnItemId.make("item:final"),
        threadId,
        runId: startedInput.runId,
        nodeId: startedInput.rootNodeId,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 110,
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "assistant_message",
        messageId: MessageId.make("message:final"),
        text: input.finalText,
        streaming: false,
      },
    });
    yield* Queue.offer(fake.events, {
      type: "provider_turn.updated",
      driver,
      providerTurn: { ...turn, status: "completed", completedAt: now },
    });
    yield* Queue.offer(fake.events, {
      type: "turn.terminal",
      driver,
      providerThreadId: turn.providerThreadId,
      providerTurnId: turn.id,
      runOrdinal: startedInput.runOrdinal,
      status: "completed",
      failure: null,
      threadDisposition: "reusable",
    });
    yield* Fiber.join(ended);

    const projection = yield* orchestrator.getThreadProjection(threadId);
    return {
      run: projection.runs.find((run) => run.id === startedInput.runId)!,
      // The request is what the ended run decides; the orchestrator may still pause or refuse it.
      requestedAutomaticRun: Option.isSome(
        yield* outbox.get(`effect:hook.continue:${startedInput.runId}`),
      ),
      notices: projection.turnItems.flatMap((item) =>
        item.type === "system_notice"
          ? [{ runId: item.runId, level: item.level, title: item.title, message: item.message }]
          : [],
      ),
    };
  }).pipe(
    Effect.provide(
      ProviderReplayHarness.layerWithRegistry(
        { name: "skipped-turn-end-check" },
        ProviderAdapterRegistry.layerSingle(fake.adapter),
        { runEffectWorker: false },
      ).pipe(Layer.provideMerge(layerHooks)),
    ),
  );
});

// A step for Maxi without an open survey belongs to the agent, so T3 starts another run for it.
const LEFT_TO_MAXI = "**Next steps in order**\n1. Maxi: check the page.";
const NOTHING_NEEDED = "**Next steps in order**\n1. Maxi: nothing needed right now.";

describe("a turn-end check that never started", () => {
  it.effect("completes the run and shows in the thread that the check was skipped", () =>
    Effect.gen(function* () {
      const { run, notices } = yield* finishRun({
        outcome: "start-timed-out",
        finalText: NOTHING_NEEDED,
      });
      assert.equal(run.status, "completed");
      assert.deepEqual(notices, [
        {
          runId: run.id,
          level: "warning",
          title: "Check skipped",
          message:
            'The check "Report format" did not start in time and was skipped. It did not check this reply.',
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("adds no notice to a run whose check ran", () =>
    Effect.gen(function* () {
      const { run, notices } = yield* finishRun({
        outcome: { decision: "allow", message: "Looks good." },
        finalText: NOTHING_NEEDED,
      });
      assert.equal(run.status, "completed");
      assert.deepEqual(notices, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("asks for no automatic run after a skipped check", () =>
    Effect.gen(function* () {
      const { run, requestedAutomaticRun } = yield* finishRun({
        outcome: "start-timed-out",
        finalText: LEFT_TO_MAXI,
      });
      assert.equal(run.status, "completed");
      assert.isFalse(requestedAutomaticRun);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("still asks for the automatic run when the check ran and allowed the reply", () =>
    Effect.gen(function* () {
      const { run, requestedAutomaticRun } = yield* finishRun({
        outcome: { decision: "allow" },
        finalText: LEFT_TO_MAXI,
      });
      assert.equal(run.status, "completed");
      assert.isTrue(requestedAutomaticRun);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("says when the skip left staged files uninstalled", () =>
    Effect.gen(function* () {
      const { run, notices } = yield* finishRun({
        outcome: "start-timed-out",
        finalText: NOTHING_NEEDED,
        staged: ["src/new.ts"],
      });
      assert.equal(run.status, "completed");
      assert.deepEqual(
        notices.map((notice) => notice.message),
        [
          'The check "Report format" did not start in time and was skipped. It did not check this reply.\nThe files staged in this run were not installed.',
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not mention staged files when the staging folder is empty", () =>
    Effect.gen(function* () {
      const { notices } = yield* finishRun({
        outcome: "start-timed-out",
        finalText: NOTHING_NEEDED,
        staged: [],
      });
      assert.lengthOf(notices, 1);
      assert.notInclude(notices[0]!.message, "staged");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("blocks the run when the check started and then hung", () =>
    Effect.gen(function* () {
      const { run, notices } = yield* finishRun({
        outcome: "timed-out",
        finalText: NOTHING_NEEDED,
      });
      assert.equal(run.status, "failed");
      assert.deepEqual(notices, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
