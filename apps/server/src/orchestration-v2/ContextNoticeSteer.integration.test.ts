import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as SteerEnvelopes from "./SteerEnvelopes.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  type RunId,
  ThreadId,
  type TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderTurn,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import {
  CONTEXT_HANDOFF_NUDGE,
  CONTEXT_ROLLOVER_LIMIT,
  contextHandoffNudgeMessage,
  contextNoticeSteerCommandId,
  contextNoticeSteerMessageId,
  contextRolloverLimitMessage,
  contextRolloverLimitText,
  contextNoticeThreshold,
  contextRolloverNoticeId,
  contextReopenedNudgeText,
} from "./ContextRollover.ts";
import { usageBudgetNoticeId, usageBudgetNoticeMessage } from "../usage/UsageBudgetNoticeText.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import {
  ProviderAdapterSteerDeclinedError,
  ProviderAdapterSteerRunError,
  type ProviderAdapterEvent,
  type ProviderAdapterSteerInput,
  type ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";

// ok: taken in (Claude: pending, then read). unsupported: no steer or restart. restart: ACP-style
// interrupt and restart (restartFails: the restarted turn fails to start). declined/failed: the steer call fails. cancelled: Claude drops it unread.
// unacked: Claude's read is lost. stale: it arrives after the next run started. stop: Stop won.
type SteerMode =
  | "ok"
  | "restart"
  | "restartFails"
  | "unacked"
  | "unsupported"
  | "declined"
  | "failed"
  | "cancelled"
  | "stale"
  | "stop";

type ScenarioInput = {
  readonly driverName: "codex" | "claudeAgent";
  readonly steer: SteerMode;
  readonly cap?: boolean;
  /** The model's window and where the provider compacts on its own, as usage reports them. */
  readonly window?: { readonly maxTokens: number; readonly autoCompactThreshold: number };
  /** The first run's message; a goal command run is never steered into. */
  readonly firstMessage?: string;
};

/** A fake provider whose state outlives one server process, like the real native session. */
const fakeProvider = (input: ScenarioInput) =>
  Effect.gen(function* () {
    const driver = ProviderDriverKind.make(input.driverName);
    const instanceId = ProviderInstanceId.make(input.driverName);
    const modelSelection = { instanceId, model: "test-model" };
    const base =
      input.driverName === "codex" ? CodexProviderCapabilities : ClaudeProviderCapabilities;
    const capabilities =
      input.steer === "unsupported" || input.steer === "stale"
        ? {
            ...base,
            turns: {
              ...base.turns,
              supportsActiveSteering: false,
              supportsSteeringByInterruptRestart: false,
            },
          }
        : input.steer === "restart" || input.steer === "restartFails"
          ? { ...base, turns: { ...base.turns, supportsActiveSteering: false } }
          : base;
    const cwd = yield* checkpointWorkspace(`context-notice-steer-${input.driverName}`);
    const events = yield* Queue.unbounded<ProviderAdapterEvent>();
    const started: ProviderAdapterTurnInput[] = [];
    const turns: OrchestrationV2ProviderTurn[] = [];
    const steers: ProviderAdapterSteerInput[] = [];
    const steerStatus = (
      steer: ProviderAdapterSteerInput,
      status: "pending" | "completed" | "cancelled",
    ): ProviderAdapterEvent => ({
      type: "steer.updated",
      driver,
      threadId: steer.threadId,
      runId: steer.runId,
      messageId: steer.message.messageId,
      status,
    });
    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(capabilities),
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
              capabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            ...(input.driverName === "claudeAgent"
              ? { steerAcknowledgedByEvent: true as const }
              : {}),
            ensureThread: ({ threadId, forceNewNativeThread }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${input.driverName}:${threadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: open.providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: forceNewNativeThread === true ? "native-thread-fresh" : "native-thread",
                  strength: "strong",
                },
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
            startTurn: (turn) =>
              Effect.gen(function* () {
                started.push(turn);
                if (
                  input.steer === "restartFails" &&
                  started.filter((previous) => previous.runId === turn.runId).length > 1
                )
                  return yield* new ProviderAdapterSteerRunError({
                    driver,
                    providerThreadId: turn.providerThread.id,
                    providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  });
                const providerTurn: OrchestrationV2ProviderTurn = {
                  id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: {
                    driver,
                    nativeId: `native:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt: now,
                  completedAt: null,
                };
                turns.push(providerTurn);
                yield* Queue.offer(events, { type: "provider_turn.updated", driver, providerTurn });
              }),
            steerTurn: (steer) =>
              input.steer === "declined"
                ? Effect.fail(
                    new ProviderAdapterSteerDeclinedError({
                      driver,
                      providerThreadId: steer.providerThread.id,
                      providerTurnId: steer.providerTurnId,
                    }),
                  )
                : input.steer === "failed"
                  ? Effect.fail(
                      new ProviderAdapterSteerRunError({
                        driver,
                        providerThreadId: steer.providerThread.id,
                        providerTurnId: steer.providerTurnId,
                      }),
                    )
                  : Effect.gen(function* () {
                      steers.push(steer);
                      if (input.driverName !== "claudeAgent" || input.steer === "unacked") return;
                      yield* Queue.offer(events, steerStatus(steer, "pending"));
                      if (input.steer === "ok")
                        yield* Queue.offer(events, steerStatus(steer, "completed"));
                    }),
            // Only the restart mode ends its turn on interrupt; Stop's interrupt is left queued.
            interruptTurn: ({ providerTurnId }) =>
              Effect.gen(function* () {
                const index = turns.findIndex((turn) => turn.id === providerTurnId);
                if (!input.steer.startsWith("restart") || index === -1) return;
                const turn = turns[index]!;
                const now = yield* DateTime.now;
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: { ...turn, status: "interrupted", completedAt: now },
                });
                yield* Queue.offer(events, {
                  type: "turn.terminal",
                  driver,
                  providerThreadId: turn.providerThreadId,
                  providerTurnId,
                  runOrdinal: started[index]!.runOrdinal,
                  status: "interrupted",
                  failure: null,
                  threadDisposition: "reusable",
                });
              }),
            respondToRuntimeRequest: () => Effect.die("unused"),
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    };
    return { driver, modelSelection, cwd, events, started, turns, steers, steerStatus, adapter };
  });

type FakeProvider = Effect.Success<ReturnType<typeof fakeProvider>>;

/** Drives the thread through one server process's services. */
const threadDriver = (fake: FakeProvider, input: ScenarioInput) =>
  Effect.gen(function* () {
    const { driver, modelSelection, cwd, events, started, turns, steers, steerStatus } = fake;
    {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadId = ThreadId.make(`thread:context-notice-steer-${input.driverName}`);
      const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
        orchestrator.streamDomainEvents.pipe(
          Stream.filter(predicate),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      // Stop's interrupt waits for a provider stop this fake never sends, so it is left queued.
      const drain = input.steer === "stop" ? Effect.void : worker.drain();
      const send = (id: string, text = id) =>
        Effect.gen(function* () {
          const known = new Set(turns.map((turn) => turn.id));
          const running = yield* watch(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.payload.status === "running" &&
              !known.has(event.payload.id),
          );
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(id),
            threadId,
            messageId: MessageId.make(`message:${id}`),
            text,
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          // The queue may start the run just after the previous one completes, so keep draining.
          yield* worker
            .drain()
            .pipe(
              Effect.andThen(Effect.yieldNow),
              Effect.repeat({ until: () => running.pollUnsafe() !== undefined }),
            );
          yield* Fiber.join(running);
        });
      // A new notice that can steer is awaited through its steer message.
      const usage = (usedTokens: number, notice?: TurnItemId) =>
        Effect.gen(function* () {
          // RunExecutionService holds counter-only updates for 10 s; this one must not wait.
          yield* TestClock.adjust(Duration.seconds(11));
          const turn = turns.at(-1)!;
          const now = yield* DateTime.now;
          const seen = yield* watch(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.payload.id === turn.id &&
              event.payload.tokenUsage?.usedTokens === usedTokens,
          );
          const steerId =
            notice === undefined ||
            input.steer === "unsupported" ||
            input.steer === "stale" ||
            input.steer === "stop" ||
            input.firstMessage !== undefined
              ? undefined
              : contextNoticeSteerMessageId(notice);
          const steered =
            steerId === undefined
              ? undefined
              : yield* watch(
                  (event) => event.type === "message.updated" && event.payload.id === steerId,
                );
          yield* Queue.offer(events, {
            type: "provider_turn.updated",
            driver,
            providerTurn: {
              ...turn,
              tokenUsage: { usedTokens, ...input.window, updatedAt: DateTime.formatIso(now) },
            },
          });
          yield* Fiber.join(seen);
          if (steered !== undefined) yield* Fiber.join(steered);
          yield* drain;
        });
      // ACP agents such as Antigravity report context size on the provider thread only. A new
      // notice is awaited through the turn it restarts.
      const threadUsage = (usedTokens: number, restarts: boolean) =>
        Effect.gen(function* () {
          const providerThread = (yield* orchestrator.getThreadProjection(threadId))
            .providerThreads[0]!;
          const known = new Set(turns.map((turn) => turn.id));
          const seen = yield* watch(
            (event) =>
              event.type === "provider-thread.updated" &&
              event.payload.contextUsage?.usedTokens === usedTokens,
          );
          const restarted = yield* watch(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.payload.status === "running" &&
              !known.has(event.payload.id),
          );
          yield* Queue.offer(events, {
            type: "provider_thread.updated",
            driver,
            providerThread: { ...providerThread, contextUsage: { usedTokens } },
          });
          yield* Fiber.join(seen);
          if (!restarts) return yield* drain;
          yield* worker
            .drain()
            .pipe(
              Effect.andThen(Effect.yieldNow),
              Effect.repeat({ until: () => restarted.pollUnsafe() !== undefined }),
            );
          yield* Fiber.join(restarted);
        });
      // On a provider that cannot steer, a user steer restarts the running turn too.
      const userSteer = (targetRunId: RunId, id: string) =>
        Effect.gen(function* () {
          const known = new Set(turns.map((turn) => turn.id));
          const restarted = yield* watch(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.payload.status === "running" &&
              !known.has(event.payload.id),
          );
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(id),
            threadId,
            messageId: MessageId.make(`message:${id}`),
            text: id,
            attachments: [],
            dispatchMode: { type: "steer_active", targetRunId },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker
            .drain()
            .pipe(
              Effect.andThen(Effect.yieldNow),
              Effect.repeat({ until: () => restarted.pollUnsafe() !== undefined }),
            );
          yield* Fiber.join(restarted);
        });
      const complete = Effect.gen(function* () {
        const turn = turns.at(-1)!;
        const now = yield* DateTime.now;
        const done = yield* watch(
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        // Claude drops a steer it never read when the turn ends.
        if (input.steer === "cancelled")
          for (const steer of steers) yield* Queue.offer(events, steerStatus(steer, "cancelled"));
        yield* Queue.offer(events, {
          type: "provider_turn.updated",
          driver,
          providerTurn: { ...turn, status: "completed", completedAt: now },
        });
        yield* Queue.offer(events, {
          type: "turn.terminal",
          driver,
          providerThreadId: turn.providerThreadId,
          providerTurnId: turn.id,
          runOrdinal: started.at(-1)!.runOrdinal,
          status: "completed",
          failure: null,
          threadDisposition: "reusable",
        });
        yield* Fiber.join(done);
      });
      const create = orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
        threadId,
        projectId: ProjectId.make("project:context-notice-steer"),
        title: "Context notice steer",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "feature/x",
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      // The steer a reaction would send for a notice, here sent late or to another run.
      const lateSteer = (notice: TurnItemId, targetRunId: RunId, attempt: string) =>
        Effect.gen(function* () {
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`${contextNoticeSteerCommandId(notice)}:${attempt}`),
            threadId,
            messageId: contextNoticeSteerMessageId(notice),
            createdBy: "agent",
            creationSource: "server",
            text: contextHandoffNudgeMessage,
            attachments: [],
            dispatchMode: { type: "steer_active", targetRunId },
          });
          yield* drain;
        });
      // Every status the notice's steer item is persisted with, in order.
      const steerStatuses = (messageId: MessageId) =>
        Effect.gen(function* () {
          const statuses: string[] = [];
          yield* orchestrator.streamDomainEvents.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                if (
                  event.type === "turn-item.updated" &&
                  event.payload.type === "user_message" &&
                  event.payload.messageId === messageId
                )
                  statuses.push(event.payload.status);
              }),
            ),
            Effect.forkScoped,
          );
          return statuses;
        });
      return {
        orchestrator,
        threadId,
        watch,
        drain,
        send,
        usage,
        threadUsage,
        userSteer,
        complete,
        create,
        lateSteer,
        steerStatuses,
      };
    }
  });

const occurrences = (text: string, part: string) => text.split(part).length - 1;

const contextNoticeScenario = (input: ScenarioInput) =>
  Effect.gen(function* () {
    const fake = yield* fakeProvider(input);
    const { started, steers, adapter } = fake;
    yield* Effect.gen(function* () {
      const { orchestrator, threadId, send, usage, complete, create, lateSteer, steerStatuses } =
        yield* threadDriver(fake, input);
      yield* create;
      yield* send("Build it", input.firstMessage);
      const provider = (yield* orchestrator.getThreadProjection(threadId)).providerThreads[0]!;
      const nudgeId = contextRolloverNoticeId(provider, CONTEXT_HANDOFF_NUDGE)!;
      const firstRunId = started[0]!.runId;
      const statuses = yield* steerStatuses(contextNoticeSteerMessageId(nudgeId));
      if (input.steer === "stop") {
        yield* orchestrator.dispatch({
          type: "run.interrupt",
          commandId: CommandId.make("stop"),
          threadId,
          runId: firstRunId,
        });
      }
      yield* usage(160_000, nudgeId);
      // Repeated usage above the threshold does not steer again.
      yield* usage(170_000);
      if (input.cap) {
        // A reported compaction point before 250k moves the cap ahead of that compaction.
        const capAt = input.window === undefined ? 260_000 : 210_000;
        yield* usage(capAt, contextRolloverNoticeId(provider, CONTEXT_ROLLOVER_LIMIT)!);
        yield* usage(capAt + 10_000);
      }
      const offered = input.steer === "ok" || input.steer === "cancelled";
      const reachedDispatch = offered || input.steer === "declined" || input.steer === "failed";
      if (input.firstMessage !== undefined) {
        // The notice is recorded, but the reaction leaves a goal command or compaction run alone.
        const excluded = yield* orchestrator.getThreadProjection(threadId);
        assert.isTrue(excluded.turnItems.some((item) => item.id === nudgeId));
        assert.lengthOf(steers, 0);
        assert.isFalse(
          excluded.messages.some((message) => message.id === contextNoticeSteerMessageId(nudgeId)),
        );
        assert.deepEqual(statuses, []);
        return;
      }
      if (input.steer === "stop") {
        // Neither the reaction nor a late steer joins a run that Stop reached.
        yield* lateSteer(nudgeId, firstRunId, "after-stop");
        assert.lengthOf(steers, 0);
        const stopped = yield* orchestrator.getThreadProjection(threadId);
        assert.isFalse(
          stopped.messages.some((message) => message.id === contextNoticeSteerMessageId(nudgeId)),
        );
        return;
      }
      // A reaction replayed after a restart finds the notice already sent and does nothing.
      if (input.steer === "ok") yield* lateSteer(nudgeId, firstRunId, "replayed");
      const steered = steers.map((steer) => steer.message.text);
      assert.lengthOf(steered, offered ? (input.cap ? 2 : 1) : 0);
      if (offered) {
        // The provider gets the notice in an envelope whose id confirms once, for this thread.
        const sealed =
          /^\[T3 MESSAGE id=([0-9a-f]{16}) from=t3_notice\]\n([\s\S]*)\n\[T3 MESSAGE END id=\1\]$/u.exec(
            steered[0]!,
          );
        assert.equal(sealed?.[2], contextHandoffNudgeMessage);
        const envelopes = yield* SteerEnvelopes.SteerEnvelopes;
        const id = sealed![1]!;
        assert.deepEqual(envelopes.verify({ threadId: ThreadId.make("thread:other"), id }), {
          status: "unknown",
        });
        assert.deepEqual(envelopes.verify({ threadId, id }), {
          status: "confirmed",
          messageId: contextNoticeSteerMessageId(nudgeId),
          sender: { kind: "t3_notice" },
          text: contextHandoffNudgeMessage,
          textTruncated: false,
        });
        assert.deepEqual(envelopes.verify({ threadId, id }), { status: "repeat" });
      }
      const capMessage =
        input.window === undefined
          ? contextRolloverLimitMessage
          : contextRolloverLimitText(contextNoticeThreshold(CONTEXT_ROLLOVER_LIMIT, input.window));
      if (input.cap && offered) assert.include(steered[1], capMessage);
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const steerMessage = projection.messages.find(
        (message) => message.id === contextNoticeSteerMessageId(nudgeId),
      );
      assert.equal(steerMessage !== undefined, reachedDispatch);
      yield* complete;
      yield* send("Next step");
      if (input.steer === "stale") {
        // The reaction read turn A as running, then A completed and run B inlined the notice.
        // Its delayed steer, to A or to B, is dropped instead of becoming another run.
        yield* lateSteer(nudgeId, firstRunId, "stale");
        yield* lateSteer(nudgeId, started.at(-1)!.runId, "wrong-run");
        assert.lengthOf(steers, 0);
      }
      // No notice ever becomes a run of its own, started or queued, and a steer that missed its
      // turn stays in that turn instead of moving to a later run.
      assert.lengthOf(started, 2);
      const settled = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(settled.runs, 2);
      assert.deepEqual(
        settled.messages
          .filter((message) => message.id === contextNoticeSteerMessageId(nudgeId))
          .map((message) => message.runId),
        reachedDispatch ? [firstRunId] : [],
      );
      const next = started.at(-1)!;
      assert.notEqual(next.runId, firstRunId);
      const text = next.message.text;
      // Only a steer the provider took in replaces the inline; otherwise it is inlined once.
      const accepted = input.steer === "ok";
      if (input.cap) {
        assert.equal(occurrences(text, capMessage), accepted ? 0 : 1);
        assert.isFalse(text.includes(contextHandoffNudgeMessage));
      } else {
        assert.equal(occurrences(text, contextHandoffNudgeMessage), accepted ? 0 : 1);
      }
      // The steer item is persisted unaccepted before the provider sees it; only the provider's
      // acknowledgement (Claude's read event, or a synchronous steer that returned) completes it.
      if (reachedDispatch)
        assert.deepEqual(statuses, ["pending", accepted ? "completed" : "cancelled"]);
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: `context-notice-steer-${input.driverName}` },
          ProviderAdapterRegistry.layerSingle(adapter),
          { runEffectWorker: false },
          // The same layer the runtime seals with, as server.ts provides it to the MCP tool.
        ).pipe(Layer.provideMerge(SteerEnvelopes.layer)),
      ),
    );
  });

it.effect.each(["codex", "claudeAgent"] as const)(
  "%s steers the 150k notice into the running turn once and does not inline it next run",
  (driverName) => contextNoticeScenario({ driverName, steer: "ok" }),
);

it.effect.each(["codex", "claudeAgent"] as const)(
  "%s steers the 250k cap once and does not inline it into the follow-up run",
  (driverName) => contextNoticeScenario({ driverName, steer: "ok", cap: true }),
);

it.each<
  readonly [
    string,
    { readonly maxTokens?: number; readonly autoCompactThreshold?: number },
    ReadonlyArray<number>,
  ]
>([
  ["no reported window", {}, [150_000, 250_000]],
  ["a 1M window and no compaction point", { maxTokens: 1_000_000 }, [150_000, 250_000]],
  ["Codex's 258,400 window and no compaction point", { maxTokens: 258_400 }, [150_000, 250_000]],
  [
    "OpenCode compacting at 229,376",
    { maxTokens: 245_760, autoCompactThreshold: 229_376 },
    [150_000, 206_438],
  ],
  [
    "Claude 1M compacting at 167,000",
    { maxTokens: 1_000_000, autoCompactThreshold: 167_000 },
    [150_000, 150_300],
  ],
  ["a compaction point of 200,000", { autoCompactThreshold: 200_000 }, [150_000, 180_000]],
  [
    "a compaction point before 150k",
    { maxTokens: 160_000, autoCompactThreshold: 143_616 },
    [129_254, 129_254],
  ],
])("context notices fire before the provider compacts with %s", (_name, usage, expected) => {
  assert.deepEqual<ReadonlyArray<number>>(
    [
      contextNoticeThreshold(CONTEXT_HANDOFF_NUDGE, usage),
      contextNoticeThreshold(CONTEXT_ROLLOVER_LIMIT, usage),
    ],
    expected,
  );
});

it.effect("steers the cap at 206,438 before OpenCode compacts at 229,376", () =>
  contextNoticeScenario({
    driverName: "codex",
    steer: "ok",
    cap: true,
    window: { maxTokens: 245_760, autoCompactThreshold: 229_376 },
  }),
);

it.effect("inlines the 150k notice at the next run when the provider cannot steer", () =>
  contextNoticeScenario({ driverName: "codex", steer: "unsupported" }),
);

it.effect("inlines the 250k cap as before when the provider cannot steer", () =>
  contextNoticeScenario({ driverName: "claudeAgent", steer: "unsupported", cap: true }),
);

it.effect("inlines a declined 150k steer once at the next run without a follow-up run", () =>
  contextNoticeScenario({ driverName: "codex", steer: "declined" }),
);

it.effect("inlines the 150k notice once at the next run after a generic steer failure", () =>
  contextNoticeScenario({ driverName: "codex", steer: "failed" }),
);

it.effect("inlines the 250k cap once at the next run after a generic steer failure", () =>
  contextNoticeScenario({ driverName: "codex", steer: "failed", cap: true }),
);

it.effect("inlines a Claude steer that stayed pending and was cancelled when its turn ended", () =>
  contextNoticeScenario({ driverName: "claudeAgent", steer: "cancelled" }),
);

it.effect("inlines a cancelled Claude 250k steer once at the next run", () =>
  contextNoticeScenario({ driverName: "claudeAgent", steer: "cancelled", cap: true }),
);

it.effect("drops a stale or wrong-run notice steer after the next run inlined it", () =>
  contextNoticeScenario({ driverName: "codex", steer: "stale" }),
);

it.effect("never steers a notice into a goal command run", () =>
  contextNoticeScenario({ driverName: "codex", steer: "ok", firstMessage: "/goal Build it" }),
);

it.effect("never steers a notice into a run that Stop reached", () =>
  contextNoticeScenario({ driverName: "codex", steer: "stop" }),
);

// An ACP agent such as Antigravity often works in one long turn, so the next run may never come.
// jump: the first usage is past both thresholds. userSteer: the user steers after the notice.
it.effect.each([
  { cap: false, jump: false, userSteer: false },
  { cap: true, jump: false, userSteer: false },
  { cap: true, jump: true, userSteer: false },
  { cap: false, jump: false, userSteer: true },
])(
  "restarts a non-steering agent's turn once per notice from provider thread usage (cap: $cap, jump: $jump, userSteer: $userSteer)",
  ({ cap, jump, userSteer }) =>
    Effect.gen(function* () {
      const input: ScenarioInput = { driverName: "codex", steer: "restart" };
      const fake = yield* fakeProvider(input);
      const { started, steers, adapter } = fake;
      yield* Effect.gen(function* () {
        const t = yield* threadDriver(fake, input);
        yield* t.create;
        yield* t.send("Build it");
        const firstRunId = started[0]!.runId;
        yield* t.threadUsage(100_000, false);
        if (!jump) {
          yield* t.threadUsage(160_000, true);
          yield* t.threadUsage(170_000, false);
        }
        if (cap) {
          yield* t.threadUsage(260_000, true);
          yield* t.threadUsage(270_000, false);
        }
        if (userSteer) yield* t.userSteer(firstRunId, "Also do this");
        const restarts = (jump ? 1 : cap ? 2 : 1) + (userSteer ? 1 : 0);
        assert.lengthOf(steers, 0);
        assert.deepEqual(
          started.map((turn) => turn.runId),
          Array.from({ length: 1 + restarts }, () => firstRunId),
        );
        // The cap supersedes a nudge recorded with it, so a jump restarts once, with the cap.
        assert.equal(
          occurrences(started[1]!.message.text, contextHandoffNudgeMessage),
          jump ? 0 : 1,
        );
        if (cap) assert.include(started[jump ? 1 : 2]!.message.text, contextRolloverLimitMessage);
        if (userSteer)
          assert.isFalse(started.at(-1)!.message.text.includes(contextHandoffNudgeMessage));
        yield* t.complete;
        yield* t.send("Next step");
        const next = started.at(-1)!;
        assert.notEqual(next.runId, firstRunId);
        assert.lengthOf(started, 2 + restarts);
        // The restart already delivered each notice, so the next run inlines neither.
        assert.isFalse(next.message.text.includes(contextHandoffNudgeMessage));
        assert.isFalse(next.message.text.includes(contextRolloverLimitMessage));
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name: "context-notice-restart" },
            ProviderAdapterRegistry.layerSingle(adapter),
            { runEffectWorker: false },
          ),
        ),
      );
    }),
);

// D597: a handed-off Astra thread was written to again, resumed ~245k tokens and compacted.
it.effect("reminds a later turn on a context that already got its 150k notice", () =>
  Effect.gen(function* () {
    const input: ScenarioInput = { driverName: "codex", steer: "restart" };
    const fake = yield* fakeProvider(input);
    const { started, adapter } = fake;
    yield* Effect.gen(function* () {
      const t = yield* threadDriver(fake, input);
      yield* t.create;
      yield* t.send("Build it");
      yield* t.threadUsage(100_000, false);
      yield* t.threadUsage(160_000, true);
      yield* t.complete;
      yield* t.send("Next step");
      const next = started.at(-1)!;
      // The restart delivered the notice, so the run right after it reads nothing new.
      assert.isFalse(next.message.text.includes(contextHandoffNudgeMessage));
      assert.isFalse(next.message.text.includes("already got its handoff notice"));
      yield* t.complete;
      yield* t.send("Reopened later");
      const reopened = started.at(-1)!;
      assert.notEqual(reopened.runId, next.runId);
      assert.include(
        reopened.message.text,
        contextReopenedNudgeText(contextNoticeThreshold(CONTEXT_HANDOFF_NUDGE, undefined)),
      );
      assert.isFalse(reopened.message.text.includes(contextHandoffNudgeMessage));
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "context-notice-reopened" },
          ProviderAdapterRegistry.layerSingle(adapter),
          { runEffectWorker: false },
        ),
      ),
    );
  }),
);

// Codex reports context size per turn, not on the provider thread.
it.effect("reminds a later turn from per-turn usage when the notice was steered in", () =>
  Effect.gen(function* () {
    const input: ScenarioInput = { driverName: "codex", steer: "ok" };
    const fake = yield* fakeProvider(input);
    const { started, adapter } = fake;
    yield* Effect.gen(function* () {
      const t = yield* threadDriver(fake, input);
      yield* t.create;
      yield* t.send("Build it");
      const provider = (yield* t.orchestrator.getThreadProjection(t.threadId)).providerThreads[0]!;
      yield* t.usage(160_000, contextRolloverNoticeId(provider, CONTEXT_HANDOFF_NUDGE)!);
      yield* t.complete;
      yield* t.send("Next step");
      const next = started.at(-1)!;
      assert.isFalse(next.message.text.includes(contextHandoffNudgeMessage));
      assert.isFalse(next.message.text.includes("already got its handoff notice"));
      yield* t.complete;
      yield* t.send("Reopened later");
      assert.include(
        started.at(-1)!.message.text,
        contextReopenedNudgeText(contextNoticeThreshold(CONTEXT_HANDOFF_NUDGE, undefined)),
      );
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "context-notice-reopened-turn-usage" },
          ProviderAdapterRegistry.layerSingle(adapter),
          { runEffectWorker: false },
        ),
      ),
    );
  }),
);

it.effect("inlines the notice at the next run when its restarted turn failed to start", () =>
  Effect.gen(function* () {
    const input: ScenarioInput = { driverName: "codex", steer: "restartFails" };
    const fake = yield* fakeProvider(input);
    const { started, adapter } = fake;
    yield* Effect.gen(function* () {
      const t = yield* threadDriver(fake, input);
      yield* t.create;
      yield* t.send("Build it");
      const firstRunId = started[0]!.runId;
      yield* t.threadUsage(100_000, false);
      const failed = yield* t.watch(
        (event) => event.type === "run.updated" && event.payload.status === "failed",
      );
      yield* t.threadUsage(160_000, false);
      yield* t.drain.pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.repeat({ until: () => failed.pollUnsafe() !== undefined }),
      );
      yield* Fiber.join(failed);
      assert.lengthOf(started, 2);
      assert.include(started[1]!.message.text, contextHandoffNudgeMessage);
      yield* t.send("Next step");
      const next = started.at(-1)!;
      assert.notEqual(next.runId, firstRunId);
      assert.equal(occurrences(next.message.text, contextHandoffNudgeMessage), 1);
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "context-notice-restart-fails" },
          ProviderAdapterRegistry.layerSingle(adapter),
          { runEffectWorker: false },
        ),
      ),
    );
  }),
);

/** A temporary database file, removed with the test's scope. */
const databaseFile = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-notice-restart-" });
  return path.join(directory, "state.sqlite");
}).pipe(Effect.provide(NodeServices.layer));

// Process 1 steers the 150k notice into Claude's running turn and dies with the turn still running.
// Process 2 is a fresh build over the same file: startup recovery, then the next user message.
const restartScenario = (acknowledged: boolean) =>
  Effect.gen(function* () {
    const input: ScenarioInput = {
      driverName: "claudeAgent",
      steer: acknowledged ? "ok" : "unacked",
    };
    const fake = yield* fakeProvider(input);
    const database = SqlitePersistence.layerFromPath(yield* databaseFile).pipe(
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    const inProcess =
      (restarted: boolean) =>
      <A, E, R>(body: Effect.Effect<A, E, R>) =>
        Effect.scoped(body).pipe(
          Effect.provide(
            Layer.fresh(
              ProviderReplayHarness.layerWithRegistry(
                { name: "context-notice-steer-restart" },
                ProviderAdapterRegistry.layerSingle(fake.adapter),
                restarted
                  ? { databaseLayer: database, recoverOnStartup: true }
                  : { databaseLayer: database, runEffectWorker: false },
              ),
            ),
          ),
        );
    const steerItem = (
      projection: { readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem> },
      id: MessageId,
    ) => projection.turnItems.find((item) => item.type === "user_message" && item.messageId === id);
    const first = yield* inProcess(false)(
      Effect.gen(function* () {
        const t = yield* threadDriver(fake, input);
        yield* t.create;
        yield* t.send("Build it");
        const provider = (yield* t.orchestrator.getThreadProjection(t.threadId))
          .providerThreads[0]!;
        const nudgeId = contextRolloverNoticeId(provider, CONTEXT_HANDOFF_NUDGE)!;
        const steerId = contextNoticeSteerMessageId(nudgeId);
        const statuses = yield* t.steerStatuses(steerId);
        const read = yield* t.watch(
          (event) =>
            event.type === "turn-item.updated" &&
            event.payload.type === "user_message" &&
            event.payload.messageId === steerId &&
            event.payload.status === "completed",
        );
        yield* t.usage(160_000, nudgeId);
        if (acknowledged) yield* Fiber.join(read);
        assert.lengthOf(fake.steers, 1, "the notice was offered to the running turn");
        return {
          threadId: t.threadId,
          steerId,
          firstRunId: fake.started[0]!.runId,
          // The steer effect is recorded as done either way; only Claude's read event accepts it.
          beforeDeath: [...statuses],
        };
      }),
    );
    yield* inProcess(true)(
      Effect.gen(function* () {
        const t = yield* threadDriver(fake, input);
        const recovered = yield* t.orchestrator.getThreadProjection(first.threadId);
        yield* t.send("Next step");
        const next = fake.started.at(-1)!;
        assert.notEqual(next.runId, first.firstRunId);
        assert.equal(
          occurrences(next.message.text, contextHandoffNudgeMessage),
          acknowledged ? 0 : 1,
          acknowledged ? "a read steer is not inlined again" : "an unread steer is inlined once",
        );
        assert.lengthOf(fake.steers, 1, "a restart never steers the notice again");
        // Recovery cancels an unread steer of the lost turn.
        assert.equal(
          steerItem(recovered, first.steerId)?.status,
          acknowledged ? "completed" : "cancelled",
        );
        yield* t.complete;
        yield* t.send("Then this");
        assert.equal(occurrences(fake.started.at(-1)!.message.text, contextHandoffNudgeMessage), 0);
        assert.lengthOf(fake.steers, 1);
      }),
    );
    assert.deepEqual(first.beforeDeath, acknowledged ? ["pending", "completed"] : ["pending"]);
  });

it.effect("inlines once after a restart lost Claude's read of an offered notice steer", () =>
  restartScenario(false),
);

it.effect("neither inlines nor re-steers after a restart once Claude read the notice steer", () =>
  restartScenario(true),
);

it.effect(
  "reads a usage budget notice recorded under a run once, at the start of its next run",
  () =>
    Effect.gen(function* () {
      const input: ScenarioInput = { driverName: "codex", steer: "unsupported" };
      const fake = yield* fakeProvider(input);
      const { started, adapter } = fake;
      yield* Effect.gen(function* () {
        const { orchestrator, threadId, send, complete, create } = yield* threadDriver(fake, input);
        const eventSink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2.pipe(
          Effect.provide(IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer))),
        );
        yield* create;
        yield* send("Build it");
        const firstRunId = started[0]!.runId;
        const now = yield* DateTime.now;
        const message = usageBudgetNoticeMessage({
          usedPercent: 2.4,
          limitPercent: 3,
          threadCount: 2,
          estimate: "plan",
          threshold: 80,
        });
        yield* eventSink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "turn-item.updated",
              threadId,
              runId: firstRunId,
              occurredAt: now,
              payload: {
                id: usageBudgetNoticeId("root", 80),
                threadId,
                runId: firstRunId,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 0,
                status: "completed",
                title: "Usage budget",
                startedAt: now,
                completedAt: now,
                updatedAt: now,
                type: "system_notice",
                level: "warning",
                message,
              },
            },
          ],
        });
        yield* complete;
        yield* send("Next step");
        assert.equal(occurrences(started.at(-1)!.message.text, message), 1);
        yield* complete;
        yield* send("One more");
        assert.equal(occurrences(started.at(-1)!.message.text, message), 0);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 3);
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name: "usage-budget-notice-inline" },
            ProviderAdapterRegistry.layerSingle(adapter),
            { runEffectWorker: false },
          ),
        ),
      );
    }),
);
