// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- The concurrency regression uses real timers under the test clock.
import { UsageLimitResetFallback } from "../usage/UsageLimitSources.ts";
import * as Schema from "effect/Schema";
import { type ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Cause from "effect/Cause";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type ServerProvider,
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  MessageId,
  GitCommandError,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DelegatedFrom,
  EnvironmentId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Tracer from "effect/Tracer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ProviderUsageAnalytics from "../telemetry/ProviderUsageAnalytics.ts";
import * as HookStagingManager from "../hooks/HookStagingManager.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";

const threadId = ThreadId.make("thread:ingest-plan");
const instanceId = ProviderInstanceId.make("acp");
const originRunId = RunId.make("run:ingest-plan:origin");
const laterRunId = RunId.make("run:ingest-plan:later");

const plan: OrchestrationV2PlanArtifact = {
  id: PlanId.make("plan:ingest-plan"),
  threadId,
  runId: originRunId,
  nodeId: NodeId.make("node:ingest-plan"),
  status: "active",
  kind: "todo_list",
  steps: [{ id: "1", text: "Count to three", status: "running" }],
};

const layer = (() => {
  const database = SqlitePersistence.layerMemory;
  const stores = Layer.merge(
    EventStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ).pipe(Layer.provide(database));
  const git = GitVcsDriver.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingest-plan-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return ProviderEventIngestor.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        stores,
        EventSink.layer.pipe(Layer.provide(Layer.mergeAll(stores, database))),
        IdAllocator.layer,
        ThreadCommandExecutor.layer,
        ProviderInstanceRegistry.layerEmpty,
      ).pipe(Layer.provideMerge(git)),
    ),
  );
const layerTest = makeLayerTest(layerTestEventSink);

// EventSink reports a lock that outlasted busy_timeout at BEGIN IMMEDIATE this way.
const lockTimeout = new EventSink.EventSinkWriteError({
  eventCount: 1,
  cause: new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null }) }),
});

const constraintFailure = new EventSink.EventSinkWriteError({
  eventCount: 1,
  cause: new SqlError.SqlError({ reason: new SqlError.ConstraintError({ cause: null }) }),
});
const isProviderEvent = Schema.is(ProviderAdapter.ProviderAdapterV2Event);

/** The ingestor's next sink writes of `events` fail with `errors`, in order; the rest go through. */
const layerFailingWrites = (
  errors: ReadonlyArray<EventSink.EventSinkWriteError>,
  matches: (events: ReadonlyArray<OrchestrationV2DomainEvent>) => boolean = () => true,
) =>
  makeLayerTest(
    Layer.effect(
      EventSink.EventSinkV2,
      Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const pending = [...errors];
        const failNext = <A, R>(
          events: ReadonlyArray<OrchestrationV2DomainEvent>,
          write: Effect.Effect<A, EventSink.EventSinkV2Error, R>,
        ) => Effect.suspend(() => (matches(events) ? (pending.shift() ?? write) : write));
        return EventSink.EventSinkV2.of({
          ...eventSink,
          write: (input) => failNext(input.events, eventSink.write(input)),
          writeIfRunCurrent: (input) => failNext(input.events, eventSink.writeIfRunCurrent(input)),
          writeIfProviderThreadOwner: (input) =>
            failNext(input.events, eventSink.writeIfProviderThreadOwner(input)),
        });
      }),
    ).pipe(Layer.provide(layerTestEventSink)),
  );

const makeSharedWorktree = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "ingestor-worktree-" });
  const repo = `${directory}/repo`;
  const worktreePath = `${directory}/shared`;
  yield* fs.makeDirectory(repo);
  const command = (cwd: string, args: string[]) =>
    git.execute({ operation: "ingestor-test", cwd, args });
  yield* command(repo, ["init", "-b", "main"]);
  yield* command(repo, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.test",
    "commit",
    "--allow-empty",
    "-m",
    "initial",
  ]);
  yield* command(repo, ["worktree", "add", "-b", "t3/abcd1234", worktreePath]);
  return { repo, worktreePath, command };
});
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function threadCreatedEvent(
  now: DateTime.Utc,
  options: {
    readonly nativeThreadId?: string;
    readonly parentThreadId?: ThreadId;
    readonly relationshipToParent?: "fork" | "subagent";
    readonly delegatedFrom?: OrchestrationV2DelegatedFrom;
  } = {},
): Effect.Effect<
  OrchestrationV2DomainEvent,
  IdAllocator.IdAllocatorV2Error,
  IdAllocator.IdAllocatorV2
> {
  return Effect.gen(function* () {
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const projectId = yield* idAllocator.allocate.project({
      fixtureName: "provider-event-ingestor",
    });
    const threadId = yield* idAllocator.allocate.thread({
      fixtureName: "provider-event-ingestor",
      projectId,
    });
    const providerThreadId = idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId: options.nativeThreadId ?? "native-thread",
    });
    const thread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId,
      title: "Provider event ingestor",
      providerInstanceId: modelSelection.instanceId,
      modelSelection: modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      branchPullRequest: null,
      activeOrderKey: null,
      activeProviderThreadId: providerThreadId,
      lineage: {
        parentThreadId: options.parentThreadId ?? null,
        relationshipToParent:
          options.parentThreadId === undefined
            ? null
            : (options.relationshipToParent ?? "subagent"),
        rootThreadId: options.parentThreadId ?? threadId,
      },
      ...(options.delegatedFrom === undefined ? {} : { delegatedFrom: options.delegatedFrom }),
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    return {
      id: yield* idAllocator.allocate.event({ threadId }),
      type: "thread.created",
      threadId,
      runId,
      event: { type: "plan.updated", driver: ProviderDriverKind.make("acp"), plan },
    });
    assert(event?.type === "plan.updated" && event.payload.kind === "todo_list");
    assert.equal(event.payload.runId, originRunId);
    return event.payload.reportedByRunId;
  });

const layer = it.layer(layerTest);

const contextNoticeSampler = Effect.fn(function* (
  key: string,
  kind: "top-level" | "fork" | "subagent" | "delegated",
) {
  const now = yield* DateTime.now;
  const sink = yield* EventSink.EventSinkV2;
  const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const nativeId = `${key}-native`;
  const parent =
    kind === "fork" || kind === "subagent"
      ? yield* threadCreatedEvent(now, { nativeThreadId: `${key}-parent-native` })
      : undefined;
  if (parent !== undefined) {
    if (parent.type !== "thread.created") throw new Error("Expected thread creation");
    yield* sink.write({ events: [parent] });
  }
  const fresh = yield* threadCreatedEvent(now, {
    nativeThreadId: nativeId,
    ...(parent === undefined
      ? {}
      : {
          parentThreadId: parent.threadId,
          relationshipToParent: kind === "fork" ? ("fork" as const) : ("subagent" as const),
        }),
    ...(kind === "delegated"
      ? {
          delegatedFrom: {
            environmentId: EnvironmentId.make("linked-environment"),
            threadId: ThreadId.make("linked-thread"),
            title: "Linked parent",
          },
        }
      : {}),
  });
  if (fresh.type !== "thread.created") throw new Error("Expected thread creation");
  // A subagent lives in its parent's project.
  const created =
    parent?.type === "thread.created"
      ? { ...fresh, payload: { ...fresh.payload, projectId: parent.payload.projectId } }
      : fresh;
  const threadId = created.threadId;
  const providerThreadId = created.payload.activeProviderThreadId!;
  const providerSessionId = ProviderSessionId.make(`${key}-session`);
  const runId = RunId.make(`${key}-run`);
  const attemptId = RunAttemptId.make(`${key}-attempt`);
  const nodeId = NodeId.make(`${key}-root`);
  const turnId = ProviderTurnId.make(`${key}-turn`);
  yield* sink.write({
    events: [
      created,
      {
        id: yield* ids.allocate.event({ threadId }),
        threadId,
        occurredAt: now,
        type: "provider-thread.updated",
        payload: {
          id: providerThreadId,
          driver: CODEX_DRIVER,
          providerInstanceId: modelSelection.instanceId,
          providerSessionId,
          appThreadId: threadId,
          ownerNodeId: null,
          nativeThreadRef: { driver: CODEX_DRIVER, nativeId, strength: "strong" },
          nativeConversationHeadRef: null,
          status: "active",
          firstRunOrdinal: 1,
          lastRunOrdinal: 1,
          handoffIds: [],
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: yield* ids.allocate.event({ threadId }),
        threadId,
        runId,
        occurredAt: now,
        type: "run.created",
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId,
          userMessageId: MessageId.make(`${key}-message`),
          rootNodeId: nodeId,
          activeAttemptId: attemptId,
          status: "running",
          requestedAt: now,
          startedAt: now,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      {
        id: yield* ids.allocate.event({ threadId }),
        threadId,
        runId,
        occurredAt: now,
        type: "run-attempt.created",
        payload: {
          id: attemptId,
          nativeThreadId: nativeId,
          runId,
          attemptOrdinal: 1,
          rootNodeId: nodeId,
          providerInstanceId: modelSelection.instanceId,
          providerThreadId,
          providerTurnId: turnId,
          reason: "initial",
          status: "running",
          startedAt: now,
          completedAt: null,
        },
      },
    ],
  });
  const sample = (usedTokens: number, runAttemptId = attemptId) =>
    ingestor
      .ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId,
        runId,
        event: {
          type: "provider_turn.updated",
          driver: CODEX_DRIVER,
          providerTurn: {
            id: turnId,
            providerThreadId,
            nodeId,
            runAttemptId,
            nativeTurnRef: null,
            ordinal: 1,
            status: "running",
            startedAt: now,
            completedAt: null,
            tokenUsage: { usedTokens, updatedAt: DateTime.formatIso(now) },
          },
        },
      })
      .pipe(
        Effect.map((rows) =>
          rows.flatMap(({ event }) =>
            event.type === "turn-item.updated" && event.payload.type === "system_notice"
              ? [event.payload.title]
              : [],
          ),
        ),
      );
  return sample;
});

layer("running context thresholds", (it) => {
  it.effect("warns once per threshold on accepted native usage without a hook", () =>
    Effect.gen(function* () {
      const sample = yield* contextNoticeSampler("context-threshold", "top-level");
      assert.deepEqual(yield* sample(149_999), []);
      assert.deepEqual(yield* sample(252_960, RunAttemptId.make("stale-attempt")), []);
      assert.deepEqual(yield* sample(150_000), ["Context is getting large"]);
      assert.deepEqual(yield* sample(152_000), []);
      assert.deepEqual(yield* sample(252_960), ["Context rollover required"]);
      assert.deepEqual(yield* sample(253_000), []);
    }),
  );

  // Forks and side chats are user-driven; only agent-driven threads finish instead of handing off.
  it.effect.each([
    ["fork", true, "nudges"],
    ["subagent", false, "skips the 150k nudge in"],
    ["delegated", false, "skips the 150k nudge in"],
  ] as const)("%s thread: 150k nudge %s, then caps it", ([kind, nudged]) =>
    Effect.gen(function* () {
      const sample = yield* contextNoticeSampler(`${kind}-context-threshold`, kind);
      assert.deepEqual(yield* sample(150_000), nudged ? ["Context is getting large"] : []);
      assert.deepEqual(yield* sample(200_000), []);
      assert.deepEqual(yield* sample(252_960), ["Context rollover required"]);
      assert.deepEqual(yield* sample(253_000), []);
    }),
  );
});

it.effect("takes a hub's reset for an unreset usage_limit, then refreshes the snapshot", () =>
  Effect.gen(function* () {
    const refreshed = yield* Deferred.make<void>();
    const adapter = yield* ProviderAdapter.ProviderAdapterV2.pipe(
      Effect.provide(
        Layer.mock(ProviderAdapter.ProviderAdapterV2)({
          instanceId: ProviderInstanceId.make("cursor-work"),
          driver: ProviderDriverKind.make("cursor"),
        }),
      ),
    );
    const instance: ProviderInstance = {
      instanceId: ProviderInstanceId.make("cursor-work"),
      driverKind: ProviderDriverKind.make("cursor"),
      continuationIdentity: {
        driverKind: ProviderDriverKind.make("cursor"),
        continuationKey: "work",
      },
      enabled: true,
      displayName: undefined,
      orchestrationAdapter: adapter,
      textGeneration: {
        generateBranchName: () => Effect.die("unused"),
        generateCommitMessage: () => Effect.die("unused"),
        generatePrContent: () => Effect.die("unused"),
        generateThreadTitle: () => Effect.die("unused"),
        generateReviewGuide: () => Effect.die("unused"),
        generateTranscriptionPostProcessing: () => Effect.die("unused"),
      },
      snapshot: {
        refreshUsage: () => Deferred.succeed(refreshed, undefined).pipe(Effect.asVoid),
        getSnapshot: Effect.succeed({
          auth: { status: "authenticated", endpoint: "http://hub.test:8317" },
        } as ServerProvider),
        refresh: Effect.die("unused"),
        resolveMaintenance: () => Effect.die("unused"),
        applyUsageLimits: () => Effect.die("unused"),
        streamChanges: Stream.empty,
      },
    };
    const lookups: ProviderInstanceId[] = [];
    const hubLookups: Array<[string, string, string | null]> = [];
    const instances = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
      getInstance: (id) =>
        Effect.sync(() => {
          lookups.push(id);
          return id === instance.instanceId ? instance : undefined;
        }),
    });
    yield* Effect.gen(function* () {
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      yield* eventSink.write({ events: [threadEvent] });
      const input = {
        providerSessionId: yield* idAllocator.allocate.providerSession({
          providerInstanceId: instance.instanceId,
          threadId: threadEvent.threadId,
        }),
        providerInstanceId: instance.instanceId,
        threadId: threadEvent.threadId,
      };
      for (const failureClass of ["validation_error", "usage_limit"] as const) {
        const stored = yield* ingestor.ingestNormalized({
          ...input,
          event: {
            type: "turn.terminal",
            driver: instance.driverKind,
            providerThreadId: idAllocator.derive.providerThread({
              driver: instance.driverKind,
              nativeThreadId: "limited",
            }),
            providerTurnId: idAllocator.derive.providerTurn({
              driver: instance.driverKind,
              nativeTurnId: failureClass,
            }),
            runOrdinal: 1,
            failureItemOrdinal: 1,
            status: "failed",
            failure: makeProviderFailure({
              class: failureClass,
              message: "Provider rejected turn.",
            }),
            threadDisposition: "reusable",
          },
        });
        assert.equal(stored.length, 1);
        if (failureClass === "validation_error") assert.deepEqual(lookups, []);
        else {
          const event = stored[0]?.event;
          assert.equal(
            event?.type === "turn-item.updated" && event.payload.type === "error"
              ? event.payload.failure.resetAt
              : undefined,
            "2026-11-13T18:00:00.000Z",
          );
        }
      }
      assert.deepEqual(lookups, [instance.instanceId, instance.instanceId]);
      assert.deepEqual(hubLookups, [["cursor", "http://hub.test:8317", "gpt-5.4"]]);
      yield* Deferred.await(refreshed);
    }).pipe(
      Effect.provide(makeLayerTest(layerTestEventSink, instances)),
      Effect.provideService(UsageLimitResetFallback, {
        resetAt: (driver, endpoint, model) =>
          Effect.sync(() => {
            hubLookups.push([driver, endpoint, model]);
            return "2026-11-13T18:00:00.000Z";
          }),
      }),
    );
  }),
);

it.effect("records accepted billed turn usage once without billing the context window", () => {
  const recorded: Array<ProviderUsageAnalytics.ProviderTurnReport> = [];
  const layerAnalytics = Layer.succeed(ProviderUsageAnalytics.ProviderTurnAnalytics, {
    runStarted: () => Effect.void,
    turnCompleted: (report) =>
      Effect.sync(() => {
        recorded.push(report);
      }),
    runSettled: () => Effect.void,
  });
  return Effect.gen(function* () {
    const now = yield* DateTime.now;
    const eventSink = yield* EventSink.EventSinkV2;
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const threadEvent = yield* threadCreatedEvent(now);
    yield* eventSink.write({ events: [threadEvent] });
    const providerSessionId = yield* idAllocator.allocate.providerSession({
      providerInstanceId: modelSelection.instanceId,
      threadId: threadEvent.threadId,
    });
    const providerThreadId = idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId: "billing-thread",
    });
    const providerTurn = {
      id: idAllocator.derive.providerTurn({ driver: CODEX_DRIVER, nativeTurnId: "billing-turn" }),
      providerThreadId,
      nodeId: NodeId.make("node:billing-turn"),
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed" as const,
      startedAt: now,
      completedAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) + 120),
      tokenUsage: {
        inputTokens: 4000,
        cachedInputTokens: 3000,
        outputTokens: 100,
        usedTokens: 4100,
        updatedAt: DateTime.formatIso(now),
      },
      turnTokenUsage: {
        usageStatus: "complete" as const,
        usageScope: "main_agent" as const,
        hasSubagents: false,
        inputTokens: 40,
        cachedInputTokens: 30,
        outputTokens: 10,
      },
    };
    const input = {
      providerSessionId,
      providerInstanceId: modelSelection.instanceId,
      threadId: threadEvent.threadId,
      analyticsContext: {
        modelSelection,
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        origin: {
          createdBy: "agent" as const,
          creationSource: "provider" as const,
          scheduled: false,
          subagent: true,
        },
      },
      event: { type: "provider_turn.updated" as const, driver: CODEX_DRIVER, providerTurn },
    };
    yield* ingestor.ingestNormalized(input);
    yield* ingestor.ingestNormalized(input);
    const ignored = yield* ingestor.ingestNormalized({
      ...input,
      event: {
        ...input.event,
        providerTurn: {
          ...providerTurn,
          id: idAllocator.derive.providerTurn({
            driver: CODEX_DRIVER,
            nativeTurnId: "stale-billing-turn",
          }),
        },
      },
      writeIfRunCurrent: {
        runId: RunId.make("missing-run"),
        activeAttemptId: RunAttemptId.make("stale-attempt"),
        expectedStatus: "running",
      },
    });
    assert.isEmpty(ignored);
    assert.lengthOf(recorded, 1);
    assert.deepEqual(recorded[0], {
      driver: CODEX_DRIVER,
      providerTurn,
      context: input.analyticsContext,
    });
  }).pipe(Effect.provide(layerTest.pipe(Layer.provide(layerAnalytics))));
});

it.effect(
  "reports invalid provider questions as typed errors and still ingests valid questions",
  () =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const eventStore = yield* EventStore.EventStoreV2;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      const threadId = threadEvent.threadId;
      yield* eventSink.write({ events: [threadEvent] });
      const providerInstanceId = ProviderInstanceId.make("pi");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId,
        threadId,
      });
      const question = { id: "input", header: "Enter a value", question: "", options: [] };
      const item = {
        id: TurnItemId.make(`${threadId}:question`),
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "waiting",
        title: "Enter a value",
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "user_input_request",
        requestId: RuntimeRequestId.make(`${threadId}:question`),
        questions: [question],
      } satisfies OrchestrationV2TurnItem;
      const event = {
        type: "turn_item.updated",
        driver: ProviderDriverKind.make("pi"),
        turnItem: item,
      } satisfies ProviderAdapter.ProviderAdapterV2Event;
      const input = { providerSessionId, providerInstanceId, threadId, event };

      assert.isFalse(isProviderEvent(event));
      const error = yield* ingestor.ingestNormalized(input).pipe(Effect.flip);
      assert.instanceOf(error, ProviderEventIngestor.ProviderEventNormalizeError);
      assert.equal(
        error.message,
        `Failed to normalize provider event turn_item.updated for thread ${threadId}.`,
      );
      assert.instanceOf(error.cause, Schema.SchemaError);
      assert.equal(yield* eventStore.latestSequence({ threadId }), 1);
      assert.isEmpty((yield* projectionStore.getThreadProjection(threadId)).turnItems);

      const validEvent = {
        ...event,
        turnItem: { ...item, questions: [{ ...question, question: "Enter a value" }] },
      };
      assert.isTrue(isProviderEvent(validEvent));
      const stored = yield* ingestor.ingestNormalized({ ...input, event: validEvent });
      assert.lengthOf(stored, 1);
      assert.equal(stored[0]?.event.type, "turn-item.updated");
      assert.deepEqual((yield* projectionStore.getThreadProjection(threadId)).turnItems, [
        validEvent.turnItem,
      ]);
    }).pipe(Effect.provide(layerTest)),
);

layer("ProviderEventIngestorV2", (it) => {
  it.effect("normalizes provider events through the real event log and projection store", () =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const eventStore = yield* EventStore.EventStoreV2;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
      });
      const providerThread: OrchestrationV2ProviderThread = {
        id: idAllocator.derive.providerThread({
          driver: CODEX_DRIVER,
          nativeThreadId: "native-thread",
        }),
        driver: CODEX_DRIVER,
        providerInstanceId: modelSelection.instanceId,
        providerSessionId,
        appThreadId: threadEvent.threadId,
        ownerNodeId: null,
        nativeThreadRef: {
          driver: CODEX_DRIVER,
          nativeId: "native-thread",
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
      };

      yield* eventSink.write({ events: [threadEvent] });
      const storedEvents = yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        event: {
          type: "provider_thread.updated",
          driver: CODEX_DRIVER,
          providerThread,
        },
      });

      const projection = yield* projectionStore.getThreadProjection(threadEvent.threadId);
      const storedDomainEvents = yield* eventStore.read({}).pipe(Stream.runCollect);
      const afterFirstEvent = yield* eventStore
        .read({ afterSequence: 1, threadId: threadEvent.threadId })
        .pipe(Stream.runCollect);
      const latestThreadSequence = yield* eventStore.latestSequence({
        threadId: threadEvent.threadId,
      });

      assert.equal(storedEvents.length, 1);
      assert.equal(storedEvents[0]?.event.type, "provider-thread.updated");
      assert.deepEqual(
        projection.providerThreads.map((thread) => thread.id),
        [providerThread.id],
      );
      assert.deepEqual(
        Array.from(storedDomainEvents).map((stored) => stored.event.type),
        ["thread.created", "provider-thread.updated"],
      );
      assert.deepEqual(
        Array.from(storedDomainEvents).map((stored) => stored.sequence),
        [1, 2],
      );
      assert.deepEqual(
        Array.from(afterFirstEvent).map((stored) => stored.event.type),
        ["provider-thread.updated"],
      );
      assert.equal(latestThreadSequence, 2);
    }),
  );

  it.effect("skips a node update only when it matches the stored node", () =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      const threadId = threadEvent.threadId;
      yield* eventSink.write({ events: [threadEvent] });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const nodeId = NodeId.make(`${threadId}:approval`);
      const node: OrchestrationV2ExecutionNode = {
        id: nodeId,
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:ingest-plan"),
          title: "Plan",
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model: "test" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          branchPullRequest: null,
          activeOrderKey: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      } satisfies ProviderEventIngestor.ProviderEventIngestInput["event"];

      const first = yield* ingest(subagentUpdated);
      const repeated = yield* ingest(subagentUpdated);
      const childThread = yield* projectionStore.getThread(childThreadId);

      assert.deepEqual(
        first.map((stored) => [stored.event.type, stored.event.threadId]),
        [
          ["subagent.updated", rootEvent.threadId],
          ["thread.model-selection-updated", childThreadId],
        ],
      );
      assert.deepEqual(
        repeated.map((stored) => stored.event.type),
        ["subagent.updated"],
      );
      assert.deepEqual(childThread.modelSelection, {
        instanceId: modelSelection.instanceId,
        model: "gpt-6.1-sol",
      });

      const reportedSelection = {
        instanceId: modelSelection.instanceId,
        model: "gpt-6.1-sol",
        options: [{ id: "reasoningEffort", value: "low" }],
      };
      const reported = yield* ingest({
        ...subagentUpdated,
        subagent: { ...subagentUpdated.subagent, modelSelection: reportedSelection },
      });
      assert.deepEqual(
        reported.map((stored) => stored.event.type),
        ["subagent.updated", "thread.model-selection-updated"],
      );
      assert.deepEqual(
        (yield* projectionStore.getThread(childThreadId)).modelSelection,
        reportedSelection,
      );

      const recovered = yield* ingest(subagentUpdated);
      assert.deepEqual(
        recovered.map((stored) => stored.event.type),
        ["subagent.updated"],
      );
      assert.deepEqual(
        (yield* projectionStore.getThread(childThreadId)).modelSelection,
        reportedSelection,
      );
    }).pipe(
      // Fresh: the shared test layer has already built the ingestor this replaces.
      Effect.provide(
        Layer.fresh(
          layerFailingWrites([lockTimeout, lockTimeout], (events) =>
            events.some((event) => event.type === "thread.model-selection-updated"),
          ),
        ),
      ),
    ),
  );
});

it.effect(
  "keeps a continuation stage uninstalled under Full Stop when the root message is outside turn context",
  () => {
    const turnEndHooks = Layer.mock(ProviderEventIngestor.ProviderTurnEndHooks)({
      runEvent: () =>
        Effect.succeed({
          allowed: true,
          messages: [],
          action: "install-staged-files" as const,
        }),
    });
    const workspaceRootPromise = NodeFSP.mkdtemp(
      NodePath.join(NodeOS.tmpdir(), "t3-full-stop-continuation-"),
    );
    let stagedThreadId: ThreadId | undefined;
    let stagedRunId: RunId | undefined;
    return Effect.gen(function* () {
      const root = yield* Effect.promise(() => workspaceRootPromise);
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      if (threadEvent.type !== "thread.created") throw new Error("Expected a thread-created event");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.join(root, "src"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(root, "src", "app.ts"), "before\n");
      });
      const threadId = threadEvent.threadId;
      const rootRunId = RunId.make("run:full-stop-root");
      const continuationRunId = RunId.make("run:full-stop-continuation");
      stagedThreadId = threadId;
      stagedRunId = continuationRunId;
      const rootMessageId = MessageId.make("message:full-stop-original");
      const providerTurnId = ProviderTurnId.make("provider-turn:full-stop-continuation");
      const providerThreadId = ProviderThreadId.make("provider-thread:full-stop-continuation");
      const rootRunEventId = yield* idAllocator.allocate.event({ threadId });
      const continuationRunEventId = yield* idAllocator.allocate.event({ threadId });
      const runEvent = (
        id: RunId,
        eventId: typeof rootRunEventId,
        ordinal: number,
        userMessageId: MessageId,
        hookContinuationOfRunId?: RunId,
      ): OrchestrationV2DomainEvent => ({
        id: eventId,
        type: "run.created",
        threadId,
        occurredAt: now,
        payload: {
          id,
          threadId,
          ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId,
          userMessageId,
          rootNodeId: null,
          activeAttemptId: null,
          status: ordinal === 2 ? "running" : "completed",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
          ...(hookContinuationOfRunId === undefined ? {} : { hookContinuationOfRunId }),
        },
      });
      const originalMessageEvent: OrchestrationV2DomainEvent = {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "message.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: rootMessageId,
          threadId,
          runId: rootRunId,
          nodeId: null,
          role: "user",
          text: "Full Stop: prepare and validate in staging, then stop before installation.",
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
          createdBy: "user",
          creationSource: "web",
        },
      };
      const rootRunEvent = runEvent(rootRunId, rootRunEventId, 1, rootMessageId);
      const continuationRunEvent = runEvent(
        continuationRunId,
        continuationRunEventId,
        2,
        MessageId.make("message:full-stop-continuation"),
        rootRunId,
      );
      yield* eventSink.write({
        events: [threadEvent, rootRunEvent, continuationRunEvent, originalMessageEvent],
      });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const stage = HookStagingManager.makeHookStageSession({
        workspaceRoot: root,
        threadId,
        runId: continuationRunId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(stage);
        const staged = await HookStagingManager.stageHookFile(stage, {
          path: "src/app.ts",
          create: false,
        });
        await NodeFSP.writeFile(staged.candidatePath, "after\n");
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId,
        runId: continuationRunId,
        event: {
          type: "turn_item.updated",
          driver: CODEX_DRIVER,
          turnItem: {
            id: TurnItemId.make("turn-item:full-stop-continuation"),
            type: "assistant_message",
            threadId,
            runId: continuationRunId,
            nodeId: NodeId.make("node:full-stop-continuation"),
            providerThreadId,
            providerTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            messageId: MessageId.make("message:full-stop-continuation-output"),
            text: "Prepared the candidate.\n\n**Next steps in order**\n1. Codex: Validate.",
            attachments: [],
            streaming: false,
          },
        },
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId,
        runId: continuationRunId,
        event: {
          type: "provider_turn.updated",
          driver: CODEX_DRIVER,
          providerTurn: {
            id: providerTurnId,
            providerThreadId,
            nodeId: NodeId.make("node:full-stop-continuation"),
            runAttemptId: null,
            nativeTurnRef: null,
            ordinal: 1,
            status: "completed",
            startedAt: now,
            completedAt: now,
          },
        },
      });
      const decision = yield* ingestor.finishRootTurn!({
        threadId,
        runId: continuationRunId,
        providerTurnId,
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.isTrue(decision.allowed);
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "before\n",
      );
      assert.include(decision.messages.join("\n"), "Full Stop");
    }).pipe(
      Effect.ensuring(
        Effect.promise(async () => {
          if (stagedThreadId !== undefined && stagedRunId !== undefined)
            HookStagingManager.forgetActiveHookStageSession(stagedThreadId, stagedRunId);
          await NodeFSP.rm(await workspaceRootPromise, { recursive: true, force: true });
        }),
      ),
      Effect.provide(makeLayerTest(layerTestEventSink).pipe(Layer.provideMerge(turnEndHooks))),
    );
  },
);

it.effect(
  "installs an approved staged continuation when its original request is not Full Stop",
  () => {
    const turnEndHooks = Layer.mock(ProviderEventIngestor.ProviderTurnEndHooks)({
      runEvent: () =>
        Effect.succeed({
          allowed: true,
          messages: [],
          action: "install-staged-files" as const,
        }),
    });
    const workspaceRootPromise = NodeFSP.mkdtemp(
      NodePath.join(NodeOS.tmpdir(), "t3-full-stop-continuation-"),
    );
    let stagedThreadId: ThreadId | undefined;
    let stagedRunId: RunId | undefined;
    return Effect.gen(function* () {
      const root = yield* Effect.promise(() => workspaceRootPromise);
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      if (threadEvent.type !== "thread.created") throw new Error("Expected a thread-created event");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.join(root, "src"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(root, "src", "app.ts"), "before\n");
      });
      const threadId = threadEvent.threadId;
      const rootRunId = RunId.make("run:full-stop-root");
      const continuationRunId = RunId.make("run:full-stop-continuation");
      stagedThreadId = threadId;
      stagedRunId = continuationRunId;
      const rootMessageId = MessageId.make("message:full-stop-original");
      const providerTurnId = ProviderTurnId.make("provider-turn:full-stop-continuation");
      const providerThreadId = ProviderThreadId.make("provider-thread:full-stop-continuation");
      const rootRunEventId = yield* idAllocator.allocate.event({ threadId });
      const continuationRunEventId = yield* idAllocator.allocate.event({ threadId });
      const runEvent = (
        id: RunId,
        eventId: typeof rootRunEventId,
        ordinal: number,
        userMessageId: MessageId,
        hookContinuationOfRunId?: RunId,
      ): OrchestrationV2DomainEvent => ({
        id: eventId,
        type: "run.created",
        threadId,
        occurredAt: now,
        payload: {
          id,
          threadId,
          ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId,
          userMessageId,
          rootNodeId: null,
          activeAttemptId: null,
          status: ordinal === 2 ? "running" : "completed",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
          ...(hookContinuationOfRunId === undefined ? {} : { hookContinuationOfRunId }),
        },
      });
      const originalMessageEvent: OrchestrationV2DomainEvent = {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "message.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: rootMessageId,
          threadId,
          runId: rootRunId,
          nodeId: null,
          role: "user",
          text: "Full Send: prepare, validate and install the staged change.",
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
          createdBy: "user",
          creationSource: "web",
        },
      };
      const rootRunEvent = runEvent(rootRunId, rootRunEventId, 1, rootMessageId);
      const continuationRunEvent = runEvent(
        continuationRunId,
        continuationRunEventId,
        2,
        MessageId.make("message:full-stop-continuation"),
        rootRunId,
      );
      yield* eventSink.write({
        events: [threadEvent, rootRunEvent, continuationRunEvent, originalMessageEvent],
      });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const stage = HookStagingManager.makeHookStageSession({
        workspaceRoot: root,
        threadId,
        runId: continuationRunId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(stage);
        const staged = await HookStagingManager.stageHookFile(stage, {
          path: "src/app.ts",
          create: false,
        });
        await NodeFSP.writeFile(staged.candidatePath, "after\n");
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId,
        runId: continuationRunId,
        event: {
          type: "turn_item.updated",
          driver: CODEX_DRIVER,
          turnItem: {
            id: TurnItemId.make("turn-item:full-stop-continuation"),
            type: "assistant_message",
            threadId,
            runId: continuationRunId,
            nodeId: NodeId.make("node:full-stop-continuation"),
            providerThreadId,
            providerTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            messageId: MessageId.make("message:full-stop-continuation-output"),
            text: "Prepared the candidate.\n\n**Next steps in order**\n1. Codex: Validate.",
            attachments: [],
            streaming: false,
          },
        },
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId,
        runId: continuationRunId,
        event: {
          type: "provider_turn.updated",
          driver: CODEX_DRIVER,
          providerTurn: {
            id: providerTurnId,
            providerThreadId,
            nodeId: NodeId.make("node:full-stop-continuation"),
            runAttemptId: null,
            nativeTurnRef: null,
            ordinal: 1,
            status: "completed",
            startedAt: now,
            completedAt: now,
          },
        },
      });
      const decision = yield* ingestor.finishRootTurn!({
        threadId,
        runId: continuationRunId,
        providerTurnId,
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.isTrue(decision.allowed);
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "after\n",
      );
    }).pipe(
      Effect.ensuring(
        Effect.promise(async () => {
          if (stagedThreadId !== undefined && stagedRunId !== undefined)
            HookStagingManager.forgetActiveHookStageSession(stagedThreadId, stagedRunId);
          await NodeFSP.rm(await workspaceRootPromise, { recursive: true, force: true });
        }),
      ),
      Effect.provide(makeLayerTest(layerTestEventSink).pipe(Layer.provideMerge(turnEndHooks))),
    );
  },
);

it.effect(
  "installs only on request and accepts ordinary completion without a stage session",
  () => {
    const calls: Array<{ event: string; payload: unknown }> = [];
    let turnEndCalls = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    let gate:
      | {
          entered: Deferred.Deferred<void>;
          release: Deferred.Deferred<void>;
          expected: number;
          count: number;
        }
      | undefined;
    const turnEndHooks = Layer.mock(ProviderEventIngestor.ProviderTurnEndHooks)({
      runEvent: (input) =>
        Effect.gen(function* () {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          if (gate !== undefined) {
            gate.count += 1;
            if (gate.count === gate.expected) yield* Deferred.succeed(gate.entered, undefined);
            yield* Deferred.await(gate.release);
          }
          inFlight -= 1;
        }).pipe(
          Effect.andThen(
            Effect.sync(() => {
              calls.push({ event: input.event, payload: input.payload });
              turnEndCalls += 1;
              if (
                typeof input.payload === "object" &&
                input.payload !== null &&
                Reflect.get(input.payload, "finalText")?.includes("What should the hook do?")
              )
                return {
                  allowed: true,
                  messages: [],
                  action: "install-staged-files" as const,
                  continueWork: true,
                };
              return turnEndCalls === 1
                ? {
                    allowed: true,
                    messages: [],
                    action: "install-staged-files" as const,
                    continueWork: true,
                  }
                : turnEndCalls === 4
                  ? { allowed: true, messages: [], action: "install-staged-files" as const }
                  : turnEndCalls === 3 || turnEndCalls === 5 || turnEndCalls === 8
                    ? { allowed: false, messages: ["Blocked by safeguard"] }
                    : { allowed: true, messages: [] };
            }),
          ),
        ),
    });
    const workspaceRootPromise = NodeFSP.mkdtemp(
      NodePath.join(NodeOS.tmpdir(), "t3-turn-end-hook-"),
    );
    const workspaceRoot = Effect.promise(() => workspaceRootPromise);
    return Effect.gen(function* () {
      const root = yield* workspaceRoot;
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.join(root, "src"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(root, "src", "app.ts"), "before\n");
      });
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadEvent = yield* threadCreatedEvent(now);
      if (threadEvent.type !== "thread.created") throw new Error("Expected a thread-created event");
      const worktreeEvent: Extract<OrchestrationV2DomainEvent, { type: "thread.created" }> = {
        ...threadEvent,
        payload: { ...threadEvent.payload, worktreePath: root },
      };
      yield* eventSink.write({ events: [worktreeEvent] });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
      });
      const hookRunId = RunId.make("run:turn-end-hook");
      const providerTurnId = ProviderTurnId.make("provider-turn:turn-end-hook");
      const providerThreadId = ProviderThreadId.make("provider-thread:turn-end-hook");
      const stage = HookStagingManager.makeHookStageSession({
        workspaceRoot: root,
        threadId: threadEvent.threadId,
        runId: hookRunId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(stage);
        const staged = await HookStagingManager.stageHookFile(stage, {
          path: "src/app.ts",
          create: false,
        });
        await NodeFSP.writeFile(staged.candidatePath, "after\n");
      });
      const finalText =
        "## What happened\n\nWork is underway.\n\n**Next steps in order**\n1. Codex: Continue.";
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        runId: hookRunId,
        event: {
          type: "turn_item.updated",
          driver: CODEX_DRIVER,
          turnItem: {
            id: TurnItemId.make("turn-item:turn-end-progress"),
            type: "assistant_message",
            threadId: threadEvent.threadId,
            runId: hookRunId,
            nodeId: NodeId.make("node:turn-end-progress"),
            providerThreadId,
            providerTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            messageId: MessageId.make("message:turn-end-progress"),
            text: "I am checking the change.",
            attachments: [],
            streaming: false,
          },
        },
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        runId: hookRunId,
        event: {
          type: "turn_item.updated",
          driver: CODEX_DRIVER,
          turnItem: {
            id: TurnItemId.make("turn-item:turn-end-hook"),
            type: "assistant_message",
            threadId: threadEvent.threadId,
            runId: hookRunId,
            nodeId: NodeId.make("node:turn-end-hook"),
            providerThreadId,
            providerTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            messageId: MessageId.make("message:turn-end-hook"),
            text: finalText,
            attachments: [],
            streaming: false,
          },
        },
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        runId: hookRunId,
        event: {
          type: "provider_turn.updated",
          driver: CODEX_DRIVER,
          providerTurn: {
            id: providerTurnId,
            providerThreadId,
            nodeId: NodeId.make("node:turn-end-hook"),
            runAttemptId: null,
            nativeTurnRef: null,
            ordinal: 1,
            status: "completed",
            startedAt: now,
            completedAt: now,
          },
        },
      });
      assert.isEmpty(calls);
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "before\n",
      );
      const decision = yield* ingestor.finishRootTurn!({
        threadId: threadEvent.threadId,
        runId: hookRunId,
        providerTurnId,
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.isTrue(decision.allowed);
      assert.isTrue(decision.continueWork);
      assert.equal(decision.stageWorkspaceRoot, root);
      assert.lengthOf(calls, 1);
      assert.equal(calls[0]?.event, "turn_end");
      assert.deepEqual(calls[0]?.payload, {
        threadId: threadEvent.threadId,
        runId: hookRunId,
        providerTurnId,
        finalText,
        firstNextStepOwner: "codex",
        unfinishedWork: true,
      });
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "before\n",
      );
      yield* Effect.promise(() => HookStagingManager.installHookStage(stage));
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "after\n",
      );
      HookStagingManager.forgetActiveHookStageSession(threadEvent.threadId, hookRunId);
      const ordinaryCompletion = yield* ingestor.finishRootTurn!({
        threadId: threadEvent.threadId,
        runId: hookRunId,
        providerTurnId: ProviderTurnId.make("provider-turn:ordinary-completion"),
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.isTrue(ordinaryCompletion.allowed);
      assert.lengthOf(calls, 2);
      const blockedInput = {
        threadId: threadEvent.threadId,
        runId: hookRunId,
        providerTurnId: ProviderTurnId.make("provider-turn:blocked-replay"),
        driver: CODEX_DRIVER,
        status: "completed" as const,
      };
      const blocked = yield* ingestor.finishRootTurn!(blockedInput);
      const replayed = yield* ingestor.finishRootTurn!(blockedInput);
      assert.deepEqual(blocked, { allowed: false, messages: ["Blocked by safeguard"] });
      assert.deepEqual(replayed, blocked);
      assert.lengthOf(calls, 3);
      const conflictRunId = RunId.make("run:turn-end-conflict");
      const conflictStage = HookStagingManager.makeHookStageSession({
        workspaceRoot: root,
        threadId: threadEvent.threadId,
        runId: conflictRunId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(conflictStage);
        const staged = await HookStagingManager.stageHookFile(conflictStage, {
          path: "src/app.ts",
          create: false,
        });
        await NodeFSP.writeFile(staged.candidatePath, "candidate\n");
        await NodeFSP.writeFile(NodePath.join(root, "src", "app.ts"), "newer external edit\n");
      });
      const conflictOriginalMessageId = MessageId.make("message:turn-end-conflict-original");
      yield* eventSink.write({
        events: [
          {
            id: yield* idAllocator.allocate.event({ threadId: threadEvent.threadId }),
            type: "run.created",
            threadId: threadEvent.threadId,
            occurredAt: now,
            payload: {
              id: conflictRunId,
              threadId: threadEvent.threadId,
              ordinal: 20,
              providerInstanceId: modelSelection.instanceId,
              modelSelection,
              providerThreadId,
              userMessageId: conflictOriginalMessageId,
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              requestedAt: now,
              startedAt: now,
              completedAt: now,
              checkpointId: null,
              contextHandoffId: null,
            },
          },
          {
            id: yield* idAllocator.allocate.event({ threadId: threadEvent.threadId }),
            type: "message.updated",
            threadId: threadEvent.threadId,
            occurredAt: now,
            payload: {
              id: conflictOriginalMessageId,
              threadId: threadEvent.threadId,
              runId: conflictRunId,
              nodeId: null,
              role: "user",
              text: "Please implement this change.",
              attachments: [],
              streaming: false,
              createdAt: now,
              updatedAt: now,
              createdBy: "user",
              creationSource: "web",
            },
          },
        ],
      });
      const conflictInput = {
        threadId: threadEvent.threadId,
        runId: conflictRunId,
        providerTurnId: ProviderTurnId.make("provider-turn:install-conflict"),
        driver: CODEX_DRIVER,
        status: "completed" as const,
      };
      const conflict = yield* ingestor.finishRootTurn!(conflictInput);
      assert.isFalse(conflict.allowed);
      assert.include(conflict.messages[0], "original changed after staging");
      assert.deepEqual(yield* ingestor.finishRootTurn!(conflictInput), conflict);
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "newer external edit\n",
      );
      const concurrentInput = {
        threadId: threadEvent.threadId,
        runId: hookRunId,
        providerTurnId: ProviderTurnId.make("provider-turn:simultaneous-completion"),
        driver: CODEX_DRIVER,
        status: "completed" as const,
      };
      peakInFlight = 0;
      gate = {
        entered: yield* Deferred.make<void>(),
        release: yield* Deferred.make<void>(),
        expected: 1,
        count: 0,
      };
      const simultaneousFiber = yield* Effect.all(
        [ingestor.finishRootTurn!(concurrentInput), ingestor.finishRootTurn!(concurrentInput)],
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* Deferred.await(gate.entered);
      yield* Deferred.succeed(gate.release, undefined);
      const simultaneous = yield* Fiber.join(simultaneousFiber);
      gate = undefined;
      assert.deepEqual(simultaneous, [
        { allowed: false, messages: ["Blocked by safeguard"] },
        { allowed: false, messages: ["Blocked by safeguard"] },
      ]);
      assert.lengthOf(calls, 5);
      assert.equal(peakInFlight, 1);
      peakInFlight = 0;
      gate = {
        entered: yield* Deferred.make<void>(),
        release: yield* Deferred.make<void>(),
        expected: 2,
        count: 0,
      };
      const parallelFiber = yield* Effect.all(
        [
          ingestor.finishRootTurn!({
            ...concurrentInput,
            providerTurnId: ProviderTurnId.make("provider-turn:parallel-a"),
          }),
          ingestor.finishRootTurn!({
            ...concurrentInput,
            providerTurnId: ProviderTurnId.make("provider-turn:parallel-b"),
          }),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* Deferred.await(gate.entered);
      yield* Deferred.succeed(gate.release, undefined);
      yield* Fiber.join(parallelFiber);
      gate = undefined;
      assert.equal(peakInFlight, 2);
      const firstCollision = yield* ingestor.finishRootTurn!({
        ...concurrentInput,
        runId: RunId.make("collision:a"),
        providerTurnId: ProviderTurnId.make("b"),
      });
      const secondCollision = yield* ingestor.finishRootTurn!({
        ...concurrentInput,
        runId: RunId.make("collision"),
        providerTurnId: ProviderTurnId.make("a:b"),
      });
      assert.isFalse(firstCollision.allowed);
      assert.isTrue(secondCollision.allowed);
      const questionRunId = RunId.make("run:turn-end-user-question");
      const questionTurnId = ProviderTurnId.make("provider-turn:user-question");
      const questionStage = HookStagingManager.makeHookStageSession({
        workspaceRoot: root,
        threadId: threadEvent.threadId,
        runId: questionRunId,
      });
      yield* Effect.promise(async () => {
        await HookStagingManager.prepareHookStage(questionStage);
        await HookStagingManager.stageHookFile(questionStage, {
          path: "src/app.ts",
          create: false,
        });
        await HookStagingManager.writeHookStagedFile(questionStage, {
          path: "src/app.ts",
          contents: "must not install\n",
        });
      });
      yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        runId: questionRunId,
        event: {
          type: "turn_item.updated",
          driver: CODEX_DRIVER,
          turnItem: {
            id: TurnItemId.make("turn-item:user-question"),
            type: "assistant_message",
            threadId: threadEvent.threadId,
            runId: questionRunId,
            nodeId: NodeId.make("node:user-question"),
            providerThreadId,
            providerTurnId: questionTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            messageId: MessageId.make("message:user-question"),
            text: "What should the hook do?\n\n**Next steps in order**\n1. Codex: Draft it after you answer.",
            attachments: [],
            streaming: false,
          },
        },
      });
      const needsUser = yield* ingestor.finishRootTurn!({
        threadId: threadEvent.threadId,
        runId: questionRunId,
        providerTurnId: questionTurnId,
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.deepEqual(needsUser, { allowed: true, messages: [] });
      assert.equal(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, "src", "app.ts"), "utf8")),
        "newer external edit\n",
      );
    }).pipe(
      Effect.ensuring(
        Effect.promise(async () =>
          NodeFSP.rm(await workspaceRootPromise, { recursive: true, force: true }),
        ),
      ),
      Effect.provide(makeLayerTest(layerTestEventSink).pipe(Layer.provideMerge(turnEndHooks))),
    );
  },
);

const ingestCompletedProviderTurn = (
  guard: Pick<
    Parameters<ProviderEventIngestor.ProviderEventIngestorV2Shape["ingestNormalized"]>[0],
    "writeIfRunCurrent" | "writeIfProviderThreadOwner"
  >,
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const eventSink = yield* EventSink.EventSinkV2;
    const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const threadEvent = yield* threadCreatedEvent(now);
    yield* eventSink.write({ events: [threadEvent] });
    const providerTurnId = ProviderTurnId.make("provider-turn:locked");
    const exit = yield* ingestor
      .ingestNormalized({
        providerSessionId: yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId: threadEvent.threadId,
        }),
        providerInstanceId: modelSelection.instanceId,
        threadId: threadEvent.threadId,
        event: {
          type: "provider_turn.updated",
          driver: CODEX_DRIVER,
          providerTurn: {
            id: providerTurnId,
            providerThreadId: ProviderThreadId.make("provider-thread:locked"),
            nodeId: NodeId.make("node:locked-turn"),
            runAttemptId: null,
            nativeTurnRef: null,
            ordinal: 1,
            status: "completed",
            startedAt: now,
            completedAt: now,
          },
        },
        ...guard,
      })
      .pipe(Effect.exit);
    const projection = yield* projectionStore.getThreadProjection(threadEvent.threadId);
    return { exit, providerTurnId, persisted: projection.providerTurns.map((turn) => turn.id) };
  });

// Neither guard matches a stored run, so a guarded write correctly commits nothing.
const runId = RunId.make("run:locked");
const activeAttemptId = RunAttemptId.make("attempt:locked");
it.effect.each([
  { route: "write", guard: {} },
  {
    route: "writeIfRunCurrent",
    guard: { writeIfRunCurrent: { runId, activeAttemptId, expectedStatus: "running" } },
  },
  {
    route: "writeIfProviderThreadOwner",
    guard: {
      writeIfProviderThreadOwner: {
        providerThreadId: ProviderThreadId.make("provider-thread:locked"),
        runId,
        activeAttemptId,
        expectedLastRunOrdinal: 1,
      },
    },
  },
] as const)("a provider event $route outlasts a brief database lock", ({ route, guard }) =>
  Effect.gen(function* () {
    const { exit, providerTurnId, persisted } = yield* ingestCompletedProviderTurn(guard);
    assert.isTrue(Exit.isSuccess(exit));
    assert.deepEqual(persisted, route === "write" ? [providerTurnId] : []);
  }).pipe(Effect.provide(layerFailingWrites([lockTimeout, lockTimeout]))),
);

// The write after the queued errors would succeed, so failing proves the retries stopped.
it.effect.each([
  { failure: "stays locked", errors: [lockTimeout, lockTimeout, lockTimeout] },
  { failure: "fails for another reason", errors: [constraintFailure] },
])("fails a provider event write that $failure", ({ errors }) =>
  Effect.gen(function* () {
    const { exit, persisted } = yield* ingestCompletedProviderTurn({});
    assert.instanceOf(
      Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
      ProviderEventIngestor.ProviderEventPublishError,
    );
    assert.isEmpty(persisted);
  }).pipe(Effect.provide(layerFailingWrites(errors))),
);

it.effect(
  "thread routing supplies trusted status and suppresses WAIT continuation even from older hooks",
  () => {
    const threadId = "routing-current" as ThreadId;
    const targetId = "routing-target" as ThreadId;
    const runId = RunId.make("routing-run");
    const providerTurnId = ProviderTurnId.make("routing-turn");
    const finalText =
      "**What happened**\n- Codex: done.\n\n**Next steps in order**\n1. Codex: WAIT on <t3-thread://v2/local/routing-target> to finish.";
    let payload: unknown;
    const dependencies = Layer.mergeAll(
      Layer.mock(EventSink.EventSinkV2)({}),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      IdAllocator.layer,
      Layer.mock(ThreadCommandExecutor.ThreadCommandExecutor)({}),
      Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        getTurnStartContext: () =>
          Effect.succeed({
            thread: { projectId: "routing-project" },
            runs: [],
            messages: [],
            turnItems: [{ type: "assistant_message", providerTurnId, ordinal: 0, text: finalText }],
          } as never),
        getThreadShell: (id) => {
          assert.equal(id, targetId);
          return Effect.succeed({
            status: "running",
            activeRunId: "target-real-run",
            pendingRuntimeRequest: null,
          } as never);
        },
      }),
      Layer.succeed(ProviderEventIngestor.ProviderTurnEndHooks, {
        environmentId: "local",
        runEvent: (input) => {
          payload = input.payload;
          return Effect.succeed({
            allowed: true,
            messages: ["older hook requests continuation"],
            continueWork: true,
          });
        },
      }),
    );
    return Effect.gen(function* () {
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const decision = yield* ingestor.finishRootTurn!({
        threadId,
        runId,
        providerTurnId,
        driver: CODEX_DRIVER,
        status: "completed",
      });
      assert.isTrue(decision.allowed);
      assert.isUndefined(decision.continueWork);
      assert.deepEqual(payload, {
        threadId,
        runId,
        providerTurnId,
        finalText,
        firstNextStepOwner: "codex",
        unfinishedWork: false,
        handoffThreadStateVersion: 1,
        handoffThreads: [
          {
            reference: "t3-thread://v2/local/routing-target",
            threadId: targetId,
            available: true,
            status: "running",
            activeRunId: "target-real-run",
            stopRequested: false,
            needsUser: false,
          },
        ],
      });
    }).pipe(Effect.provide(ProviderEventIngestor.layer.pipe(Layer.provide(dependencies))));
  },
);
