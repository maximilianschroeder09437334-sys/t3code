// Slice B WP2 + WP3 (plan-b-r6 §3-§6, §9): the bounded synchronous takeover, its one-transaction
// commit, guard G, the forward effect, durable obligations and the live reconciler, against the
// real EventSink, projections, outbox and effect worker. `[F]` assertions are red on cc15112571
// through the baseline adapter below; `[G]` pass on both; `[N]` run on the branch.
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as References from "effect/References";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as DelegatedTaskQuestionReactor from "./DelegatedTaskQuestionReactor.ts";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";
import * as ProviderRuntimeRecovery from "./ProviderRuntimeRecoveryService.ts";
import * as ProviderTurnStartServiceTestkit from "../../testkit/ProviderTurnStartFixtures.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as DispatchHold from "./DispatchHold.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointScopeId,
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { UserInputAttachments } from "@t3tools/contracts/providerPolicy";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { isOrchestratorMcpThreadSendRefused } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { classifyHomeNotification } from "@t3tools/shared/homeNotificationRules";
import { pullRequestWatchTaskId } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import { agentSelectionMatchesRun } from "./AgentModelPolicy.ts";
import { contextNoticeSteerMessageId } from "./ContextRollover.ts";
import { omitIdleSubagentShells } from "./ShellStream.ts";
import { userFacingDispatchErrorMessage } from "./UserFacingErrors.ts";
import { makeTestRoot } from "../../testkit/testRoot.ts";

const testRoot = makeTestRoot("takeover");

const layerPlatformTest = Layer.merge(
  Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer),
  Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
    resolveLink: () => Effect.die("unused title link"),
  }),
);
const layerServerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-orchestration-v2-thread-takeover-",
});
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const driver = ProviderDriverKind.make("codex");
/** A test that starts a real provider turn sets `open`; any other session open dies. */
const TestSession = Context.Reference<
  ProviderAdapter.ProviderAdapter["Service"]["openSession"] | undefined
>("test/TakeoverSession", { defaultValue: () => undefined });
const FixtureThreads = Context.Reference<ReadonlyArray<ThreadId> | undefined>(
  "test/TakeoverFixture",
  { defaultValue: () => undefined },
);

const providerInstance = {
  instanceId: modelSelection.instanceId,
  driverKind: driver,
  continuationIdentity: { driverKind: driver, continuationKey: "codex:test" },
  displayName: "Codex test",
  enabled: true,
  snapshot: { getSnapshot: Effect.succeed({}) } as unknown as ProviderInstance["snapshot"],
  orchestrationAdapter: {
    instanceId: modelSelection.instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (input) =>
      Effect.flatMap(
        TestSession,
        (open) => open?.(input) ?? Effect.die("sessions are not used by takeover tests"),
      ),
  } as ProviderAdapter.ProviderAdapter["Service"],
  textGeneration: {} as ProviderInstance["textGeneration"],
} satisfies ProviderInstance;

/** Declared by its key, as the probe below is; off unless a test asks, so takeovers stay explicit. */
type AutoTakeover = {
  readonly enabled: boolean;
  readonly attempts: number;
  readonly retrySpacingMs: number;
  readonly seedBatchSize?: number;
};
const autoTakeoverOff: AutoTakeover = { enabled: false, attempts: 1, retrySpacingMs: 0 };
const AutoTakeoverSettings = Context.Reference<AutoTakeover>(
  "t3/orchestration-v2/AutoTakeoverSettings",
  { defaultValue: () => autoTakeoverOff },
);

/** Background hand-offs (the continuation worker) as the story runner tracks them: lets a test wait for them. */
class TestQuiescence extends Context.Service<TestQuiescence, Quiescence.QuiescenceController>()(
  "t3/orchestration-v2/ThreadTakeover.integration.test/TestQuiescence",
) {}
const layerQuiescence = Layer.unwrap(
  Effect.sync(() => {
    const controller = Quiescence.makeController();
    return Layer.mergeAll(
      Layer.succeed(Quiescence.Quiescence, controller.tracker),
      Layer.succeed(TestQuiescence, controller),
    );
  }),
);

/** The server's layers over `persistence`: one in-memory database per test file, or a file. */
const makeLayerTest = <ROut, E, R>(
  persistence: Layer.Layer<ROut, E, R>,
  autoTakeover: AutoTakeover = autoTakeoverOff,
  settings: Parameters<typeof ServerSettings.layerTest>[0] = {},
) =>
  Layer.mergeAll(
    RuntimeLayer.layer,
    RuntimeLayer.layerEventSink,
    // The orchestrator's own executor (layers are shared by reference), so held locks are real.
    ThreadCommandExecutor.layer,
    DispatchHold.layer,
    EffectOutbox.layer,
    ProjectionStore.layer,
  ).pipe(
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provide(
      Layer.mock(WorkspacePaths.WorkspacePaths)({
        normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
      }),
    ),
    Layer.provide(ProviderTurnStartServiceTestkit.layer),
    Layer.provide(
      Layer.succeed(ProjectEnrichmentService.ProjectEnrichmentService, {
        peek: () =>
          Effect.succeed({
            repositoryIdentity: null,
            faviconPath: null,
            repositoryIdentityResolved: false,
          }),
        request: () => Effect.void,
        readRepositoryIdentity: () => Effect.succeed(null),
        getAvailable: () =>
          Effect.succeed({
            repositoryIdentity: null,
            faviconPath: null,
            repositoryIdentityResolved: false,
          }),
        invalidate: () => Effect.void,
        refreshRepositoryIdentity: () => Effect.void,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(McpSessionRegistryTestkit.layer),
    Layer.provide(McpProviderSessions.layer),
    Layer.provideMerge(persistence),
    Layer.provide(
      CheckpointStore.layer.pipe(
        Layer.provide(VcsDriverRegistry.layer),
        Layer.provide(VcsProcess.layer),
        Layer.provide(layerServerConfig),
        Layer.provide(layerPlatformTest),
      ),
    ),
    Layer.provide(layerServerConfig),
    Layer.provide(ServerSettings.layerTest(settings)),
    Layer.provide(ModelManifest.layerTest),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) =>
          Effect.succeed(instanceId === providerInstance.instanceId ? providerInstance : undefined),
        listInstances: Effect.succeed([providerInstance]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(layerPlatformTest),
    Layer.provideMerge(Layer.succeed(AutoTakeoverSettings, autoTakeover)),
    Layer.provideMerge(layerQuiescence),
  );
const layerTest = makeLayerTest(SqlitePersistence.layerMemory);

type Thread = OrchestrationV2AppThread & {
  readonly ownership?: { readonly ownerThreadId: ThreadId; readonly anchorTaskId: NodeId };
  readonly continuedBy?: {
    readonly threadId: ThreadId;
    readonly transferId: string;
    readonly attempt: number;
    readonly state: string;
    readonly deadlineAt: DateTime.Utc;
  };
};
type Task = OrchestrationV2Subagent;
type TakeoverOutcome =
  | {
      readonly ok: true;
      readonly result: {
        readonly transferId: string;
        readonly alreadyDeliveredToPredecessor: number;
        readonly migrated: ReadonlyArray<{
          readonly childThreadId: ThreadId;
          readonly taskId: NodeId;
        }>;
      };
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** A sidebar thread with a running provider turn, as a working agent's thread is. */
const seedThread = (input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly launchedBy?: ThreadId;
  /** Launched with `successorOf` this thread. */
  readonly succeeds?: ThreadId;
  readonly createProject?: boolean;
  /** Runs after the thread exists and before its run starts (a launch with `successorOf` needs P's lock to fold it). */
  readonly afterCreate?: Effect.Effect<void, never, ThreadCommandExecutor.ThreadCommandExecutor>;
}) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    if (input.createProject === true) {
      const projects = yield* ProjectService.ProjectService;
      const workspaceRoot = `${testRoot}/${input.projectId}`;
      yield* withFileSystem((fs) => fs.makeDirectory(workspaceRoot, { recursive: true })).pipe(
        Effect.orDie,
      );
      yield* projects.create({
        commandId: CommandId.make(`seed-project:${input.projectId}`),
        projectId: input.projectId,
        title: "Takeover",
        workspaceRoot,
      });
    }
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: input.launchedBy === undefined ? "user" : "agent",
      creationSource: input.launchedBy === undefined ? "web" : "mcp",
      commandId: CommandId.make(`seed-create:${input.threadId}`),
      threadId: input.threadId,
      projectId: input.projectId,
      title: `Thread ${input.threadId}`,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      ...(input.launchedBy === undefined
        ? {}
        : {
            launchedBy: {
              threadId: input.launchedBy,
              commandId: CommandId.make(`launch:${input.threadId}`),
              at: now,
            },
          }),
      ...(input.succeeds === undefined
        ? {}
        : {
            succeeds: {
              threadId: input.succeeds,
              commandId: CommandId.make(`launch:${input.threadId}`),
              at: now,
            },
          }),
    } as never);
    if (input.afterCreate !== undefined) yield* input.afterCreate;
    const providerThreadId = ProviderThreadId.make(`provider:${input.threadId}`);
    const runId = RunId.make(`run:${input.threadId}`);
    const rootNodeId = NodeId.make(`root:${input.threadId}`);
    yield* sink.write({
      events: [
        {
          id: EventId.make(`seed-provider-thread:${input.threadId}`),
          type: "provider-thread.updated",
          threadId: input.threadId,
          driver,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            id: providerThreadId,
            driver,
            providerInstanceId: modelSelection.instanceId,
            providerSessionId: null,
            appThreadId: input.threadId,
            ownerNodeId: rootNodeId,
            nativeThreadRef: { driver, nativeId: `native:${input.threadId}`, strength: "strong" },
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
          id: EventId.make(`seed-run:${input.threadId}`),
          type: "run.updated",
          threadId: input.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            id: runId,
            threadId: input.threadId,
            ordinal: 1,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            providerThreadId,
            userMessageId: MessageId.make(`seed-message:${input.threadId}`),
            rootNodeId,
            activeAttemptId: null,
            status: "running",
            requestedAt: now,
            startedAt: now,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
            delegatedCompletion: { disposition: "open", nextGeneration: 1, delivery: null },
          },
        },
        {
          id: EventId.make(`seed-root:${input.threadId}`),
          type: "node.updated",
          threadId: input.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            id: rootNodeId,
            threadId: input.threadId,
            runId,
            parentNodeId: null,
            rootNodeId,
            kind: "root_turn",
            status: "running",
            countsForRun: true,
            providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            runtimeRequestId: null,
            checkpointScopeId: null,
            startedAt: now,
            completedAt: null,
          },
        },
      ],
    });
    return { runId, rootNodeId };
  });

/** P with a running turn, its app-owned child C, and S launched by P with its own running turn. */
const setup = (
  name: string,
  options: {
    readonly completionWake?: "always" | "settled_only";
    readonly successors?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projectId = ProjectId.make(`${name}-project`);
    const predecessor = ThreadId.make(`${name}-p`);
    const parent = yield* seedThread({ threadId: predecessor, projectId, createProject: true });
    const successors: Array<ThreadId> = [];
    for (let index = 0; index < (options.successors ?? 1); index++) {
      const id = ThreadId.make(`${name}-s${index === 0 ? "" : index + 1}`);
      yield* seedThread({ threadId: id, projectId, launchedBy: predecessor });
      successors.push(id);
    }
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      createdBy: "agent",
      creationSource: "mcp",
      commandId: CommandId.make(`${name}-delegate`),
      parentThreadId: predecessor,
      parentRunId: parent.runId,
      parentNodeId: parent.rootNodeId,
      task: "Investigate the migration.",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: options.completionWake ?? "always",
    });
    const task = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
      (candidate) => candidate.runId === parent.runId && candidate.childThreadId !== null,
    )!;
    return {
      predecessor,
      successor: successors[0]!,
      successors,
      child: task.childThreadId!,
      taskId: task.id,
      predecessorRunId: parent.runId,
    };
  });

/** False on cc15112571, which has no takeover: `[N]` tests stop there instead of waiting. */
const hasTakeover = Effect.map(
  Orchestrator.OrchestratorV2,
  (orchestrator) =>
    (orchestrator as { readonly takeoverThread?: unknown }).takeoverThread !== undefined,
);
const requireTakeover = Effect.flatMap(hasTakeover, (available) =>
  available ? Effect.void : Effect.sync(() => assert.fail("[N]: this build has no takeover")),
);

/** The baseline adapter (plan §9): .23 has no takeover, so S settles P as t3_thread_organize does. */
const takeover = (predecessorThreadId: ThreadId, successorThreadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const takeoverThread = (orchestrator as { readonly takeoverThread?: unknown })
      .takeoverThread as
      | ((input: {
          readonly predecessorThreadId: ThreadId;
          readonly successorThreadId: ThreadId;
        }) => Effect.Effect<TakeoverOutcome, Orchestrator.OrchestratorV2Error>)
      | undefined;
    if (takeoverThread === undefined) {
      yield* orchestrator
        .dispatch({
          type: "thread.settle",
          commandId: CommandId.make(`baseline-settle:${predecessorThreadId}:${successorThreadId}`),
          threadId: predecessorThreadId,
        })
        .pipe(Effect.ignore);
      return { ok: false, code: "baseline", message: "no takeover on .23" } as TakeoverOutcome;
    }
    return yield* takeoverThread({ predecessorThreadId, successorThreadId });
  });

const thread = (threadId: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.getThreadProjection(threadId),
  ).pipe(Effect.map((projection) => projection.thread as Thread));
const ownerOf = (child: Thread) => child.ownership?.ownerThreadId ?? child.lineage.parentThreadId;

/**
 * `recorded(X, a)` (§9): X has a task for C whose result is attempt a or a later run of C. A task
 * without `resultRunId` (.23) is the one run a's `delegatedTaskId` (or C's origin task) names.
 */
const recordedTask = (holder: ThreadId, child: ThreadId, runId: RunId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const childProjection = yield* orchestrator.getThreadProjection(child);
    const run = childProjection.runs.find((candidate) => candidate.id === runId)!;
    const ordinal = (id: RunId) =>
      childProjection.runs.find((candidate) => candidate.id === id)?.ordinal ?? -1;
    const forkedFrom = childProjection.thread.forkedFrom;
    const boundTaskId =
      run.delegatedTaskId ?? (forkedFrom?.type === "node" ? forkedFrom.nodeId : undefined);
    // A thread that took its child back keeps the first move's closed row beside the current one.
    const rows = (yield* orchestrator.getThreadProjection(holder)).subagents.toSorted(
      (a, b) => Number(a.transferredTo !== undefined) - Number(b.transferredTo !== undefined),
    );
    return rows.find((task: Task) => {
      if (task.childThreadId !== child || task.result === null) return false;
      return task.resultRunId !== undefined
        ? ordinal(task.resultRunId) >= run.ordinal
        : task.id === boundTaskId && task.transferredTo === undefined;
    }) as Task | undefined;
  });
const notifiable = (task: Task | undefined) =>
  task !== undefined &&
  ["pending", "claimed", "delivered", "acknowledged"].includes(
    task.completionDelivery?.state ?? "",
  );

/**
 * Ends C's current run as the provider would and waits until some thread records its result, so
 * a build that records it on the predecessor fails on the caller's assertion rather than here.
 * With `snapshot`, the terminal write is built from that earlier copy of the run, as the run
 * executor builds it from its turn-start snapshot (without `delegatedCompletion`).
 */
const finishChild = (
  child: ThreadId,
  status: "completed" | "failed" = "completed",
  snapshot?: OrchestrationV2Run,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const latest = (yield* orchestrator.getThreadProjection(child)).runs.toSorted(
      (a, b) => b.ordinal - a.ordinal,
    )[0]!;
    const { delegatedCompletion: _delegatedCompletion, ...stale } = snapshot ?? latest;
    const run = snapshot === undefined ? latest : stale;
    const afterSequence = yield* sink.latestSequence();
    const settled = yield* sink.stream({ afterSequence, eventType: "subagent.updated" }).pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "subagent.updated" &&
          stored.event.payload.childThreadId === child &&
          stored.event.payload.result !== null &&
          stored.event.payload.transferredTo === undefined,
      ),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
    yield* sink.write({
      events: [
        {
          id: EventId.make(`finish:${run.id}:${status}`),
          type: "run.updated",
          threadId: child,
          runId: run.id,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: { ...run, status, completedAt: now },
        },
      ],
    });
    // Bounded in real time: a build that records the result nowhere fails on the caller's assertion.
    yield* TestClock.withLive(Fiber.join(settled).pipe(Effect.timeoutOption("5 seconds")));
    return run.id;
  });

/** Holds thread locks in `order` until released, as a competing command would. */
const holdLocks = (order: ReadonlyArray<ThreadId>, options: { readonly deletion?: boolean } = {}) =>
  Effect.gen(function* () {
    const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
    const acquired = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const body = order.reduceRight<Effect.Effect<void>>(
      (inner, id) => executor.withLock(id, inner),
      Deferred.succeed(acquired, undefined).pipe(Effect.andThen(Deferred.await(release))),
    );
    const fiber = yield* Effect.forkChild(
      options.deletion === true ? executor.withDeletionLock(body) : body,
    );
    yield* Deferred.await(acquired);
    return Deferred.succeed(release, undefined).pipe(Effect.andThen(Fiber.join(fiber)));
  });

/** The takeover's debug milestones: each try-lock miss (by thread) and each joining call. */
const takeoverProbe = Effect.gen(function* () {
  const misses: Array<string> = [];
  const missed = yield* Deferred.make<void>();
  const joined = yield* Deferred.make<void>();
  const logger = Logger.make(({ message }) => {
    const parts = Array.isArray(message) ? message : [message];
    if (parts[0] === "Takeover try-lock missed") {
      misses.push(String(parts[1]));
      Deferred.doneUnsafe(missed, Effect.void);
    }
    if (parts[0] === "Takeover joined a running attempt") Deferred.doneUnsafe(joined, Effect.void);
  });
  const observe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
    );
  return { misses, missed, joined, observe };
});

/** Started before the call: completes once the predecessor records an `attempting` takeover. */
const attemptBegun = (predecessor: ThreadId) =>
  Effect.gen(function* () {
    // The baseline settles synchronously and records no attempt.
    if (!(yield* hasTakeover)) return yield* Effect.forkChild(Effect.void);
    const sink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* sink.latestSequence();
    return yield* sink.stream({ afterSequence, eventType: "thread.metadata-updated" }).pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "thread.metadata-updated" &&
          stored.event.threadId === predecessor &&
          (stored.event.payload as Thread).continuedBy?.state === "attempting",
      ),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
  });

/** The browser-tab copies queued for a successor, by effect id. */
const previewCloneEffects = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly effect_id: string }>`
      SELECT effect_id FROM orchestration_v2_effect_outbox
      WHERE effect_type = 'preview.clone' AND thread_id = ${threadId} ORDER BY effect_id`;
    return rows.map((row) => row.effect_id);
  });

it.layer(layerTest)("thread takeover attempt and commit", (it) => {
  it.effect("a takeover queues one browser-tab copy for the successor", () =>
    Effect.gen(function* () {
      const { predecessor, successor } = yield* setup("pc1");
      assert.deepEqual(yield* previewCloneEffects(successor), []);
      const outcome = yield* takeover(predecessor, successor);
      assert.isTrue(outcome.ok);
      assert.equal((yield* previewCloneEffects(successor)).length, 1);
      assert.deepEqual(yield* previewCloneEffects(predecessor), []);
    }),
  );

  it.effect("1: a child running at takeover reports its later result to the successor", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t1");
      const outcome = yield* takeover(predecessor, successor);
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor, "manual folds");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      // S's turn ends after the call; it then waits on the moved child.
      const sink = yield* EventSink.EventSinkV2;
      const successorRun = (yield* orchestrator.getThreadProjection(successor)).runs[0]!;
      const ended = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make(`t1-successor-turn-ended`),
            type: "run.updated",
            threadId: successor,
            runId: successorRun.id,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: ended,
            payload: { ...successorRun, status: "completed", completedAt: ended },
          },
        ],
      });
      // [F] S waits on C while it runs.
      const waitingOn = (yield* orchestrator.getThreadShell(successor))?.waitingOn ?? [];
      assert.isTrue(
        waitingOn.some((target) => target.threadId === child),
        "the successor waits on the moved child",
      );
      const runId = yield* finishChild(child);
      // [F] recorded(S, a), class E.
      const recorded = yield* recordedTask(successor, child, runId);
      assert.isDefined(recorded, "the successor records the child's result");
      assert.isTrue(notifiable(recorded));
      assert.isTrue(outcome.ok);
      // [N] the predecessor's task was closed by the move, not by the result.
      const old = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.childThreadId === child,
      )!;
      assert.equal(old.transferredTo?.threadId, successor);
      assert.equal(old.completionDelivery?.state, "disposed");
    }),
  );

  it.effect("2: a finished child whose result waited on the predecessor moves with it", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t2", {
        completionWake: "settled_only",
      });
      const runId = yield* finishChild(child);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const waiting = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.childThreadId === child,
      )!;
      // Settled_only behind P's live turn: the result waits, undelivered.
      assert.isTrue(
        waiting.completionDelivery === undefined || waiting.completionDelivery.state === "pending",
      );
      const outcome = yield* takeover(predecessor, successor);
      // [F] recorded(S, a), class E.
      const recorded = yield* recordedTask(successor, child, runId);
      assert.isDefined(recorded, "the successor records the waiting result");
      assert.equal(recorded?.resultRunId, runId);
      // D579: the moved row keeps when the child's work started, so it never reads 0s or new.
      assert.deepEqual(recorded?.startedAt, waiting.startedAt);
      assert.isTrue(notifiable(recorded));
      assert.isTrue(outcome.ok);
      // [N] no new claim on the predecessor: its waiting delivery is disposed.
      const old = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.id === waiting.id,
      )!;
      assert.equal(old.completionDelivery?.state, "disposed");
      // [N] a repeat call returns the stored result.
      const repeat = yield* takeover(predecessor, successor);
      assert.deepEqual(repeat, outcome);
    }),
  );

  it.effect("7: a successor lock held past the deadline times out and changes nothing", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t7");
      const release = yield* holdLocks([successor]);
      const started = DateTime.toEpochMillis(yield* DateTime.now);
      const begun = yield* attemptBegun(predecessor);
      const attempt = yield* Effect.forkChild(takeover(predecessor, successor));
      yield* Fiber.join(begun);
      yield* TestClock.adjust("31 seconds");
      const outcome = yield* Fiber.join(attempt);
      // [G] the call returns within deadline + 2 s.
      assert.isAtMost(DateTime.toEpochMillis(yield* DateTime.now) - started, 32_000);
      yield* release;
      // [G] the child's result still reaches the predecessor.
      const runId = yield* finishChild(child);
      assert.isTrue(notifiable(yield* recordedTask(predecessor, child, runId)));
      // [N] timed_out on P, no ownership on C.
      assert.deepInclude(outcome, { ok: false, code: "takeover_timeout" });
      const record = (yield* thread(predecessor)).continuedBy;
      assert.equal(record?.state, "timed_out");
      assert.isUndefined((yield* thread(child)).ownership);
      // [N] a retry is attempt k+1 and takes over.
      const retry = yield* takeover(predecessor, successor);
      assert.isTrue(retry.ok);
      const effective = (yield* thread(predecessor)).continuedBy;
      assert.equal(effective?.state, "effective");
      assert.equal(effective?.attempt, (record?.attempt ?? 0) + 1);
      // [N] CAS: the earlier attempt's late timeout changes nothing.
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.takeover.timeout",
        commandId: CommandId.make("t7-late-timeout"),
        threadId: predecessor,
        successorThreadId: successor,
        transferId: record!.transferId,
        attempt: record!.attempt,
        deadlineAt: record!.deadlineAt,
      } as never);
      assert.deepEqual((yield* thread(predecessor)).continuedBy, effective);
    }),
  );

  it.effect("7: an expired attempt record does not block the next attempt", () =>
    Effect.gen(function* () {
      yield* requireTakeover;
      const { predecessor, successor } = yield* setup("t7-expired");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const now = yield* DateTime.now;
      // [N] only: the transfer id is the branch's (P, S, launch command) hash.
      const { takeoverTransferId } = yield* Effect.promise(() => import("./ThreadTakeover.ts"));
      const transferId = takeoverTransferId(
        predecessor,
        successor,
        CommandId.make(`launch:${successor}`),
      );
      // A crash between begin and commit leaves an inert attempting record, here already expired.
      yield* orchestrator.dispatch({
        type: "thread.takeover.begin",
        commandId: CommandId.make("t7-expired-leftover"),
        threadId: predecessor,
        successorThreadId: successor,
        transferId,
        attempt: 9,
        deadlineAt: DateTime.subtract(now, { seconds: 1 }),
      } as never);
      const retry = yield* takeover(predecessor, successor);
      assert.isTrue(retry.ok);
      const record = (yield* thread(predecessor)).continuedBy;
      assert.equal(record?.state, "effective");
      assert.equal(record?.attempt, 10);
    }),
  );

  it.effect("7/7b: one try-lock miss, a joining call, one attempt and one deadline", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t7b");
      yield* requireTakeover;
      const probe = yield* takeoverProbe;
      const release = yield* holdLocks([child]);
      const first = yield* Effect.forkChild(probe.observe(takeover(predecessor, successor)));
      // The first try misses C and pauses on the (test) clock, holding nothing.
      yield* Deferred.await(probe.missed);
      const begun = (yield* thread(predecessor)).continuedBy!;
      // [N] a distinct concurrent call from the same S joins the attempt.
      const second = yield* Effect.forkChild(probe.observe(takeover(predecessor, successor)));
      yield* Deferred.await(probe.joined);
      yield* release;
      yield* TestClock.adjust("1 second");
      const executing = yield* Fiber.join(first);
      const joined = yield* Fiber.join(second);
      const { misses } = probe;
      // [G] effective with the original attempt and deadline; the executing call never awaited itself.
      assert.isTrue(executing.ok, JSON.stringify(executing));
      assert.deepEqual(joined, executing);
      const record = (yield* thread(predecessor)).continuedBy!;
      assert.equal(record.state, "effective");
      assert.equal(record.attempt, begun.attempt);
      assert.equal(record.transferId, begun.transferId);
      assert.isTrue(DateTime.Equivalence(record.deadlineAt, begun.deadlineAt));
      // [N] exactly one miss, on C.
      assert.deepEqual(misses, [child]);
      assert.equal(ownerOf(yield* thread(child)), successor);
    }),
  );

  it.effect("13: two successors race for one predecessor; one takes over", () =>
    Effect.gen(function* () {
      const {
        predecessor,
        successors: [first, second],
        child,
      } = yield* setup("t13-race", { successors: 2 });
      const release = yield* holdLocks([child]);
      const begun = yield* attemptBegun(predecessor);
      const one = yield* Effect.forkChild(takeover(predecessor, first!));
      yield* Fiber.join(begun);
      const other = yield* takeover(predecessor, second!);
      yield* release;
      yield* TestClock.adjust("1 second");
      const winner = yield* Fiber.join(one);
      // [F] one effective owner, the other conflicts.
      assert.equal(ownerOf(yield* thread(child)), first);
      assert.isTrue(winner.ok);
      assert.deepInclude(other, { ok: false, code: "takeover_conflict" });
      const late = yield* takeover(predecessor, second!);
      assert.deepInclude(late, { ok: false, code: "takeover_conflict" });
    }),
  );

  const lockOrders = [
    // [P source, children, successor]: the handoff pair path when P is the source.
    { name: "handoff pair P->C->S", order: (p: ThreadId, s: ThreadId, c: ThreadId) => [p, c, s] },
    // S as source with P as its successor, both id orders.
    { name: "reversed pair S->P", order: (p: ThreadId, s: ThreadId) => [s, p] },
    { name: "pair P->S", order: (p: ThreadId, s: ThreadId) => [p, s] },
    // A follow-up send to C, Stop of C and finalize of C take the owner, then C.
    {
      name: "follow-up, stop or finalize of C",
      order: (p: ThreadId, _s: ThreadId, c: ThreadId) => [p, c],
    },
    // A question's wake takes the parent.
    { name: "question forwarding", order: (p: ThreadId) => [p] },
    { name: "delete of P", order: (p: ThreadId) => [p], deletion: true },
    { name: "delete of S", order: (_p: ThreadId, s: ThreadId) => [s], deletion: true },
    {
      name: "delete of C",
      order: (_p: ThreadId, _s: ThreadId, c: ThreadId) => [c],
      deletion: true,
    },
  ] as const;

  it.effect.each(lockOrders)("8: takeover against $name ends with one owner", (scenario) =>
    Effect.gen(function* () {
      const name = `t8-${scenario.name.replace(/[^a-z]+/gi, "-")}`;
      const { predecessor, successor, child } = yield* setup(name);
      const started = DateTime.toEpochMillis(yield* DateTime.now);
      const release = yield* holdLocks(scenario.order(predecessor, successor, child), {
        deletion: "deletion" in scenario,
      });
      const attempt = yield* Effect.forkChild(takeover(predecessor, successor));
      yield* TestClock.adjust("2 seconds");
      yield* release;
      yield* TestClock.adjust("2 seconds");
      const outcome = yield* Fiber.join(attempt);
      // [G] bounded by the deadline.
      assert.isAtMost(DateTime.toEpochMillis(yield* DateTime.now) - started, 30_000);
      // [F] exactly one owner, the successor, and it records the result.
      assert.equal(ownerOf(yield* thread(child)), successor, JSON.stringify(outcome));
      const runId = yield* finishChild(child);
      assert.isTrue(notifiable(yield* recordedTask(successor, child, runId)));
    }),
  );

  it.effect("12 H: a result the predecessor already received is recorded without a wake", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t12-h");
      const runId = yield* finishChild(child);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const delivered = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.childThreadId === child,
      )!;
      yield* orchestrator.dispatch({
        type: "delegated_task.completion-delivery.acknowledge",
        commandId: CommandId.make("t12-h-ack"),
        parentThreadId: predecessor,
        taskId: delivered.id,
        observedByRunId: (yield* orchestrator.getThreadProjection(predecessor)).runs[0]!.id,
      });
      const before = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.id === delivered.id,
      )!;
      assert.equal(before.completionDelivery?.state, "acknowledged");
      const outcome = yield* takeover(predecessor, successor);
      // [F] class H: moved to S, recorded there and disposed, P's receipt unchanged.
      assert.equal(ownerOf(yield* thread(child)), successor);
      const recorded = yield* recordedTask(successor, child, runId);
      assert.isDefined(recorded);
      assert.equal(recorded?.completionDelivery?.state, "disposed");
      const after = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.id === delivered.id,
      )!;
      assert.deepEqual(after.completionDelivery, before.completionDelivery);
      // R4: a count, no thread list.
      assert.isTrue(outcome.ok && outcome.result.alreadyDeliveredToPredecessor === 1);
    }),
  );

  it.effect.each(["stop", "delete"] as const)(
    "12 X: after a user %s of the successor the result is recorded there without a wake",
    (ending) =>
      Effect.gen(function* () {
        const { predecessor, successor, child } = yield* setup(`t12-x-${ending}`);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* takeover(predecessor, successor);
        if (ending === "stop")
          yield* orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make(`t12-x-${ending}-stop`),
            threadId: successor,
          } as never);
        else
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`t12-x-${ending}-delete`),
            threadId: successor,
          });
        const runsBefore = (yield* orchestrator.getThreadProjection(successor)).runs.length;
        const runId = yield* finishChild(child);
        // Restart twice: recovery runs again over the same state.
        yield* orchestrator.recoverDelegatedTasks;
        yield* orchestrator.recoverDelegatedTasks;
        // [F] class X: recorded on S, disposed, and S is not woken.
        const recorded = yield* recordedTask(successor, child, runId);
        assert.isDefined(recorded);
        assert.equal(recorded?.completionDelivery?.state, "disposed");
        assert.equal((yield* orchestrator.getThreadProjection(successor)).runs.length, runsBefore);
      }),
  );
});

/**
 * The branch's fault-injection seam (`ThreadTakeoverProbe`), declared here by its key so this file
 * also loads on cc15112571, where nothing reads it. Tests set the mutable hooks below.
 */
type OwnerSeen = "check" | "moved" | "stale";
const probe = {
  ownerRead: (_child: ThreadId, _owner: ThreadId): Effect.Effect<void> => Effect.void,
  ownerLocked: (_child: ThreadId, _owner: ThreadId): Effect.Effect<OwnerSeen> =>
    Effect.succeed("check"),
  beforeForwardCommit: (_input: {
    readonly childThreadId: ThreadId;
  }): Effect.Effect<void, string> => Effect.void,
  reconcilerPassed: (): Effect.Effect<void> => Effect.void,
  taskBindingRead: (_taskId: string, _childThreadId: ThreadId): Effect.Effect<void> => Effect.void,
  waitChildSettled: (_taskId: string, _childThreadId: ThreadId): Effect.Effect<void> => Effect.void,
};
const resetProbe = () => {
  probe.ownerRead = () => Effect.void;
  probe.ownerLocked = () => Effect.succeed("check");
  probe.beforeForwardCommit = () => Effect.void;
  probe.reconcilerPassed = () => Effect.void;
  probe.taskBindingRead = () => Effect.void;
  probe.waitChildSettled = () => Effect.void;
};
const TakeoverProbe = Context.Reference<typeof probe>("t3/orchestration-v2/ThreadTakeoverProbe", {
  defaultValue: () => probe,
});
// Merged: the reactors read it from the layer, a test-driven worker from the test's context.
const layerProbe = Layer.succeed(TakeoverProbe, {
  ownerRead: (child, owner) => Effect.suspend(() => probe.ownerRead(child, owner)),
  ownerLocked: (child, owner) => Effect.suspend(() => probe.ownerLocked(child, owner)),
  beforeForwardCommit: (input) => Effect.suspend(() => probe.beforeForwardCommit(input)),
  reconcilerPassed: () => Effect.suspend(() => probe.reconcilerPassed()),
  taskBindingRead: (taskId, child) => Effect.suspend(() => probe.taskBindingRead(taskId, child)),
  waitChildSettled: (taskId, child) => Effect.suspend(() => probe.waitChildSettled(taskId, child)),
});
const layerForwardTest = layerTest.pipe(Layer.provideMerge(layerProbe));

/** Started before an action: completes on the first stored event the filter accepts. */
const awaitStoredEvent = (filter: (event: OrchestrationV2DomainEvent) => boolean) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* sink.latestSequence();
    const fiber = yield* sink.stream({ afterSequence }).pipe(
      Stream.filter((stored) => filter(stored.event)),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
    // Bounded in real time, so a build without the behaviour fails on the next assertion.
    return TestClock.withLive(Fiber.join(fiber).pipe(Effect.timeoutOption("5 seconds")));
  });

/** Ends C's latest run as the provider would, without waiting for its result (`snapshot`: see finishChild). */
const endChildRun = (
  child: ThreadId,
  status: "completed" | "failed" = "completed",
  snapshot?: OrchestrationV2Run,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const latest = (yield* orchestrator.getThreadProjection(child)).runs.toSorted(
      (a, b) => b.ordinal - a.ordinal,
    )[0]!;
    const { delegatedCompletion: _delegatedCompletion, ...stale } = snapshot ?? latest;
    const run = snapshot === undefined ? latest : stale;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`end:${run.id}:${status}`),
          type: "run.updated",
          threadId: child,
          runId: run.id,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: { ...run, status, completedAt: now },
        },
      ],
    });
    return run.id;
  });

/**
 * Settles every other effect as if the server had run it (the provider stubs here cannot), so
 * the worker runs only forwards. A child's earlier rows would otherwise block its lane.
 */
const parkOtherEffects = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* FixtureThreads;
  yield* sql`
    UPDATE orchestration_v2_effect_outbox SET status = 'cancelled', lease_owner = NULL
    WHERE status IN ('pending', 'running') AND effect_type != 'takeover.forward'
      ${threads === undefined ? sql`` : sql`AND ${sql.in("thread_id", threads)}`}
  `;
});

/** The effect worker, as the daemon runs it: drain, then wait (fake clock) for the next retry. */
const runEffects = Effect.gen(function* () {
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  yield* parkOtherEffects;
  for (let round = 0; round < 12; round++) {
    yield* worker.drain();
    const next = yield* worker.nextClaimableAt();
    if (Option.isNone(next)) return;
    const wait = DateTime.toEpochMillis(next.value) - DateTime.toEpochMillis(yield* DateTime.now);
    yield* TestClock.adjust(Math.max(1, wait));
  }
});

/** Advances the fake clock past one live reconciler tick and waits for that pass to finish. */
const reconcilerTick = Effect.gen(function* () {
  const passed = yield* Deferred.make<void>();
  probe.reconcilerPassed = () => Deferred.succeed(passed, undefined).pipe(Effect.asVoid);
  yield* TestClock.adjust("70 seconds");
  yield* TestClock.withLive(Deferred.await(passed).pipe(Effect.timeoutOption("5 seconds")));
  probe.reconcilerPassed = () => Effect.void;
});

/** The open obligations for one child (branch only). */
const openObligations = (child: ThreadId) =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const read = (store as { readonly getTakeoverObligations?: unknown }).getTakeoverObligations as
      | (() => Effect.Effect<ReadonlyArray<{ readonly childThreadId: ThreadId }>, Error>)
      | undefined;
    if (read === undefined) return assert.fail("[N]: this build has no obligations");
    return (yield* read().pipe(Effect.orDie)).filter((row) => row.childThreadId === child);
  });

/** The forward's outbox row and its command receipts. */
const forwardRows = (taskId: NodeId, runId: RunId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const effectId = `effect:takeover.forward:${taskId}:${runId}`;
    const rows = yield* sql<{
      readonly effect_id: string;
      readonly status: string;
      readonly attempt_count: number;
      readonly last_error: string | null;
    }>`SELECT effect_id, status, attempt_count, last_error FROM orchestration_v2_effect_outbox
      WHERE effect_id = ${effectId} OR effect_id LIKE ${`${effectId}:rearm:%`}`;
    const receipts = yield* sql<{ readonly command_id: string; readonly status: string }>`
      SELECT command_id, status FROM orchestration_command_receipts
      WHERE command_id LIKE ${`takeover.forward:${taskId}:${runId}:%`}`;
    return {
      current: rows.find((row) => row.effect_id === effectId),
      rearms: rows.filter((row) => row.effect_id !== effectId).length,
      receipts,
    };
  });

/** The subagent-results index answers nothing for these kinds while `effect` runs. */
const withoutResultIndex = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const store = (yield* ProjectionStore.ProjectionStoreV2) as {
      getRecoveryThreadIds: ProjectionStore.ProjectionStoreV2["Service"]["getRecoveryThreadIds"];
    };
    const original = store.getRecoveryThreadIds;
    store.getRecoveryThreadIds = (kind, projects) =>
      kind === "subagent-results" || String(kind) === "owned-subagent-results"
        ? Effect.succeed([])
        : original(kind, projects);
    return yield* effect.pipe(
      Effect.ensuring(Effect.sync(() => (store.getRecoveryThreadIds = original))),
    );
  });

/** C's original task on the predecessor. */
const predecessorTask = (predecessor: ThreadId, child: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.getThreadProjection(predecessor),
  ).pipe(
    Effect.map(
      (projection) =>
        projection.subagents.find(
          (task) =>
            task.childThreadId === child &&
            projection.thread.id === predecessor &&
            task.transferredTo !== undefined,
        ) ?? projection.subagents.find((task) => task.childThreadId === child)!,
    ),
  );

type Setup = Effect.Success<ReturnType<typeof setup>>;

/** The next 8 owner validations for `child` see the owner move; completes on the 8th. */
const flipOwnerEightTimes = (child: ThreadId) =>
  Effect.gen(function* () {
    let flips = 0;
    const exhausted = yield* Deferred.make<void>();
    probe.ownerLocked = (candidate) =>
      Effect.gen(function* () {
        if (candidate !== child || flips >= 8) return "check" as const;
        if (++flips === 8) yield* Deferred.succeed(exhausted, undefined);
        return "moved" as const;
      });
    return exhausted;
  });

/**
 * A holder of P's lock that read the owner before the takeover slips through after it (§3), so
 * C's result lands on P's moved task and G forwards it (left to the worker). The commit's rebind
 * reaction on S sees 8 owner flips and gives up, leaving the forward or the reconciler.
 */
const staleRouteResult = (s: Setup) =>
  Effect.gen(function* () {
    if (!(yield* hasTakeover)) {
      const runId = yield* finishChild(s.child);
      yield* takeover(s.predecessor, s.successor);
      return runId;
    }
    const read = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    let latched = false;
    probe.ownerRead = (child, owner) =>
      child === s.child && owner === s.predecessor && !latched
        ? Effect.sync(() => {
            latched = true;
          }).pipe(
            Effect.andThen(Deferred.succeed(read, undefined)),
            Effect.andThen(Deferred.await(go)),
          )
        : Effect.void;
    let flips = 0;
    const exhausted = yield* Deferred.make<void>();
    probe.ownerLocked = (child, owner) =>
      Effect.gen(function* () {
        if (child !== s.child) return "check" as const;
        if (owner === s.predecessor) return "stale" as const;
        if (flips >= 8) return "check" as const;
        if (++flips === 8) yield* Deferred.succeed(exhausted, undefined);
        return "moved" as const;
      });
    const forwarded = yield* awaitStoredEvent(
      (event) =>
        event.type === "subagent.updated" &&
        event.threadId === s.predecessor &&
        event.payload.childThreadId === s.child &&
        (event.payload.transferredTo?.forwards?.length ?? 0) > 0,
    );
    const runId = yield* endChildRun(s.child);
    yield* Deferred.await(read);
    const outcome = yield* takeover(s.predecessor, s.successor);
    assert.isTrue(outcome.ok, JSON.stringify(outcome));
    yield* Deferred.succeed(go, undefined);
    yield* forwarded;
    yield* Deferred.await(exhausted);
    resetProbe();
    return runId;
  });

/** T, launched by S, with its own running turn. */
const seedSuccessorOf = (s: Setup, name: string) =>
  Effect.gen(function* () {
    const thread = ThreadId.make(`${name}-t`);
    yield* seedThread({
      threadId: thread,
      projectId: ProjectId.make(`${name}-project`),
      launchedBy: s.successor,
    });
    return thread;
  });

/** P's queued wake for its claimed results, as the provider continuation would queue it. */
const queuePredecessorWake = (s: Setup, name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const delivery = (yield* orchestrator.getThreadProjection(s.predecessor)).runs.find(
      (run) => run.id === s.predecessorRunId,
    )!.delegatedCompletion!.delivery!;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "agent",
      creationSource: "server",
      commandId: CommandId.make(`${name}-wake`),
      threadId: s.predecessor,
      messageId: delivery.messageId,
      text: "Delegated tasks completed",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "queue_after_active" },
      delegatedCompletion: {
        parentRunId: s.predecessorRunId,
        generation: delivery.generation,
        taskIds: delivery.taskIds,
      },
    });
    return (yield* orchestrator.getThreadProjection(s.predecessor)).runs.find(
      (run) => run.userMessageId === delivery.messageId,
    )!.id;
  });

/** P's wake turn started and was then cancelled (not a user cancel of the queued wake). */
const cancelWakeTurn = (threadId: ThreadId, runId: RunId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
      (candidate) => candidate.id === runId,
    )!;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`cancel-wake:${runId}`),
          type: "run.updated",
          threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: { ...run, status: "cancelled", startedAt: now, completedAt: now },
        },
      ],
    });
  });

/** C's latest run gets an assistant reply, the text its result is built from. */
const replyOnChild = (child: ThreadId, text: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(child)).runs.toSorted(
      (a, b) => b.ordinal - a.ordinal,
    )[0]!;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`reply:${run.id}`),
          type: "message.updated",
          threadId: child,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: MessageId.make(`reply:${run.id}`),
            threadId: child,
            runId: run.id,
            nodeId: null,
            role: "assistant",
            text,
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    });
    return run.id;
  });

/** Started before an action: completes once `holder` records C's result `text`. */
const awaitResultText = (holder: ThreadId, child: ThreadId, text: string) =>
  awaitStoredEvent(
    (event) =>
      event.type === "subagent.updated" &&
      event.threadId === holder &&
      event.payload.childThreadId === child &&
      event.payload.result === text,
  );

/** A third thread Q sends C a new turn; slice A records no task for it (display only). */
const thirdPartyTurn = (s: Setup, name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sender = ThreadId.make(`${name}-q`);
    yield* seedThread({ threadId: sender, projectId: ProjectId.make(`${name}-project`) });
    const messageId = MessageId.make(`${name}-q-turn`);
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`${name}-q-turn`),
      threadId: s.child,
      messageId,
      text: "Also check the other branch.",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: sender,
    } as never);
    return (yield* orchestrator.getThreadProjection(s.child)).runs.find(
      (run) => run.userMessageId === messageId,
    )!;
  });

const layerForwardTestWithQuestions = DelegatedTaskQuestionReactor.layer.pipe(
  Layer.provideMerge(layerForwardTest),
);

it.layer(layerForwardTestWithQuestions)("thread takeover guard, forward and reconciler", (it) => {
  it.effect("4 (§4): a question open at the takeover is forwarded to the successor once", () =>
    Effect.gen(function* () {
      const s = yield* setup("tq");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const reactor = yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor;
      const now = yield* DateTime.now;
      const childRun = (yield* orchestrator.getThreadProjection(s.child)).runs[0]!;
      const question = {
        id: EventId.make("tq-question"),
        type: "runtime-request.updated",
        threadId: s.child,
        runId: childRun.id,
        occurredAt: now,
        payload: {
          id: RuntimeRequestId.make("tq-request"),
          nodeId: childRun.rootNodeId!,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: now,
          resolvedAt: null,
        },
      } satisfies OrchestrationV2DomainEvent;
      yield* sink.write({ events: [question] });
      yield* reactor.handle(question);
      const questionWakes = (threadId: ThreadId) =>
        Effect.map(orchestrator.getThreadProjection(threadId), (projection) =>
          projection.messages.filter(
            (message) => message.notification !== undefined && message.text.includes("tq-request"),
          ),
        );
      assert.equal((yield* questionWakes(s.predecessor)).length, 1, "forwarded to P first");
      yield* takeover(s.predecessor, s.successor);
      const moved = {
        id: EventId.make("tq-moved"),
        type: "thread.metadata-updated",
        threadId: s.child,
        occurredAt: now,
        payload: yield* thread(s.child),
      } satisfies OrchestrationV2DomainEvent;
      yield* reactor.handle(moved);
      yield* reactor.handle(moved);
      // [F] the successor gets the open question, once; P's copy may stay.
      assert.equal((yield* questionWakes(s.successor)).length, 1, "re-forwarded to S once");
    }),
  );

  it.effect(
    "3: a grandfathered predecessor wake, cancelled after the takeover, is never re-claimed",
    () =>
      Effect.gen(function* () {
        const s = yield* setup("t3");
        const runId = yield* finishChild(s.child);
        const wakeRunId = yield* queuePredecessorWake(s, "t3");
        const outcome = yield* takeover(s.predecessor, s.successor);
        // [F] recorded(S, a), class E.
        assert.isTrue(
          notifiable(yield* recordedTask(s.successor, s.child, runId)),
          "recorded(S) E",
        );
        assert.isTrue(outcome.ok);
        const old = yield* predecessorTask(s.predecessor, s.child);
        assert.equal(old.completionDelivery?.state, "claimed", "grandfathered claim left as is");
        const settled = yield* awaitStoredEvent(
          (event) =>
            event.type === "subagent.updated" &&
            event.payload.id === old.id &&
            event.payload.completionDelivery?.state !== "claimed",
        );
        yield* cancelWakeTurn(s.predecessor, wakeRunId);
        yield* settled;
        // [N] guard G: disposed, never claimed again on P; the attempt is owed to the owner.
        const after = yield* predecessorTask(s.predecessor, s.child);
        assert.equal(after.completionDelivery?.state, "disposed");
        assert.deepEqual(after.transferredTo?.forwards, [runId]);
        yield* runEffects;
        // [F] still recorded on S; [N] the forward was a no-op and the obligation is closed.
        const recorded = yield* recordedTask(s.successor, s.child, runId);
        assert.isTrue(notifiable(recorded));
        assert.equal(recorded?.resultRunId, runId);
        assert.deepEqual(yield* openObligations(s.child), []);
        assert.equal((yield* forwardRows(old.id, runId)).current?.status, "succeeded");
      }),
  );

  it.effect("4: the cancel after a second takeover S->T reaches T", () =>
    Effect.gen(function* () {
      const s = yield* setup("t4");
      const t = yield* seedSuccessorOf(s, "t4");
      const runId = yield* finishChild(s.child);
      const wakeRunId = yield* queuePredecessorWake(s, "t4");
      yield* takeover(s.predecessor, s.successor);
      yield* takeover(s.successor, t);
      yield* cancelWakeTurn(s.predecessor, wakeRunId);
      yield* runEffects;
      // [F] recorded(T, a), class E.
      const recorded = yield* recordedTask(t, s.child, runId);
      assert.isTrue(notifiable(recorded), "recorded(T) E");
      assert.equal(ownerOf(yield* thread(s.child)), t);
      yield* requireTakeover;
      assert.deepEqual(yield* openObligations(s.child), []);
    }),
  );

  it.effect("5: a stale route after the takeover is forwarded to the successor", () =>
    Effect.gen(function* () {
      const s = yield* setup("t5");
      const runId = yield* staleRouteResult(s);
      yield* runEffects;
      // [F] recorded(S, a), class E.
      const recorded = yield* recordedTask(s.successor, s.child, runId);
      assert.isTrue(notifiable(recorded), "recorded(S) E");
      yield* requireTakeover;
      // [N] exact attempt, and the obligation is closed by that record.
      assert.equal(recorded?.resultRunId, runId);
      assert.deepEqual(yield* openObligations(s.child), []);
    }),
  );

  it.effect.each(["pending", "running", "failed"] as const)(
    "6: a forward %s at a crash is recorded after restart, twice, without the results index",
    (row) =>
      Effect.gen(function* () {
        const s = yield* setup(`t6-${row}`);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const sink = yield* EventSink.EventSinkV2;
        if (row === "failed") probe.beforeForwardCommit = () => Effect.fail("injected fault");
        const runId = yield* staleRouteResult(s);
        if (row === "failed") probe.beforeForwardCommit = () => Effect.fail("injected fault");
        const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
        if (row === "running") {
          // The worker claimed it, then the process died.
          yield* parkOtherEffects;
          yield* outbox.claimNext({ workerId: "worker:lost" });
        }
        if (row === "failed") {
          yield* runEffects;
          resetProbe();
        }
        // Restart twice: process-loss reconcile, then recovery, with the index answering nothing.
        yield* outbox.reconcileAfterProcessLoss;
        if (row === "running" && (yield* hasTakeover))
          // [N] the effect type is replay-safe: requeued, not cancelled.
          assert.equal((yield* forwardRows(taskId, runId)).current?.status, "pending");
        yield* withoutResultIndex(orchestrator.recoverDelegatedTasks);
        // The continuation worker delivers the first recovery's wake asynchronously.
        yield* (yield* TestQuiescence).awaitIdle;
        const afterFirst = yield* sink.latestSequence();
        yield* outbox.reconcileAfterProcessLoss;
        yield* withoutResultIndex(orchestrator.recoverDelegatedTasks);
        yield* (yield* TestQuiescence).awaitIdle;
        // [F] recorded(S, a) after restart.
        const recorded = yield* recordedTask(s.successor, s.child, runId);
        assert.isTrue(notifiable(recorded), "recorded(S) E after restart");
        yield* requireTakeover;
        // [N] the second restart wrote nothing new; the leftover row is a no-op.
        assert.equal(yield* sink.latestSequence(), afterFirst);
        assert.equal(recorded?.resultRunId, runId);
        yield* runEffects;
        assert.deepEqual(yield* openObligations(s.child), []);
      }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect.each(["successor", "predecessor"] as const)(
    "9: a follow-up the %s sends after the takeover reports to the successor",
    (sender) =>
      Effect.gen(function* () {
        const s = yield* setup(`t9-${sender}`);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* finishChild(s.child);
        yield* takeover(s.predecessor, s.successor);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`t9-${sender}-follow-up`),
          threadId: s.child,
          messageId: MessageId.make(`t9-${sender}-follow-up`),
          text: "One more check, please.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: sender === "successor" ? s.successor : s.predecessor,
        } as never);
        const runId = yield* finishChild(s.child);
        // [F] recorded(S, a), class E.
        assert.isTrue(
          notifiable(yield* recordedTask(s.successor, s.child, runId)),
          "recorded(S) E",
        );
      }),
  );

  it.effect("11: the predecessor's old task id cannot stop the moved child", () =>
    Effect.gen(function* () {
      const s = yield* setup("t11-old-cancel");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* takeover(s.predecessor, s.successor);
      const before = (yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!.status;
      const cancelled = yield* orchestrator
        .cancelDelegatedTask({
          parentThreadId: s.predecessor,
          taskId: s.taskId,
          command: {
            type: "thread.stop",
            commandId: CommandId.make("t11-old-cancel"),
            threadId: s.child,
            stopDelegatedTasks: false,
          },
          stopDescendants: () => Effect.void,
        })
        .pipe(Effect.exit);
      // [F] refused as transferred, and C keeps running.
      assert.isTrue(
        cancelled._tag === "Failure" && String(cancelled.cause).includes("transferred"),
        String(cancelled),
      );
      assert.equal((yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!.status, before);
    }),
  );

  it.effect(
    "task Stop rejects the old owner before descendants, then accepts the second owner",
    () =>
      Effect.gen(function* () {
        const s = yield* setup("stop-moved");
        const next = yield* seedSuccessorOf(s, "stop-moved");
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
        const subagentId = (yield* thread(s.child)).ownership!.anchorTaskId;
        const before = (yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!;
        const stop = (ownerThreadId: ThreadId) =>
          orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make(`stop-moved-${ownerThreadId}`),
            threadId: s.child,
            subagentTarget: { ownerThreadId, subagentId, runId: before.id },
          });
        assert.isTrue((yield* takeover(s.successor, next)).ok);
        assert.equal((yield* thread(s.child)).ownership!.anchorTaskId, subagentId);
        assert.isTrue(Exit.isFailure(yield* stop(s.successor).pipe(Effect.exit)));
        let walked = false;
        const stale = yield* orchestrator
          .cancelDelegatedTask({
            parentThreadId: s.successor,
            taskId: subagentId,
            command: {
              type: "thread.stop",
              commandId: CommandId.make("stop-moved-agent"),
              threadId: s.child,
            },
            stopDescendants: () =>
              Effect.sync(() => {
                walked = true;
              }),
          })
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(stale));
        assert.isFalse(walked);
        const status = Effect.map(
          orchestrator.getThreadProjection(s.child),
          (p) => p.runs.at(-1)!.status,
        );
        assert.equal(yield* status, before.status);
        yield* stop(next);
        assert.equal(yield* status, "interrupted");
      }),
  );

  it.effect("task Stop cannot reach a reused child but an old client's thread Stop still can", () =>
    Effect.gen(function* () {
      const s = yield* setup("stop-reused");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      const runId = yield* finishChild(s.child);
      const newer = yield* thirdPartyTurn(s, "stop-reused");
      const stop = {
        type: "thread.stop" as const,
        threadId: s.child,
        commandId: CommandId.make("stop-reused-direct"),
      };
      const stale = yield* orchestrator
        .dispatch({
          ...stop,
          commandId: CommandId.make("stop-reused-row"),
          subagentTarget: { ownerThreadId: s.successor, runId },
        })
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(stale));
      const latest = Effect.map(orchestrator.getThreadProjection(s.child), (p) => p.runs.at(-1)!);
      assert.equal((yield* latest).id, newer.id);
      assert.equal((yield* latest).status, newer.status);
      yield* orchestrator.dispatch(stop);
      assert.equal((yield* latest).status, "interrupted");
    }),
  );

  it.effect("a bound task rejects orphan cleanup but accepts the old two-command Stop", () =>
    Effect.gen(function* () {
      const s = yield* setup("stop-old-client");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = {
        type: "subagent.stop" as const,
        threadId: s.predecessor,
        commandId: CommandId.make("stop-old-parent"),
        runId: s.predecessorRunId,
        subagentId: s.taskId,
      };
      const refused = yield* orchestrator
        .dispatch({ ...parent, commandId: CommandId.make("only-orphan"), orphanOnly: true })
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(refused));
      const accepted = yield* orchestrator.dispatch(parent);
      assert.isEmpty(accepted.storedEvents);
      const running = (yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!;
      assert.equal(running.status, "starting");
      const receipt = yield* orchestrator.dispatch({
        type: "thread.stop",
        threadId: s.child,
        commandId: CommandId.make("stop-old-child"),
      });
      assert.isAbove(receipt.sequence, accepted.sequence);
      const stopped = (yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!;
      assert.equal(stopped.status, "interrupted");
    }),
  );

  it.effect("11: cancelling the anchor on the successor stops the child", () =>
    Effect.gen(function* () {
      const s = yield* setup("t11-anchor-cancel");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outcome = yield* takeover(s.predecessor, s.successor);
      // R4: the migrated entry's taskId is the anchor, the id the successor cancels with.
      assert.isTrue(outcome.ok && !("anchorTaskId" in outcome.result.migrated[0]!));
      const anchorTaskId = outcome.ok ? outcome.result.migrated[0]!.taskId : s.taskId;
      yield* orchestrator
        .cancelDelegatedTask({
          parentThreadId: s.successor,
          taskId: anchorTaskId,
          command: {
            type: "thread.stop",
            commandId: CommandId.make("t11-anchor-cancel"),
            threadId: s.child,
            stopDelegatedTasks: false,
          },
          stopDescendants: () => Effect.void,
        })
        .pipe(Effect.exit);
      // [F] the anchor carries the cancel marker and C's run stopped.
      const anchor = (yield* orchestrator.getThreadProjection(s.successor)).subagents.find(
        (task) => task.id === anchorTaskId,
      );
      assert.isDefined(anchor?.cancelledRunId, "the anchor records the cancel");
      const run = (yield* orchestrator.getThreadProjection(s.child)).runs.at(-1)!;
      assert.notInclude(["starting", "running", "queued"], run.status);
    }),
  );

  it.effect("11: a child failing on its own after the takeover reports the failure to S", () =>
    Effect.gen(function* () {
      const s = yield* setup("t11-failed");
      yield* takeover(s.predecessor, s.successor);
      const runId = yield* finishChild(s.child, "failed");
      // [F] recorded(S, a), class E, with the failed result.
      const recorded = yield* recordedTask(s.successor, s.child, runId);
      assert.isTrue(notifiable(recorded), "recorded(S) E");
      assert.equal(recorded?.status, "failed");
    }),
  );

  it.effect("15: a failed forward is re-armed live and records the exact attempt", () =>
    Effect.gen(function* () {
      for (const second of [false, true]) {
        const s = yield* setup(`t15-${second ? "t" : "s"}`);
        const t = second ? yield* seedSuccessorOf(s, "t15-t") : undefined;
        const fault = () => Effect.fail("injected fault");
        const runId = yield* staleRouteResult(s);
        const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
        // All five executions fail before the command commits.
        probe.beforeForwardCommit = fault;
        yield* withoutResultIndex(runEffects);
        if (yield* hasTakeover) {
          const failed = yield* forwardRows(taskId, runId);
          assert.equal(failed.current?.status, "failed");
          // [N] no receipt for the failed tries.
          assert.deepEqual(failed.receipts, []);
        }
        if (t !== undefined) {
          // The second commit rebinds C's run to T's anchor; that reaction's owner flips 8 times
          // too, so only the re-armed forward can record on T.
          const exhausted = yield* flipOwnerEightTimes(s.child);
          yield* takeover(s.successor, t);
          if (yield* hasTakeover) yield* Deferred.await(exhausted);
        }
        resetProbe();
        // No restart and no recovery call: only the clock moves, past the re-arm spacing.
        yield* withoutResultIndex(
          Effect.gen(function* () {
            yield* reconcilerTick;
            yield* reconcilerTick;
            yield* runEffects;
          }),
        );
        // [F] recorded(owner, exact a).
        const owner = t ?? s.successor;
        const recorded = yield* recordedTask(owner, s.child, runId);
        assert.isTrue(notifiable(recorded), `recorded(${owner}) E`);
        yield* requireTakeover;
        assert.equal(recorded?.resultRunId, runId);
        const rows = yield* forwardRows(taskId, runId);
        assert.isAtLeast(rows.rearms, 1, "re-armed by the live reconciler");
        assert.equal(rows.current?.status, "succeeded");
        assert.deepEqual(yield* openObligations(s.child), []);
      }
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("15b: owner churn exhausts the forward as a retryable error, never a success", () =>
    Effect.gen(function* () {
      for (const second of [false, true]) {
        const s = yield* setup(`t15b-${second ? "t" : "s"}`);
        const t = second ? yield* seedSuccessorOf(s, "t15b-t") : undefined;
        const runId = yield* staleRouteResult(s);
        if (t !== undefined) {
          // The second commit rebinds C's run to T's anchor; that reaction runs on the event
          // stream, possibly after the commit returns, and validates the owner 8 times too. Let it
          // give up first, so the forward below is the only holder of the flips it counts.
          const rebound = yield* flipOwnerEightTimes(s.child);
          yield* takeover(s.successor, t);
          if (yield* hasTakeover) yield* Deferred.await(rebound);
        }
        const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
        // The owner flips on all 8 validations of the first forward execution, then settles.
        let flips = 0;
        probe.ownerLocked = (child) =>
          Effect.succeed(child === s.child && flips < 8 ? (flips++, "moved") : "check");
        yield* withoutResultIndex(runEffects);
        resetProbe();
        // [F] recorded(owner, exact a), no restart and no recovery call.
        const owner = t ?? s.successor;
        const recorded = yield* recordedTask(owner, s.child, runId);
        assert.isTrue(notifiable(recorded), `recorded(${owner}) E`);
        yield* requireTakeover;
        assert.equal(flips, 8);
        assert.equal(recorded?.resultRunId, runId);
        const rows = yield* forwardRows(taskId, runId);
        // [N] the exhausted try was a retry, not a success: two executions, one receipt.
        assert.equal(rows.current?.status, "succeeded");
        assert.equal(rows.current?.attempt_count, 2);
        assert.equal(rows.receipts.length, 1);
        assert.deepEqual(yield* openObligations(s.child), []);
      }
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  // A context notice steer gets no run of its own, so waiting for one kept the task open for good.
  it.effect.each([
    { name: "its creator", key: "own", moved: false },
    { name: "the successor it moved to", key: "moved", moved: true },
  ] as const)("a child that fails with an unread context notice reports to $name", (row) =>
    Effect.gen(function* () {
      const s = yield* setup(`notice-${row.key}`);
      if (row.moved) assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      yield* unreadSteerOn(
        s.child,
        `notice-${row.key}`,
        { createdBy: "agent", creationSource: "server" },
        contextNoticeSteerMessageId(TurnItemId.make(`context-rollover:150000:${row.key}`)),
      );
      const runId = yield* finishChild(s.child, "failed");
      const owner = row.moved ? s.successor : s.predecessor;
      const recorded = yield* recordedTask(owner, s.child, runId);
      assert.isDefined(recorded, "the owner records that its child failed");
      assert.equal(recorded?.status, "failed");
      assert.isTrue(notifiable(recorded));
    }),
  );

  // A build without the fix left such a task open, with no reaction to come. Giving up stands in.
  it.effect.each([
    { name: "a restart, for its creator", key: "own", moved: false },
    { name: "the reconciler, for the successor it moved to", key: "moved", moved: true },
  ] as const)("a child already stuck behind a context notice is closed by $name", (row) =>
    Effect.gen(function* () {
      const s = yield* setup(`stuck-notice-${row.key}`);
      if (row.moved) assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      yield* unreadSteerOn(
        s.child,
        `stuck-notice-${row.key}`,
        { createdBy: "agent", creationSource: "server" },
        contextNoticeSteerMessageId(TurnItemId.make(`context-rollover:150000:stuck-${row.key}`)),
      );
      const gaveUp = yield* flipOwnerEightTimes(s.child);
      const runId = yield* endChildRun(s.child, "failed");
      yield* Deferred.await(gaveUp);
      resetProbe();
      const owner = row.moved ? s.successor : s.predecessor;
      assert.isUndefined(yield* recordedTask(owner, s.child, runId), "stuck before the recheck");
      if (row.moved) yield* reconcilerTick;
      else yield* (yield* Orchestrator.OrchestratorV2).recoverDelegatedTasks;
      const recorded = yield* recordedTask(owner, s.child, runId);
      assert.equal(recorded?.status, "failed");
      assert.isTrue(notifiable(recorded));
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("an unread context notice does not hold an agent's archive of its own thread", () =>
    Effect.gen(function* () {
      const s = yield* setup("archive-notice");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* unreadSteerOn(
        s.child,
        "archive-notice",
        { createdBy: "agent", creationSource: "server" },
        contextNoticeSteerMessageId(TurnItemId.make("context-rollover:150000:archive")),
      );
      const requestedAt = yield* DateTime.now;
      const requestedSequence = yield* orchestrator.getThreadEventSequence(s.child);
      const expectedLatestRunId = yield* finishChild(s.child);
      const outcome = yield* orchestrator.closeThreadIfUnchanged({
        action: "archive",
        commandId: CommandId.make("archive-notice"),
        threadId: s.child,
        expectedLatestRunId,
        requestedAt,
        requestedSequence,
      });
      assert.equal(outcome, "applied");
    }),
  );

  it.effect("15b: an open obligation behind a succeeded row is re-armed within one tick", () =>
    Effect.gen(function* () {
      yield* requireTakeover;
      const s = yield* setup("t15b-forced");
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* staleRouteResult(s);
      const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
      // Forced: the row claims success although the owner never recorded the attempt.
      yield* sql`UPDATE orchestration_v2_effect_outbox SET status = 'succeeded'
        WHERE effect_id = ${`effect:takeover.forward:${taskId}:${runId}`}`;
      assert.equal((yield* openObligations(s.child)).length, 1);
      yield* withoutResultIndex(reconcilerTick);
      // [N] one tick later the obligation has a fresh pending row.
      const rows = yield* forwardRows(taskId, runId);
      assert.equal(rows.current?.status, "pending");
      assert.equal(rows.rearms, 1);
      yield* withoutResultIndex(runEffects);
      const recorded = yield* recordedTask(s.successor, s.child, runId);
      assert.equal(recorded?.resultRunId, runId);
      assert.deepEqual(yield* openObligations(s.child), []);
    }),
  );

  it.effect("16: a transient failure in the startup repair re-arms the row and records live", () =>
    Effect.gen(function* () {
      const s = yield* setup("t16");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const runId = yield* staleRouteResult(s);
      const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
      // Before the crash every execution failed, so the row is failed.
      probe.beforeForwardCommit = () => Effect.fail("injected fault");
      yield* withoutResultIndex(runEffects);
      // Restart: the inline repair fails once more, then the fault clears.
      let failures = 1;
      probe.beforeForwardCommit = () =>
        failures-- > 0 ? Effect.fail("transient fault") : Effect.void;
      yield* outbox.reconcileAfterProcessLoss;
      yield* withoutResultIndex(orchestrator.recoverDelegatedTasks);
      if (yield* hasTakeover) {
        const rearmed = yield* forwardRows(taskId, runId);
        // [N] the inline failure left durable work: a fresh pending row.
        assert.equal(rearmed.current?.status, "pending");
        assert.equal(rearmed.rearms, 1);
      }
      // Without a second restart, the worker records it.
      yield* withoutResultIndex(runEffects);
      // [F] recorded(owner, exact a).
      const recorded = yield* recordedTask(s.successor, s.child, runId);
      assert.isTrue(notifiable(recorded), "recorded(S) E");
      yield* requireTakeover;
      assert.equal(recorded?.resultRunId, runId);
      assert.deepEqual(yield* openObligations(s.child), []);
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("17: owner churn during the live terminal reaction is finished by the reconciler", () =>
    Effect.gen(function* () {
      const s = yield* setup("t17");
      yield* takeover(s.predecessor, s.successor);
      let flips = 0;
      const exhausted = yield* Deferred.make<void>();
      probe.ownerLocked = (child) =>
        Effect.gen(function* () {
          if (child !== s.child || flips >= 8) return "check" as const;
          flips++;
          if (flips === 8) yield* Deferred.succeed(exhausted, undefined);
          return "moved" as const;
        });
      yield* endChildRun(s.child);
      const runId = (yield* Orchestrator.OrchestratorV2.pipe(
        Effect.flatMap((orchestrator) => orchestrator.getThreadProjection(s.child)),
      )).runs.toSorted((a, b) => b.ordinal - a.ordinal)[0]!.id;
      if (yield* hasTakeover) {
        yield* Deferred.await(exhausted);
        resetProbe();
        yield* reconcilerTick;
      }
      // [F] recorded(owner) through reconciler (ii), no restart and no recovery call.
      const recorded = yield* recordedTask(s.successor, s.child, runId);
      assert.isTrue(notifiable(recorded), "recorded(S) E");
      assert.equal(flips, 8);
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("18: a backing-off forward on C's lane does not hold up S's continuation", () =>
    Effect.gen(function* () {
      const s = yield* setup("t18");
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const takeoverBuild = yield* hasTakeover;
      yield* parkOtherEffects;
      // A row on C's lane that keeps backing off: on .23 any C effect, here a forward.
      yield* outbox.enqueue([
        {
          id: "t18-child-lane",
          commandId: CommandId.make("t18-child-lane"),
          threadId: s.child,
          request: takeoverBuild
            ? {
                type: "takeover.forward",
                childThreadId: s.child,
                sourceThreadId: s.predecessor,
                sourceTaskId: s.taskId,
                attemptRunId: RunId.make("t18-attempt"),
              }
            : ({ type: "delegated-tasks.stop" } as never),
        } as never,
      ]);
      const claimed = yield* outbox.claimNext({ workerId: "t18" });
      assert.isTrue(Option.isSome(claimed));
      yield* outbox.retry({
        effectId: "t18-child-lane",
        workerId: "t18",
        error: "backing off",
        delayMs: 60_000,
      });
      yield* outbox.enqueue([
        {
          id: "t18-successor-continue",
          commandId: CommandId.make("t18-successor-continue"),
          threadId: s.successor,
          request: {
            type: "provider-runtime.continue",
            sourceRunId: RunId.make(`run:${s.successor}`),
          },
        },
      ]);
      // [G] S's continuation is claimable at once.
      const next = yield* outbox.claimNext({ workerId: "t18" });
      assert.equal(Option.getOrUndefined(next)?.id, "t18-successor-continue");
      yield* outbox.fail({ effectId: "t18-successor-continue", workerId: "t18", error: "test" });
    }),
  );

  it.effect(
    "18: a forward with no resolvable owner anchor fails with no events and no receipt",
    () =>
      Effect.gen(function* () {
        yield* requireTakeover;
        const s = yield* setup("t18-anchor");
        const sql = yield* SqlClient.SqlClient;
        const sink = yield* EventSink.EventSinkV2;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const runId = yield* staleRouteResult(s);
        const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
        const anchorTaskId = (yield* thread(s.child)).ownership!.anchorTaskId;
        // The owner's anchor row is lost.
        yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id = ${anchorTaskId}`;
        const before = yield* sink.latestSequence();
        const forwarded = yield* (
          orchestrator as unknown as {
            readonly forwardTakeoverResult: (input: object) => Effect.Effect<void, Error>;
          }
        )
          .forwardTakeoverResult({
            childThreadId: s.child,
            sourceThreadId: s.predecessor,
            sourceTaskId: taskId,
            attemptRunId: runId,
          })
          .pipe(Effect.exit);
        // [N] fails as forward_target_unavailable, writes nothing, and the obligation stays open.
        assert.isTrue(
          forwarded._tag === "Failure" &&
            String(forwarded.cause).includes("forward_target_unavailable"),
          String(forwarded),
        );
        assert.equal(yield* sink.latestSequence(), before);
        assert.deepEqual((yield* forwardRows(taskId, runId)).receipts, []);
        assert.equal((yield* openObligations(s.child)).length, 1);
      }),
  );

  it.effect.each(["running", "finished", "running through S->T"] as const)(
    "B-8: a third thread's later turn %s at the takeover is recorded by its own attempt",
    (variant) =>
      Effect.gen(function* () {
        const name = `b8-${variant === "running" ? "live" : variant === "finished" ? "done" : "chain"}`;
        const s = yield* setup(name);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const sink = yield* EventSink.EventSinkV2;
        // a: P's own task finishes and P acknowledges it.
        yield* replyOnChild(s.child, "Result of a.");
        const aRecorded = yield* awaitResultText(s.predecessor, s.child, "Result of a.");
        yield* endChildRun(s.child);
        yield* aRecorded;
        yield* orchestrator.dispatch({
          type: "delegated_task.completion-delivery.acknowledge",
          commandId: CommandId.make(`${name}-ack`),
          parentThreadId: s.predecessor,
          taskId: s.taskId,
          observedByRunId: s.predecessorRunId,
        });
        const receipt = yield* predecessorTask(s.predecessor, s.child);
        assert.equal(receipt.completionDelivery?.state, "acknowledged");
        // b: a real Q->C turn; any thread's send counts as P's work, so a follow-up task records it.
        const b = yield* thirdPartyTurn(s, name);
        assert.isDefined(b.delegatedTaskId);
        assert.lengthOf(
          (yield* orchestrator.getThreadProjection(s.predecessor)).subagents.filter(
            (task) => task.childThreadId === s.child,
          ),
          2,
          "the third thread's turn is a follow-up task",
        );
        if (variant === "finished") {
          yield* replyOnChild(s.child, "Result of b.");
          yield* endChildRun(s.child);
        }
        const owner =
          variant === "running through S->T" ? yield* seedSuccessorOf(s, name) : s.successor;
        const outcome = yield* takeover(s.predecessor, s.successor);
        if (owner !== s.successor) yield* takeover(s.successor, owner);
        // Read before b ends, asserted after the record so a missing record is the first failure.
        const anchorTaskId = (yield* thread(s.child)).ownership?.anchorTaskId;
        const anchorBefore = (yield* orchestrator.getThreadProjection(owner)).subagents.find(
          (task) => task.id === anchorTaskId,
        );
        const bBefore = (yield* orchestrator.getThreadProjection(s.child)).runs.find(
          (run) => run.id === b.id,
        )!;
        if (variant !== "finished") {
          yield* replyOnChild(s.child, "Result of b.");
          const bRecorded = yield* awaitResultText(owner, s.child, "Result of b.");
          yield* endChildRun(s.child);
          yield* bRecorded;
        }
        // [F] recorded(current owner, b), class E, with b's own text.
        const recorded = yield* recordedTask(owner, s.child, b.id);
        assert.isDefined(recorded, "recorded(owner, b)");
        assert.equal(recorded?.result, "Result of b.", "the owner records b's text");
        assert.isTrue(notifiable(recorded), "b's delivery is eligible");
        yield* requireTakeover;
        assert.isTrue(outcome.ok);
        assert.equal(recorded?.resultRunId, b.id);
        assert.equal(recorded?.id, anchorTaskId);
        if (variant !== "finished") {
          // [N] the commit opened the owner's anchor for b and bound b to it.
          assert.isDefined(anchorBefore);
          assert.isNull(anchorBefore?.result);
          assert.equal(bBefore.delegatedTaskId, anchorTaskId);
        }
        // [N] a's record and receipt on P are unchanged.
        const after = yield* predecessorTask(s.predecessor, s.child);
        assert.equal(after.result, "Result of a.");
        assert.deepEqual(after.completionDelivery, receipt.completionDelivery);
        // Recovery twice: the second pass writes nothing, and b stays recorded.
        yield* outbox.reconcileAfterProcessLoss;
        yield* orchestrator.recoverDelegatedTasks;
        // The wake the first pass offers is delivered by the continuation worker, not by a pass.
        yield* (yield* TestQuiescence).awaitIdle;
        const afterFirst = yield* sink.latestSequence();
        yield* outbox.reconcileAfterProcessLoss;
        yield* orchestrator.recoverDelegatedTasks;
        assert.equal(yield* sink.latestSequence(), afterFirst);
        assert.deepEqual(yield* recordedTask(owner, s.child, b.id), recorded);
      }),
  );
});

/**
 * P2-1 (plan §6, §9 "fresh service instances"): each server process is a fresh build of the
 * layers over one database file. Closing a process closes its reactors, reconciler, locks, stores
 * and connection, so the next one starts only from what is on disk.
 */
const layerForwardFile = (dbPath: string) =>
  makeLayerTest(SqlitePersistence.layerFromPath(dbPath)).pipe(Layer.provideMerge(layerProbe));
type ProcessServices = Layer.Success<ReturnType<typeof layerForwardFile>>;

/** A temporary database file, removed with the test's scope. */
const databaseFile = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-takeover-restart-" });
  return path.join(directory, "state.sqlite");
}).pipe(Effect.provide(NodeServices.layer));

/** Runs `body` as one server process over `dbPath`, then shuts that process down completely. */
const processOver =
  (dbPath: string) =>
  <A, E>(body: Effect.Effect<A, E, ProcessServices>) =>
    body.pipe(Effect.provide(Layer.fresh(layerForwardFile(dbPath))));

/**
 * Startup after a process loss in production order (`serverRuntimeStartup.ts`): provider runtime
 * recovery (with the outbox process-loss pass), delegated-task recovery with the subagent-results
 * index answering nothing, then the effect worker.
 */
const startupAfterProcessLoss = Effect.gen(function* () {
  const recovery = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* recovery.recover;
  yield* withoutResultIndex(orchestrator.recoverDelegatedTasks);
  yield* runEffects;
});

/** What a restart could add for C: result events, result transfers and forward receipts. */
const restartFootprint = (child: ThreadId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly kind: string; readonly count: number }>`
      SELECT 'events' AS kind, COUNT(*) AS count FROM orchestration_v2_events
      WHERE event_type IN ('subagent.updated', 'context-transfer.created')
        AND (json_extract(payload_json, '$.childThreadId') = ${child}
          OR json_extract(payload_json, '$.sourceThreadId') = ${child})
      UNION ALL
      SELECT 'receipts' AS kind, COUNT(*) AS count FROM orchestration_command_receipts
      WHERE command_id LIKE 'takeover.forward:%'`;
    return Object.fromEntries(rows.map((row) => [row.kind, row.count]));
  });

/** Fails fast, in a process of its own, on a build without takeover. */
const requireTakeoverIn = (inProcess: ReturnType<typeof processOver>) => inProcess(requireTakeover);

/** A third fresh process: startup again adds no result event or receipt for C. */
const thirdProcessAddsNothing = (
  inProcess: ReturnType<typeof processOver>,
  holder: ThreadId,
  child: ThreadId,
  runId: RunId,
) =>
  inProcess(
    Effect.gen(function* () {
      const before = yield* restartFootprint(child);
      const recordedBefore = yield* recordedTask(holder, child, runId);
      yield* startupAfterProcessLoss;
      assert.deepEqual(yield* restartFootprint(child), before, "no new result event or receipt");
      assert.deepEqual(yield* recordedTask(holder, child, runId), recordedBefore);
    }),
  );

const forwardAtCrash = [
  "pending",
  "running",
  "failed",
  "failed, inline repair fails once",
] as const;

it.effect.each(forwardAtCrash)(
  "6/16 fresh processes: a forward %s at the crash is recorded by the next process",
  (row) =>
    Effect.gen(function* () {
      const inProcess = processOver(yield* databaseFile);
      yield* requireTakeoverIn(inProcess);
      const name = `fresh-${row.replaceAll(/[^a-z]+/g, "-")}`;
      const failing = row.startsWith("failed");
      // Process A: the takeover, a result through G and its forward row; then A dies.
      const seeded = yield* inProcess(
        Effect.gen(function* () {
          const s = yield* setup(name);
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          yield* replyOnChild(s.child, "Result of a.");
          if (failing) probe.beforeForwardCommit = () => Effect.fail("injected fault");
          const runId = yield* staleRouteResult(s);
          if (failing) probe.beforeForwardCommit = () => Effect.fail("injected fault");
          const taskId = (yield* predecessorTask(s.predecessor, s.child)).id;
          if (row === "running") {
            // The worker claimed it, then the process died.
            yield* parkOtherEffects;
            yield* outbox.claimNext({ workerId: "worker:lost" });
          }
          if (failing) yield* runEffects;
          resetProbe();
          const rows = yield* forwardRows(taskId, runId);
          assert.equal(rows.current?.status, failing ? "failed" : row);
          assert.lengthOf(yield* openObligations(s.child), 1);
          return { s, runId, taskId, rearms: rows.rearms };
        }),
      );
      const { s, runId, taskId } = seeded;
      // Process B: fresh layers over the same file.
      yield* inProcess(
        Effect.gen(function* () {
          let failures = row === "failed, inline repair fails once" ? 1 : 0;
          probe.beforeForwardCommit = () =>
            failures-- > 0 ? Effect.fail("transient fault") : Effect.void;
          yield* startupAfterProcessLoss;
          resetProbe();
          // [F] recorded(S, exact a) with a's text, and the obligation is closed.
          const recorded = yield* recordedTask(s.successor, s.child, runId);
          assert.isTrue(notifiable(recorded), "recorded(S) E after a fresh process");
          assert.equal(recorded?.resultRunId, runId);
          assert.equal(recorded?.result, "Result of a.");
          assert.deepEqual(yield* openObligations(s.child), []);
          const rows = yield* forwardRows(taskId, runId);
          if (row === "failed, inline repair fails once") {
            // [N] the failed inline repair re-armed the row; this process's worker completed it.
            assert.equal(rows.rearms, seeded.rearms + 1);
            assert.equal(rows.current?.status, "succeeded");
          }
          // One success receipt at most, whichever path recorded it.
          assert.isAtMost(
            rows.receipts.filter((receipt) => receipt.status !== "rejected").length,
            1,
          );
        }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
      );
      // Process C: nothing new.
      yield* thirdProcessAddsNothing(inProcess, s.successor, s.child, runId);
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(resetProbe))),
);

it.effect(
  "6 fresh processes: a child running at the crash reports to S from the next process",
  () =>
    Effect.gen(function* () {
      const inProcess = processOver(yield* databaseFile);
      yield* requireTakeoverIn(inProcess);
      // Process A: C is running when S takes over; then A dies.
      const s = yield* inProcess(
        Effect.gen(function* () {
          const s = yield* setup("fresh-live");
          const outcome = yield* takeover(s.predecessor, s.successor);
          assert.isTrue(outcome.ok, JSON.stringify(outcome));
          return s;
        }),
      );
      // Process B: startup, then C's run finishes.
      const runId = yield* inProcess(
        Effect.gen(function* () {
          yield* startupAfterProcessLoss;
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const run = (yield* orchestrator.getThreadProjection(s.child)).runs.toSorted(
            (a, b) => b.ordinal - a.ordinal,
          )[0]!;
          const anchorTaskId = (yield* thread(s.child)).ownership?.anchorTaskId;
          // The anchor binding is durable: the reopened store still names S's anchor.
          assert.equal(run.delegatedTaskId, anchorTaskId);
          yield* replyOnChild(s.child, "Result after the restart.");
          const recordedLive = yield* awaitResultText(
            s.successor,
            s.child,
            "Result after the restart.",
          );
          const runId = yield* endChildRun(s.child);
          yield* recordedLive;
          // [F] recorded(S, exact run), class E.
          const recorded = yield* recordedTask(s.successor, s.child, runId);
          assert.isTrue(notifiable(recorded), "recorded(S) E");
          assert.equal(recorded?.resultRunId, runId);
          assert.equal(recorded?.result, "Result after the restart.");
          // [N] the predecessor owes nothing: no forward obligation.
          assert.deepEqual(yield* openObligations(s.child), []);
          return runId;
        }),
      );
      yield* thirdProcessAddsNothing(inProcess, s.successor, s.child, runId);
    }).pipe(Effect.scoped),
);

it.effect("6 fresh processes: an attempt that crashed before its commit expires; P keeps C", () =>
  Effect.gen(function* () {
    const inProcess = processOver(yield* databaseFile);
    yield* requireTakeoverIn(inProcess);
    const { takeoverTransferId } = yield* Effect.promise(() => import("./ThreadTakeover.ts"));
    // Process A: begin, then the process dies before the commit.
    const s = yield* inProcess(
      Effect.gen(function* () {
        const s = yield* setup("fresh-inert");
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const now = yield* DateTime.now;
        yield* orchestrator.dispatch({
          type: "thread.takeover.begin",
          commandId: CommandId.make("fresh-inert-begin"),
          threadId: s.predecessor,
          successorThreadId: s.successor,
          transferId: takeoverTransferId(
            s.predecessor,
            s.successor,
            CommandId.make(`launch:${s.successor}`),
          ),
          attempt: 1,
          deadlineAt: DateTime.add(now, { seconds: 30 }),
        } as never);
        assert.equal((yield* thread(s.predecessor)).continuedBy?.state, "attempting");
        return s;
      }),
    );
    // Process B: startup; the deadline passes; C's result reaches P.
    const runId = yield* inProcess(
      Effect.gen(function* () {
        yield* startupAfterProcessLoss;
        yield* TestClock.adjust("31 seconds");
        assert.isUndefined((yield* thread(s.child)).ownership, "P still owns C");
        yield* replyOnChild(s.child, "Result for P.");
        const recordedLive = yield* awaitResultText(s.predecessor, s.child, "Result for P.");
        const runId = yield* endChildRun(s.child);
        yield* recordedLive;
        // [G] P's delivery is intact.
        const recorded = yield* recordedTask(s.predecessor, s.child, runId);
        assert.isTrue(notifiable(recorded), "recorded(P) E");
        assert.equal(recorded?.result, "Result for P.");
        // [N] the inert record stayed an expired attempt: no ownership, no move on P.
        const record = (yield* thread(s.predecessor)).continuedBy;
        assert.equal(record?.state, "attempting");
        assert.isTrue(DateTime.isLessThan(record!.deadlineAt, yield* DateTime.now));
        assert.isUndefined(recorded?.transferredTo);
        assert.isUndefined(
          (yield* Orchestrator.OrchestratorV2.pipe(
            Effect.flatMap((orchestrator) => orchestrator.getThreadProjection(s.successor)),
          )).subagents.find((task) => task.childThreadId === s.child),
          "S has no anchor",
        );
        return runId;
      }),
    );
    yield* thirdProcessAddsNothing(inProcess, s.predecessor, s.child, runId);
  }).pipe(Effect.scoped),
);

/**
 * WP4 display (plan §7, §9 tests 10 and 14), against the real shell builders. "Shown under" is
 * plan §7's `displayParentThreadId` written out, so this file still loads on cc15112571.
 */
const shownUnder = (shell: {
  readonly lineage: Thread["lineage"];
  readonly ownerThreadId?: ThreadId | undefined;
}) => shell.ownerThreadId ?? shell.lineage.parentThreadId;

/** The Home push decision for a shell, with the inputs WebPushNotifications.publishThread passes. */
const pushEventFor = (shell: OrchestrationV2ThreadShell) =>
  classifyHomeNotification({
    threadId: shell.id,
    runId: shell.latestRunId,
    isChild: shell.lineage.relationshipToParent === "subagent",
    sideChat: shell.lineage.sideChat === true,
    snoozed: false,
    settled: shell.settledOverride === "settled",
    needsYou: shell.homeNeedsYou === true,
    askText: shell.homeAskText?.trim() || null,
    turnCompleted: shell.status === "completed" && shell.activityRunStatus == null,
    hasRunningChildren: (shell.pendingBackgroundTasks?.length ?? 0) > 0,
    waiting:
      shell.homeFirstNextStep?.startsWith("T3: WAIT on ") === true ||
      shell.blockedOnThreadWait === true,
    hasAutoWait: false,
    handedOff: shell.homeHandedOff === true,
    doneText: shell.homeDoneText ?? null,
  });

/** Ends a thread's latest run, or seeds and ends a new one (a wake turn), as the provider would. */
const endTurn = (threadId: ThreadId, options: { readonly newRun?: string } = {}) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const latest = (yield* orchestrator.getThreadProjection(threadId)).runs.toSorted(
      (a, b) => b.ordinal - a.ordinal,
    )[0]!;
    const run =
      options.newRun === undefined
        ? latest
        : {
            ...latest,
            id: RunId.make(options.newRun),
            ordinal: latest.ordinal + 1,
            userMessageId: MessageId.make(`${options.newRun}:message`),
            requestedAt: now,
            startedAt: now,
          };
    yield* sink.write({
      events: [
        {
          id: EventId.make(`end-turn:${run.id}`),
          type: "run.updated",
          threadId,
          runId: run.id,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: { ...run, status: "completed", completedAt: now },
        },
      ],
    });
    return run.id;
  });

/** S reads C's result; until then an owed delivery keeps S listed as waiting on C. */
const takeResult = (successor: ThreadId, child: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projection = yield* orchestrator.getThreadProjection(successor);
    yield* orchestrator.dispatch({
      type: "delegated_task.completion-delivery.acknowledge",
      commandId: CommandId.make(`take-result:${successor}:${child}`),
      parentThreadId: successor,
      taskId: projection.subagents.find((task) => task.childThreadId === child)!.id,
      observedByRunId: projection.runs.toSorted((a, b) => b.ordinal - a.ordinal)[0]!.id,
    });
  });

/**
 * A provider session for C whose open waits for `release` (after signalling `entered`), then fails
 * or opens. An opened session starts turns and reports them running; `finish` ends the last one.
 */
const makeHeldSession = (
  outcome: "fail" | "open",
  options: { readonly declinesSteers?: true; readonly reportsSteerAcceptance?: true } = {},
) =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
    const started: Array<ProviderAdapter.ProviderAdapterTurnInput> = [];
    const providerTurn = (turn: ProviderAdapter.ProviderAdapterTurnInput, now: DateTime.Utc) => ({
      id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
      providerThreadId: turn.providerThread.id,
      nodeId: turn.rootNodeId,
      runAttemptId: turn.attemptId,
      nativeTurnRef: {
        driver,
        nativeId: `native-turn:${turn.attemptId}`,
        strength: "strong" as const,
      },
      ordinal: turn.providerTurnOrdinal,
      status: "running" as const,
      startedAt: now,
      completedAt: null,
    });
    const open: ProviderAdapter.ProviderAdapter["Service"]["openSession"] = (input) =>
      Effect.gen(function* () {
        yield* Deferred.succeed(entered, undefined);
        yield* Deferred.await(release);
        if (outcome === "fail") {
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver,
            providerSessionId: input.providerSessionId,
            cause: new Error("held session failed to open"),
          });
        }
        const now = yield* DateTime.now;
        return {
          instanceId: modelSelection.instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: modelSelection.instanceId,
            status: "ready",
            cwd: "/workspace/held-session",
            model: modelSelection.model,
            capabilities: CodexProviderCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: ({
            threadId,
            existingProviderThread,
          }: ProviderAdapter.ProviderAdapterEnsureThreadInput) =>
            Effect.succeed({
              ...existingProviderThread!,
              appThreadId: threadId,
              providerSessionId: input.providerSessionId,
              nativeThreadRef: existingProviderThread?.nativeThreadRef ?? {
                driver,
                nativeId: `native:${threadId}`,
                strength: "strong",
              },
              updatedAt: now,
            }),
          resumeThread: ({
            providerThread,
          }: {
            readonly providerThread: OrchestrationV2ProviderThread;
          }) => Effect.succeed(providerThread),
          startTurn: (turn: ProviderAdapter.ProviderAdapterTurnInput) =>
            Effect.gen(function* () {
              started.push(turn);
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: providerTurn(turn, yield* DateTime.now),
              });
            }),
          ...(options.reportsSteerAcceptance === true ? { reportsSteerAcceptance: true } : {}),
          steerTurn: (steer: {
            readonly providerThread: OrchestrationV2ProviderThread;
            readonly providerTurnId: ProviderTurnId;
          }) =>
            options.declinesSteers === true
              ? Effect.fail(
                  new ProviderAdapter.ProviderAdapterSteerDeclinedError({
                    driver,
                    providerThreadId: steer.providerThread.id,
                    providerTurnId: steer.providerTurnId,
                  }),
                )
              : Effect.die("unused"),
          interruptTurn: () => Effect.die("unused"),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        } as never;
      });
    /** Ends the last started turn as the provider reports a completed turn. */
    const finish = Effect.gen(function* () {
      const turn = started.at(-1);
      if (turn === undefined) return yield* Effect.die("no turn was started");
      const now = yield* DateTime.now;
      const completed = {
        ...providerTurn(turn, now),
        status: "completed" as const,
        completedAt: now,
      };
      yield* Queue.offer(events, {
        type: "provider_turn.updated",
        driver,
        providerTurn: completed,
      });
      yield* Queue.offer(events, {
        type: "turn.terminal",
        driver,
        providerThreadId: completed.providerThreadId,
        providerTurnId: completed.id,
        runOrdinal: turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      } as ProviderAdapter.ProviderAdapterEvent);
    });
    return { entered, release, open, finish, started };
  });

/** The ids of the family read for `member`, as `getThreadFamily` serves it. */
const familyIds = (member: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (store) =>
    store.getShellSnapshot({ location: "active", familyOf: member }),
  ).pipe(Effect.map((snapshot) => snapshot.threads.map((shell) => shell.id)));

/** C's own subagent G, created before any move. */
const delegateGrandchild = (child: ThreadId, name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const childRun = (yield* orchestrator.getThreadProjection(child)).runs[0]!;
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      createdBy: "agent",
      creationSource: "mcp",
      commandId: CommandId.make(`${name}-grandchild`),
      parentThreadId: child,
      parentRunId: childRun.id,
      parentNodeId: childRun.rootNodeId!,
      task: "Look deeper.",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: "always",
    });
    return (yield* orchestrator.getThreadProjection(child)).subagents.find(
      (task) => task.childThreadId !== null,
    )!.childThreadId!;
  });

it.layer(layerTest)("thread takeover display (WP4)", (it) => {
  it.effect("10: the moved child shows under the successor, which waits on it; P does not", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t10");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      // C's own subagent G, created before the move: it follows C under S.
      const childRun = (yield* orchestrator.getThreadProjection(child)).runs[0]!;
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("t10-grandchild"),
        parentThreadId: child,
        parentRunId: childRun.id,
        parentNodeId: childRun.rootNodeId!,
        task: "Look deeper.",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      const grandchild = (yield* orchestrator.getThreadProjection(child)).subagents.find(
        (task) => task.childThreadId !== null,
      )!.childThreadId!;

      yield* takeover(predecessor, successor);
      // [G] while S's own turn runs it is working, as any parent with a running child is (.23).
      assert.equal((yield* orchestrator.getThreadShell(successor))?.waitPhase, "working");

      yield* endTurn(successor);
      const sqlShells = (yield* store.getShellSnapshot({ location: "active" })).threads;
      const sqlShell = (id: ThreadId) => sqlShells.find((shell) => shell.id === id)!;
      for (const read of ["in-memory", "sql"] as const) {
        const shellOf = (id: ThreadId) =>
          read === "sql"
            ? Effect.succeed(sqlShell(id))
            : Effect.map(orchestrator.getThreadShell(id), (shell) => shell!);
        // [F] C is S's direct subagent in the shell rows both builders send; G stays under C.
        assert.equal(shownUnder(yield* shellOf(child)), successor, `${read}: C under S`);
        assert.equal(shownUnder(yield* shellOf(grandchild)), child, `${read}: G under C`);
        // [F] S waits on its subagent C once its turn ended; [G] P does not show C.
        const successorShell = yield* shellOf(successor);
        assert.isTrue(
          (successorShell.waitingOn ?? []).some(
            (target) => target.threadId === child && target.source === "awaited_child",
          ),
          `${read}: S waits on C`,
        );
        assert.equal(successorShell.waitPhase, "waiting", `${read}: S's phase`);
        assert.isFalse(
          ((yield* shellOf(predecessor)).waitingOn ?? []).some(
            (target) => target.threadId === child,
          ),
          `${read}: P does not wait on C`,
        );
      }
      // The phone relay's own read names the owner too, so its alert goes to S.
      const awareness = yield* store.getAgentAwarenessSnapshot(child);
      assert.equal(shownUnder(awareness.threads[0]!), successor);
      // [N] the former owners the client normalises senders over.
      assert.deepEqual(sqlShell(child).formerOwnerThreadIds, [predecessor]);
      // [F] a trimmed subscriber snapshot keeps C and its owner S, with C shown under S.
      const trimmed = omitIdleSubagentShells(sqlShells);
      assert.isTrue(trimmed.some((shell) => shell.id === successor));
      assert.equal(shownUnder(trimmed.find((shell) => shell.id === child)!), successor);

      // [F] families group by display root: a read from S, C or G is S's family, without P;
      // P's family no longer holds C or G.
      for (const member of [successor, child, grandchild]) {
        assert.sameMembers(
          yield* familyIds(member),
          [successor, child, grandchild],
          `familyOf ${member}`,
        );
      }
      assert.sameMembers(yield* familyIds(predecessor), [predecessor], "familyOf P");
    }),
  );

  it.effect("10: after P->S->T a moved child's family is T's, without P or S", () =>
    Effect.gen(function* () {
      const s = yield* setup("t10-chain");
      const grandchild = yield* delegateGrandchild(s.child, "t10-chain");
      const t = yield* seedSuccessorOf(s, "t10-chain");
      yield* takeover(s.predecessor, s.successor);
      yield* takeover(s.successor, t);
      for (const member of [t, s.child, grandchild]) {
        assert.sameMembers(
          yield* familyIds(member),
          [t, s.child, grandchild],
          `familyOf ${member}`,
        );
      }
      assert.sameMembers(yield* familyIds(s.predecessor), [s.predecessor], "familyOf P");
      assert.sameMembers(yield* familyIds(s.successor), [s.successor], "familyOf S");
      // The header's predecessors read: the whole chain before T, even rows a shell trims.
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const predecessors = yield* store.getShellSnapshot({
        location: "active",
        predecessorsOf: t,
      });
      assert.sameMembers(
        predecessors.threads.map((shell) => shell.id),
        [s.predecessor, s.successor],
      );
    }),
  );

  it.effect("10: opening C directly with S trimmed from the shell restores S from C's family", () =>
    Effect.gen(function* () {
      const s = yield* setup("t10-open");
      const grandchild = yield* delegateGrandchild(s.child, "t10-open");
      const store = yield* ProjectionStore.ProjectionStoreV2;
      yield* takeover(s.predecessor, s.successor);
      // The trimmed shell this client holds: S is an older settled owner and C an idle subagent,
      // both left to the family read.
      const shell = (yield* store.getShellSnapshot({ location: "active" })).threads.filter(
        (row) => row.id !== s.successor && row.id !== s.child,
      );
      const present = new Set(shell.map((row) => row.id));
      // What threadFamilyRowsMissingFromShell merges in when the route mounts C's family.
      const family = (yield* store.getShellSnapshot({ location: "active", familyOf: s.child }))
        .threads;
      const rows = [...shell, ...family.filter((row) => !present.has(row.id))];
      const row = (id: ThreadId) => rows.find((candidate) => candidate.id === id);
      // [F] C's display parent S, and G's parent C, are both rows the client can now walk to.
      assert.equal(shownUnder(row(s.child)!), s.successor);
      assert.isDefined(row(s.successor), "S is restored");
      assert.equal(shownUnder(row(grandchild)!), s.child);
      assert.isFalse(
        family.some((candidate) => candidate.id === s.predecessor),
        "P is not in C's family",
      );
    }),
  );

  it.effect("14: provider-native and command work stay on the predecessor", () =>
    Effect.gen(function* () {
      const { predecessor, successor, predecessorRunId } = yield* setup("t14-native");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const nodeId = NodeId.make(`root:${predecessor}`);
      const base = {
        threadId: predecessor,
        runId: predecessorRunId,
        nodeId,
        providerThreadId: ProviderThreadId.make(`provider:${predecessor}`),
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        status: "running",
        title: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      } as const;
      const commandItem = TurnItemId.make("t14-native:command");
      const nativeItem = TurnItemId.make("t14-native:subagent");
      const nativeTask = NodeId.make("t14-native:task");
      yield* sink.write({
        events: [
          {
            id: EventId.make("t14-native:command-item"),
            type: "turn-item.updated",
            threadId: predecessor,
            runId: predecessorRunId,
            occurredAt: now,
            payload: {
              ...base,
              id: commandItem,
              ordinal: 900,
              type: "command_execution",
              input: "vp run dev",
            },
          },
          {
            id: EventId.make("t14-native:subagent-item"),
            type: "turn-item.updated",
            threadId: predecessor,
            runId: predecessorRunId,
            occurredAt: now,
            payload: {
              ...base,
              id: nativeItem,
              ordinal: 901,
              type: "subagent",
              subagentId: nativeTask,
              origin: "provider_native",
              driver,
              providerInstanceId: modelSelection.instanceId,
              childThreadId: null,
              prompt: "Native review",
              result: null,
            },
          },
          {
            id: EventId.make("t14-native:subagent-row"),
            type: "subagent.updated",
            threadId: predecessor,
            runId: predecessorRunId,
            occurredAt: now,
            payload: {
              ...base,
              id: nativeTask,
              ordinal: 901,
              parentNodeId: nodeId,
              origin: "provider_native",
              createdBy: "agent",
              driver,
              providerInstanceId: modelSelection.instanceId,
              providerThreadId: null,
              childThreadId: null,
              nativeTaskRef: null,
              prompt: "Native review",
              model: null,
              result: null,
            },
          },
        ] as never,
      });
      yield* takeover(predecessor, successor);
      // [G] both stay on P, still running, and nothing of them appears on S.
      const p = yield* orchestrator.getThreadProjection(predecessor);
      const itemStatus = (id: TurnItemId) => p.turnItems.find((item) => item.id === id)?.status;
      assert.equal(itemStatus(commandItem), "running");
      assert.equal(itemStatus(nativeItem), "running");
      const native = p.subagents.find((task) => task.id === nativeTask);
      assert.equal(native?.status, "running");
      assert.isUndefined(native?.transferredTo);
      const s = yield* orchestrator.getThreadProjection(successor);
      assert.isFalse(s.turnItems.some((item) => item.id === commandItem || item.id === nativeItem));
      assert.isFalse(s.subagents.some((task) => task.origin === "provider_native"));
    }),
  );

  it.effect(
    "14: a pull request watch stays on the predecessor through takeover and continuation",
    () =>
      Effect.gen(function* () {
        const { predecessor, successor, child } = yield* setup("t14-pr");
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const pullRequest = { host: "github.com", repository: "pingdotgg/t3code", number: 14 };
        yield* orchestrator.dispatch({
          type: "thread.pull-request.watch",
          commandId: CommandId.make("t14-pr:watch"),
          threadId: predecessor,
          ...pullRequest,
          watching: true,
          link: { url: "https://github.com/pingdotgg/t3code/pull/14", source: "agent" },
        });
        const watched = (threadId: ThreadId) =>
          Effect.map(orchestrator.getThreadProjection(threadId), (projection) =>
            (projection.thread.pullRequests ?? [])
              .filter((link) => link.watch !== undefined)
              .map((link) => link.number),
          );
        const watchTask = (threadId: ThreadId) =>
          Effect.map(orchestrator.getThreadShell(threadId), (shell) =>
            (shell?.pendingBackgroundTasks ?? []).some(
              (task) => task.taskId === pullRequestWatchTaskId({ ...pullRequest }),
            ),
          );
        assert.deepEqual(yield* watched(predecessor), [14]);

        yield* takeover(predecessor, successor);
        // [G] the watch stays on P (excluded from the moved work), and none appears on S.
        assert.deepEqual(yield* watched(predecessor), [14], "P keeps the watch");
        assert.deepEqual(yield* watched(successor), [], "S has no watch");

        // [G] continuation: S's turn ends and C finishes into S, then P's turn ends. P's roster
        // (listed once its turn ended, as in .23) still holds the watch; S's never does.
        yield* endTurn(successor);
        yield* finishChild(child);
        yield* endTurn(predecessor);
        assert.deepEqual(yield* watched(predecessor), [14], "P keeps the watch after continuation");
        assert.isTrue(yield* watchTask(predecessor), "P lists its watch");
        assert.deepEqual(yield* watched(successor), []);
        assert.isFalse(yield* watchTask(successor), "S lists no watch");
      }),
  );

  it.effect("14: the successor is pushed for the migrated completion, not before it", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("t14-push");
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const shellOf = (id: ThreadId) =>
        Effect.map(
          store.getShellSnapshot({ location: "active", threadIds: [id] }),
          (snapshot) => snapshot.threads[0]!,
        );
      yield* takeover(predecessor, successor);
      yield* endTurn(successor);
      // [F] no early "done" push for S while its subagent runs (S's turn ended, C still works).
      assert.isNull(pushEventFor(yield* shellOf(successor)), "no push while C runs");
      const runId = yield* finishChild(child);
      // [F] recorded(S, a), class E: S is woken by the migrated completion.
      assert.isTrue(notifiable(yield* recordedTask(successor, child, runId)), "S is notified");
      // [G] the wake turn that takes C's result ends with S's usual done push and identity.
      const wakeRun = yield* endTurn(successor, { newRun: "t14-s-wake" });
      yield* takeResult(successor, child);
      assert.deepInclude(pushEventFor(yield* shellOf(successor)) ?? {}, {
        kind: "done",
        key: `done:${successor}:${wakeRun}`,
      });
    }),
  );

  // The run executor ends C's run from its turn-start snapshot, which predates the takeover's
  // rebind of that run to S's anchor.
  it.effect.each(["alone", "with a grandchild"] as const)(
    "1b: a child running at takeover that ends from its turn-start snapshot reports to S (%s)",
    (variant) =>
      Effect.gen(function* () {
        const name = variant === "alone" ? "t1b" : "t1b-g";
        const { predecessor, successor, child } = yield* setup(name);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const grandchild = variant === "alone" ? undefined : yield* delegateGrandchild(child, name);
        const snapshot = (yield* orchestrator.getThreadProjection(child)).runs[0]!;
        assert.isUndefined(snapshot.delegatedTaskId, "C's first run is unbound before the move");
        yield* takeover(predecessor, successor);
        yield* endTurn(successor);
        const anchorTaskId = (yield* thread(child)).ownership?.anchorTaskId;
        assert.isDefined(anchorTaskId);
        if (grandchild !== undefined) {
          // G finishes after the move and C's live turn takes its result.
          yield* finishChild(grandchild);
          const grandchildTask = (yield* orchestrator.getThreadProjection(child)).subagents.find(
            (task) => task.childThreadId === grandchild,
          )!;
          yield* orchestrator.dispatch({
            type: "delegated_task.completion-delivery.acknowledge",
            commandId: CommandId.make(`${name}-ack-grandchild`),
            parentThreadId: child,
            taskId: grandchildTask.id,
            observedByRunId: snapshot.id,
          });
        }
        yield* replyOnChild(child, "Result after the move.");
        const recordedOnS = yield* awaitResultText(successor, child, "Result after the move.");
        const runId = yield* endChildRun(child, "completed", snapshot);
        yield* recordedOnS;

        // [F] the run keeps the anchor binding the stale terminal write did not carry.
        const childRun = (yield* orchestrator.getThreadProjection(child)).runs.find(
          (run) => run.id === runId,
        )!;
        assert.equal(childRun.status, "completed");
        assert.equal(childRun.delegatedTaskId, anchorTaskId, "C's run stays bound to S's anchor");
        // [F] S's anchor completes with C's result and is offered to S as a wake.
        const s = yield* orchestrator.getThreadProjection(successor);
        const anchor = s.subagents.find((task) => task.id === anchorTaskId);
        assert.equal(anchor?.status, "completed");
        assert.equal(anchor?.result, "Result after the move.");
        assert.equal(anchor?.resultRunId, runId);
        assert.isTrue(notifiable(anchor), "S is offered C's result");
        assert.isTrue(
          s.contextTransfers.some(
            (transfer) =>
              transfer.type === "subagent_result" &&
              transfer.sourceThreadId === child &&
              transfer.targetThreadId === successor,
          ),
          "C's result transfers to S",
        );
        // [F] Once S reads the result it no longer waits on C, in either shell builder.
        yield* takeResult(successor, child);
        const sqlShell = (yield* store.getShellSnapshot({ location: "active" })).threads.find(
          (row) => row.id === successor,
        )!;
        const liveShell = (yield* orchestrator.getThreadShell(successor))!;
        for (const [read, shell] of [
          ["in-memory", liveShell],
          ["sql", sqlShell],
        ] as const) {
          assert.isFalse(
            (shell.waitingOn ?? []).some((target) => target.threadId === child),
            `${read}: S does not wait on C`,
          );
          assert.isFalse(
            (shell.pendingBackgroundTasks ?? []).some((task) => task.taskId === anchorTaskId),
            `${read}: S lists no running anchor`,
          );
          assert.notEqual(shell.waitPhase, "waiting", `${read}: S's phase`);
        }
        // [N] P's original task stays closed by the move.
        const old = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
          (task) => task.childThreadId === child,
        )!;
        assert.equal(old.transferredTo?.threadId, successor);
        assert.equal(old.completionDelivery?.state, "disposed");
      }),
  );

  // P's follow-up run on C is still starting (its provider session opening) when the takeover
  // rebinds it to S's anchor. The real turn start and run executor then write it from the run they
  // read before the move, which carries P's follow-up task id.
  it.effect.each(["fails to open", "opens and completes"] as const)(
    "1c: a follow-up starting at takeover ends through the real turn start and reports to S (session %s)",
    (variant) =>
      Effect.gen(function* () {
        const name = variant === "fails to open" ? "t1c-fail" : "t1c-run";
        const { predecessor, successor, child } = yield* setup(name);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
        yield* replyOnChild(child, "First result.");
        yield* finishChild(child);
        const messageId = MessageId.make(`${name}-follow-up`);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${name}-follow-up`),
          threadId: child,
          messageId,
          text: "One more check, please.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          // A person's send for the owner P; it needs no agent selection provenance to start.
          createdBy: "user",
          creationSource: "web",
        } as never);
        const runOf = Effect.map(orchestrator.getThreadProjection(child), (projection) =>
          projection.runs.find((run) => run.userMessageId === messageId),
        );
        const followUp = (yield* runOf)!;
        assert.equal(followUp.status, "starting");
        assert.isDefined(followUp.delegatedTaskId, "P's follow-up is bound to its task");
        yield* parkOtherEffects.pipe(
          Effect.provideService(FixtureThreads, [predecessor, successor, child]),
        );

        const session = yield* makeHeldSession(variant === "fails to open" ? "fail" : "open");
        const start = yield* executor
          .execute(
            {
              id: `effect:${name}:provider-turn.start`,
              threadId: child,
              request: { type: "provider-turn.start", runId: followUp.id },
            } as never,
            { willRetry: false },
          )
          .pipe(
            Effect.provideService(TestSession, session.open),
            Effect.forkChild({ startImmediately: true }),
          );
        assert.isTrue(
          Option.isSome(
            yield* TestClock.withLive(
              Deferred.await(session.entered).pipe(Effect.timeoutOption("5 seconds")),
            ),
          ),
          "C's turn start reaches its provider session",
        );
        yield* takeover(predecessor, successor);
        yield* endTurn(successor);
        const anchorTaskId = (yield* thread(child)).ownership?.anchorTaskId;
        assert.isDefined(anchorTaskId);
        assert.equal(
          (yield* runOf)?.delegatedTaskId,
          anchorTaskId,
          "the move rebinds the follow-up",
        );

        yield* Deferred.succeed(session.release, undefined);
        yield* TestClock.withLive(Fiber.join(start).pipe(Effect.timeout("10 seconds")));
        if (variant === "opens and completes") {
          assert.equal((yield* runOf)?.status, "running");
          yield* replyOnChild(child, "Result after the move.");
          const runEnded = yield* awaitStoredEvent(
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === followUp.id &&
              event.payload.status === "completed",
          );
          yield* session.finish;
          assert.isTrue(Option.isSome(yield* runEnded), "the run executor ends C's follow-up");
          // The executor queued the run's checkpoint capture, which settles it for the finalizer.
          const sql = yield* SqlClient.SqlClient;
          const captureId = `effect:checkpoint.capture:${followUp.id}`;
          yield* sql`
            UPDATE orchestration_v2_effect_outbox SET status = 'cancelled', lease_owner = NULL
            WHERE status IN ('pending', 'running') AND effect_id != ${captureId}
              AND ${sql.in("thread_id", [predecessor, successor, child])}
          `;
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          const capture = yield* sql<{ readonly status: string }>`
            SELECT status FROM orchestration_v2_effect_outbox WHERE effect_id = ${captureId}
          `;
          assert.equal(capture[0]?.status, "succeeded", "the run's checkpoint capture ran");
        }
        yield* runEffects.pipe(
          Effect.provideService(FixtureThreads, [predecessor, successor, child]),
        );

        // [F] the start's and executor's writes keep the anchor binding.
        const ended = (yield* runOf)!;
        assert.equal(ended.status, variant === "fails to open" ? "failed" : "completed");
        assert.equal(
          ended.delegatedTaskId,
          anchorTaskId,
          "C's follow-up stays bound to S's anchor",
        );
        // [F] S's anchor finalizes with that run and is offered to S.
        const s = yield* orchestrator.getThreadProjection(successor);
        const anchor = s.subagents.find((task) => task.id === anchorTaskId);
        assert.notEqual(anchor?.status, "running", "S's anchor is finalized");
        assert.equal(anchor?.resultRunId, followUp.id);
        assert.isTrue(notifiable(anchor), "S is offered C's result");
        if (variant === "opens and completes") {
          assert.equal(anchor?.result, "Result after the move.");
        }
        // [F] Once S reads the result it no longer waits on C, in either shell builder.
        yield* takeResult(successor, child);
        const sqlShell = (yield* store.getShellSnapshot({ location: "active" })).threads.find(
          (row) => row.id === successor,
        )!;
        const liveShell = (yield* orchestrator.getThreadShell(successor))!;
        for (const [read, shell] of [
          ["in-memory", liveShell],
          ["sql", sqlShell],
        ] as const) {
          assert.isFalse(
            (shell.waitingOn ?? []).some((target) => target.threadId === child),
            `${read}: S does not wait on C`,
          );
          assert.isFalse(
            (shell.pendingBackgroundTasks ?? []).some((task) => task.taskId === anchorTaskId),
            `${read}: S lists no running anchor`,
          );
          assert.notEqual(shell.waitPhase, "waiting", `${read}: S's phase`);
        }
      }),
  );
});

/**
 * .23 upgrade/rollback over persisted state (plan §8), steps of scripts/takeover-compat-gate-23.ts;
 * copied into a cc15112571 worktree, the .23 steps use .23's own stores and startup. Fixture files
 * only, in T3_TAKEOVER_COMPAT_DIR; T3_TAKEOVER_COMPAT_STEP names the step.
 */
const compatDir = process.env.T3_TAKEOVER_COMPAT_DIR;
const compatStep = process.env.T3_TAKEOVER_COMPAT_STEP;
const compatFile = (name: string) => `${compatDir}/${name}`;

const withFileSystem = <A, E>(
  body: (fileSystem: FileSystem.FileSystem) => Effect.Effect<A, E, never>,
) => Effect.flatMap(FileSystem.FileSystem, body).pipe(Effect.provide(NodeServices.layer));
const writeJson = (name: string, value: unknown) =>
  withFileSystem((fileSystem) =>
    fileSystem.writeFileString(compatFile(name), JSON.stringify(value, null, 2)),
  );
const readJson = <A>(name: string) =>
  withFileSystem((fileSystem) => fileSystem.readFileString(compatFile(name))).pipe(
    Effect.map((text) => JSON.parse(text) as A),
  );
/** A scoped copy of a fixture database (with its WAL, if any), so a step never edits the fixture. */
const copyOfFixture = (name: string) =>
  Effect.gen(function* () {
    const target = yield* databaseFile;
    yield* withFileSystem((fileSystem) =>
      Effect.gen(function* () {
        yield* fileSystem.copyFile(compatFile(name), target);
        if (yield* fileSystem.exists(`${compatFile(name)}-wal`)) {
          yield* fileSystem.copyFile(`${compatFile(name)}-wal`, `${target}-wal`);
        }
      }),
    );
    return target;
  });

/** The task fields both builds decode, for every task of `holder` on `child`. */
const taskViews = (holder: ThreadId, child: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.getThreadProjection(holder),
  ).pipe(
    Effect.map((projection) =>
      projection.subagents
        .filter((task) => task.childThreadId === child)
        .map((task) => ({
          id: task.id,
          status: task.status,
          result: task.result,
          delivery: task.completionDelivery?.state ?? null,
        }))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    ),
  );

/** Forward outbox rows (re-armed copies included) and takeover command receipts, raw. */
const takeoverRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const forwards = yield* sql<{ readonly effect_id: string; readonly status: string }>`
    SELECT effect_id, status FROM orchestration_v2_effect_outbox
    WHERE effect_type = 'takeover.forward' ORDER BY effect_id`;
  const receipts = yield* sql<{ readonly command_id: string; readonly status: string }>`
    SELECT command_id, status FROM orchestration_command_receipts
    WHERE command_id LIKE 'takeover.%' ORDER BY command_id`;
  return {
    forwards: forwards.map((row) => ({ effectId: row.effect_id, status: row.status })),
    receipts: receipts.map((row) => ({ commandId: row.command_id, status: row.status })),
  };
});

/** Every stored event, decoded by this build's event store: the event log's replay. */
const replayEventLog = Effect.gen(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const sql = yield* SqlClient.SqlClient;
  const stored = (yield* sql<{ readonly sequence: number }>`
    SELECT sequence FROM orchestration_events WHERE aggregate_kind = 'thread'
    ORDER BY sequence`).map((row) => row.sequence);
  const latest = stored.at(-1) ?? 0;
  const decoded =
    latest === 0
      ? []
      : yield* sink.stream({ afterSequence: 0 }).pipe(
          Stream.takeUntil((event) => event.sequence >= latest),
          Stream.map((event) => event.sequence),
          Stream.runCollect,
        );
  return { stored, decoded: [...decoded] };
});

/** This build's decode of every projection row: no thread may be unreadable. */
const assertEverythingDecodes = (threadIds: ReadonlyArray<ThreadId>) =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    assert.deepEqual(yield* store.getUnreadableThreadIds(), [], "no unreadable thread");
    for (const threadId of threadIds) yield* orchestrator.getThreadProjection(threadId);
    const shells = (yield* store.getShellSnapshot({ location: "active" })).threads;
    for (const threadId of threadIds) {
      assert.isDefined(
        shells.find((shell) => shell.id === threadId),
        `shell row for ${threadId}`,
      );
    }
    const { stored, decoded } = yield* replayEventLog;
    assert.isNotEmpty(stored);
    assert.deepEqual(decoded, stored, "every stored event decodes, in order");
    return shells;
  });

/** The takeover rollback preflight (branch only) over a closed database file. */
const rollbackPreflight = (dbPath: string, now: DateTime.Utc) =>
  Effect.promise(async () => {
    const { takeoverRollbackBlockers } = await import("./takeoverRollbackPreflight.ts");
    const NodeSqlite = await import("node:sqlite");
    const database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      return takeoverRollbackBlockers(database, DateTime.formatIso(now));
    } finally {
      database.close();
    }
  });
/** Sets a fixture copy's outbox rows under `effectIdPrefix` to `status`. */
const setOutboxStatus = (dbPath: string, effectIdPrefix: string, status: string) =>
  Effect.promise(async () => {
    const NodeSqlite = await import("node:sqlite");
    const database = new NodeSqlite.DatabaseSync(dbPath);
    try {
      database
        .prepare(
          "UPDATE orchestration_v2_effect_outbox SET status = ?, lease_owner = NULL WHERE effect_id LIKE ?",
        )
        .run(status, `${effectIdPrefix}%`);
    } finally {
      database.close();
    }
  });

interface From23 {
  readonly predecessor: ThreadId;
  readonly successor: ThreadId;
  readonly child: ThreadId;
  readonly done: ThreadId;
  readonly doneTasks: ReadonlyArray<unknown>;
}
interface From24Settled {
  readonly predecessor: ThreadId;
  readonly successor: ThreadId;
  readonly child: ThreadId;
  readonly runId: RunId;
  readonly successorTasks: ReadonlyArray<unknown>;
  readonly predecessorTasks: ReadonlyArray<unknown>;
  readonly rows: Effect.Success<typeof takeoverRows>;
}

describe.runIf(compatStep === "write-23")("compat gate .23: baseline writes", () => {
  it.effect("writes .23 state: P running with a live child C, a finished child, S unproven", () =>
    Effect.gen(function* () {
      const fixture = yield* processOver(compatFile("from23.sqlite"))(
        Effect.gen(function* () {
          const s = yield* setup("c23");
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          yield* orchestrator.dispatch({
            type: "delegated_task.request",
            createdBy: "agent",
            creationSource: "mcp",
            commandId: CommandId.make("c23-delegate-done"),
            parentThreadId: s.predecessor,
            parentRunId: s.predecessorRunId,
            parentNodeId: NodeId.make(`root:${s.predecessor}`),
            task: "Finish on .23.",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            completionWake: "always",
          });
          const done = (yield* orchestrator.getThreadProjection(s.predecessor)).subagents.find(
            (task) => task.childThreadId !== null && task.childThreadId !== s.child,
          )!.childThreadId!;
          yield* replyOnChild(done, "Result on .23.");
          yield* finishChild(done);
          return {
            predecessor: s.predecessor,
            successor: s.successor,
            child: s.child,
            done,
            doneTasks: yield* taskViews(s.predecessor, done),
          } satisfies From23;
        }),
      );
      assert.equal((fixture.doneTasks[0] as { readonly result: string }).result, "Result on .23.");
      yield* writeJson("from23.json", fixture);
    }),
  );
});

describe.runIf(compatStep === "on-24")("compat gate .23: branch reads .23 and writes .24", () => {
  it.effect("(a) .24 loads .23 state; a pre-.24 successor still cannot take over", () =>
    Effect.gen(function* () {
      const fixture = yield* readJson<From23>("from23.json");
      const inProcess = processOver(yield* copyOfFixture("from23.sqlite"));
      // First .24 process over the .23 file: decode everything, then try the takeover the
      // pre-.24 S cannot prove (it has no launchedBy), before startup ends S's turn.
      yield* inProcess(
        Effect.gen(function* () {
          const ids = [fixture.predecessor, fixture.successor, fixture.child, fixture.done];
          yield* assertEverythingDecodes(ids);
          assert.isUndefined((yield* thread(fixture.successor)).launchedBy, "S is pre-.24");
          assert.deepEqual(yield* taskViews(fixture.predecessor, fixture.done), fixture.doneTasks);
          const outcome = yield* takeover(fixture.predecessor, fixture.successor);
          assert.deepInclude(outcome, { ok: false, code: "takeover_unproven" });
          assert.isUndefined((yield* thread(fixture.child)).ownership, "P keeps C");
          assert.isUndefined((yield* thread(fixture.predecessor)).continuedBy);
          assert.deepEqual((yield* takeoverRows).forwards, []);
          // A successor P launches on .24 can take over the .23 predecessor's live child.
          const launched = ThreadId.make("c23-s24");
          yield* seedThread({
            threadId: launched,
            projectId: ProjectId.make("c23-project"),
            launchedBy: fixture.predecessor,
          });
          const accepted = yield* takeover(fixture.predecessor, launched);
          assert.isTrue(accepted.ok, JSON.stringify(accepted));
          assert.equal(ownerOf(yield* thread(fixture.child)), launched);
        }),
      );
      // Second .24 process: production startup over the upgraded file keeps the .23 result.
      yield* inProcess(
        Effect.gen(function* () {
          yield* startupAfterProcessLoss;
          yield* assertEverythingDecodes([fixture.predecessor, fixture.done]);
          assert.deepEqual(yield* taskViews(fixture.predecessor, fixture.done), fixture.doneTasks);
        }),
      );
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("(b, c) writes settled takeover state; the rollback preflight allows it", () =>
    Effect.gen(function* () {
      const file = compatFile("from24-settled.sqlite");
      const inProcess = processOver(file);
      // Process A: takeover, C's result through G, five failed forward tries; then A dies.
      const s = yield* inProcess(
        Effect.gen(function* () {
          const s = yield* setup("c24");
          yield* replyOnChild(s.child, "Result of a.");
          probe.beforeForwardCommit = () => Effect.fail("injected fault");
          const runId = yield* staleRouteResult(s);
          probe.beforeForwardCommit = () => Effect.fail("injected fault");
          yield* runEffects;
          resetProbe();
          assert.lengthOf(yield* openObligations(s.child), 1);
          return { ...s, runId };
        }),
      );
      // Process B: startup repairs once, fails once, re-arms; the worker records on S.
      const fixture = yield* inProcess(
        Effect.gen(function* () {
          let failures = 1;
          probe.beforeForwardCommit = () =>
            failures-- > 0 ? Effect.fail("transient fault") : Effect.void;
          yield* startupAfterProcessLoss;
          resetProbe();
          const recorded = yield* recordedTask(s.successor, s.child, s.runId);
          assert.equal(recorded?.result, "Result of a.");
          assert.deepEqual(yield* openObligations(s.child), []);
          const rows = yield* takeoverRows;
          // Settled forward rows of both kinds stay behind: failed re-armed copies and a success.
          assert.isTrue(
            rows.forwards.some((row) => row.status === "failed"),
            "a failed row",
          );
          assert.isTrue(
            rows.forwards.some((row) => row.status === "succeeded"),
            "a success",
          );
          assert.isNotEmpty(rows.receipts, "forward receipts");
          return {
            predecessor: s.predecessor,
            successor: s.successor,
            child: s.child,
            runId: s.runId,
            successorTasks: yield* taskViews(s.successor, s.child),
            predecessorTasks: yield* taskViews(s.predecessor, s.child),
            rows,
          } satisfies From24Settled;
        }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
      );
      yield* writeJson("from24-settled.json", fixture);
      // (c) settled rows may stay: nothing live, pending or owed.
      assert.deepEqual(yield* rollbackPreflight(file, yield* DateTime.now), []);
    }).pipe(Effect.ensuring(Effect.sync(resetProbe))),
  );

  it.effect("(c) the rollback preflight rejects live, pending, owed and attempting work", () =>
    Effect.gen(function* () {
      const file = compatFile("from24-open.sqlite");
      const { takeoverTransferId } = yield* Effect.promise(() => import("./ThreadTakeover.ts"));
      const fixture = yield* processOver(file)(
        Effect.gen(function* () {
          // A migrated child still running.
          const live = yield* setup("c24o-live");
          assert.isTrue((yield* takeover(live.predecessor, live.successor)).ok);
          // A result through G whose forward row is pending and whose obligation is open.
          const owed = yield* setup("c24o-owed");
          yield* replyOnChild(owed.child, "Owed result.");
          const runId = yield* staleRouteResult(owed);
          const taskId = (yield* predecessorTask(owed.predecessor, owed.child)).id;
          assert.equal((yield* forwardRows(taskId, runId)).current?.status, "pending");
          // A takeover attempt still before its deadline.
          const attempting = yield* setup("c24o-attempt");
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const now = yield* DateTime.now;
          yield* orchestrator.dispatch({
            type: "thread.takeover.begin",
            commandId: CommandId.make("c24o-attempt-begin"),
            threadId: attempting.predecessor,
            successorThreadId: attempting.successor,
            transferId: takeoverTransferId(
              attempting.predecessor,
              attempting.successor,
              CommandId.make(`launch:${attempting.successor}`),
            ),
            attempt: 1,
            deadlineAt: DateTime.add(now, { seconds: 30 }),
          } as never);
          return { live, owed, forwardId: `effect:takeover.forward:${taskId}:${runId}` };
        }),
      ).pipe(Effect.ensuring(Effect.sync(resetProbe)));
      const now = yield* DateTime.now;
      const kinds = (blockers: ReadonlyArray<{ readonly kind: string }>) =>
        [...new Set(blockers.map((blocker) => blocker.kind))].toSorted();
      const blockers = yield* rollbackPreflight(file, now);
      assert.deepEqual(kinds(blockers), [
        "live_migrated_child",
        "open_obligation",
        "pending_forward",
        "takeover_attempting",
      ]);
      assert.isTrue(
        blockers.some(
          (blocker) =>
            blocker.kind === "live_migrated_child" && blocker.childThreadId === fixture.live.child,
        ),
        "the running migrated child",
      );
      assert.isTrue(
        blockers.some(
          (blocker) =>
            blocker.kind === "open_obligation" && blocker.childThreadId === fixture.owed.child,
        ),
        "the owed forward",
      );
      // A failed or succeeded forward row with the obligation still open still blocks.
      for (const status of ["failed", "succeeded"] as const) {
        const copy = yield* copyOfFixture("from24-open.sqlite");
        yield* setOutboxStatus(copy, fixture.forwardId, status);
        const after = yield* rollbackPreflight(copy, now);
        assert.notInclude(kinds(after), "pending_forward", status);
        assert.isTrue(
          after.some(
            (blocker) =>
              blocker.kind === "open_obligation" && blocker.childThreadId === fixture.owed.child,
          ),
          `a ${status} row with its obligation open`,
        );
      }
      // Past its deadline an attempt reads as timed out and no longer blocks.
      assert.notInclude(
        kinds(yield* rollbackPreflight(file, DateTime.add(now, { seconds: 31 }))),
        "takeover_attempting",
      );
      yield* writeJson("from24-open.json", {
        liveChild: fixture.live.child,
        owedChild: fixture.owed.child,
        blockers,
      });
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(resetProbe))),
  );
});

describe.runIf(compatStep === "read-24")("compat gate .23: baseline reads .24 state", () => {
  it.effect("(b) .23 decodes, replays and keeps completed takeover state, twice", () =>
    Effect.gen(function* () {
      const fixture = yield* readJson<From24Settled>("from24-settled.json");
      const inProcess = processOver(yield* copyOfFixture("from24-settled.sqlite"));
      const ids = [fixture.predecessor, fixture.successor, fixture.child];
      for (const round of [1, 2]) {
        yield* inProcess(
          Effect.gen(function* () {
            yield* startupAfterProcessLoss;
            const shells = yield* assertEverythingDecodes(ids);
            // Receipts and results are preserved: S keeps C's result, P its moved task.
            assert.deepEqual(
              yield* taskViews(fixture.successor, fixture.child),
              fixture.successorTasks,
              `round ${round}: S's record`,
            );
            assert.deepEqual(
              yield* taskViews(fixture.predecessor, fixture.child),
              fixture.predecessorTasks,
              `round ${round}: P's task`,
            );
            assert.deepEqual(
              yield* takeoverRows,
              fixture.rows,
              `round ${round}: forward rows and receipts`,
            );
            // .23 knows no owner: it shows C under its lineage parent P, as plan §7 says.
            const childShell = shells.find((shell) => shell.id === fixture.child)!;
            assert.equal(childShell.lineage.parentThreadId, fixture.predecessor);
            assert.isFalse("ownerThreadId" in childShell, "the owner field is not .23's");
          }),
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect("records what .23 does with the unsettled state the preflight rejects", () =>
    Effect.gen(function* () {
      const fixture = yield* readJson<{ readonly owedChild: ThreadId }>("from24-open.json");
      const observed = yield* processOver(yield* copyOfFixture("from24-open.sqlite"))(
        Effect.gen(function* () {
          const startup = yield* Effect.exit(startupAfterProcessLoss);
          const owners = yield* Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
            orchestrator.getThreadProjection(fixture.owedChild),
          );
          return {
            startup: startup._tag,
            forwards: (yield* takeoverRows).forwards,
            owedChildParent: owners.thread.lineage.parentThreadId,
          };
        }),
      );
      // Evidence only (plan §8 "[G] baseline-replay test records the actual .23 behaviour"):
      // .23 has no forward handler and no owner, so an owed result stays unforwarded.
      yield* writeJson("observed-23-on-open.json", observed);
      assert.isTrue(
        observed.forwards.every((row) => row.status !== "succeeded"),
        ".23 never completes a forward",
      );
    }).pipe(Effect.scoped),
  );
});

/**
 * Automatic takeover: a successor launched with t3_thread_launch takes over once its run is
 * active, without calling t3_thread_takeover. Its debug lines mark each milestone.
 */
const autoLogListeners = new Set<(message: string, fields: unknown) => void>();
const autoLogger = Logger.make(({ message }) => {
  const parts = Array.isArray(message) ? message : [message];
  const first = String(parts[0]);
  if (first.startsWith("Auto takeover") || first.startsWith("Superseded"))
    for (const listener of autoLogListeners) listener(first, parts[1]);
});
const layerAutoTest = makeLayerTest(SqlitePersistence.layerMemory, {
  enabled: true,
  attempts: 5,
  retrySpacingMs: 1_000,
}).pipe(
  Layer.provideMerge(Logger.layer([autoLogger], { mergeWithExisting: false })),
  Layer.provideMerge(Layer.succeed(References.MinimumLogLevel, "Debug")),
);

/** Started before an action: completes once the automatic takeover logs `line`. */
const autoLogged = (line: string) =>
  Effect.gen(function* () {
    const seen = yield* Deferred.make<void>();
    const listener = (message: string) => {
      if (message === line) Deferred.doneUnsafe(seen, Effect.void);
    };
    autoLogListeners.add(listener);
    return TestClock.withLive(Deferred.await(seen).pipe(Effect.timeoutOption("5 seconds"))).pipe(
      Effect.map(Option.isSome),
      Effect.ensuring(Effect.sync(() => autoLogListeners.delete(listener))),
    );
  });

/** Started before an action: completes once P records S's takeover as effective. */
const takeoverEffective = (predecessor: ThreadId, successor: ThreadId) =>
  awaitStoredEvent(
    (event) =>
      event.type === "thread.metadata-updated" &&
      event.threadId === predecessor &&
      (event.payload as Thread).continuedBy?.threadId === successor &&
      (event.payload as Thread).continuedBy?.state === "effective",
  );

/** P (with its app-owned child C unless told), then S (launched by P unless told) running. */
const setupAuto = (
  name: string,
  options: {
    readonly child?: boolean;
    readonly launched?: boolean;
    readonly holdPredecessor?: boolean;
    /** S is launched with `successorOf` P. */
    readonly successorOf?: boolean;
    /** P and S were both launched by this coordinator instead of S by P. */
    readonly coordinator?: ThreadId;
  } = {},
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projectId = ProjectId.make(`${name}-project`);
    const predecessor = ThreadId.make(`${name}-p`);
    const successor = ThreadId.make(`${name}-s`);
    const parent = yield* seedThread({
      threadId: predecessor,
      projectId,
      createProject: true,
      ...(options.coordinator === undefined ? {} : { launchedBy: options.coordinator }),
    });
    let child: ThreadId | undefined;
    if (options.child !== false) {
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make(`${name}-delegate`),
        parentThreadId: predecessor,
        parentRunId: parent.runId,
        parentNodeId: parent.rootNodeId,
        task: "Investigate the migration.",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      child = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (candidate) => candidate.childThreadId !== null,
      )!.childThreadId!;
    }
    // A launch with `successorOf` folds P under its own lock, so P is held once S exists.
    const holdAfterCreate = options.holdPredecessor === true && options.successorOf === true;
    let release: Effect.Effect<void> = Effect.void;
    if (options.holdPredecessor === true && !holdAfterCreate)
      release = yield* holdLocks([predecessor]);
    yield* seedThread({
      ...(holdAfterCreate
        ? {
            afterCreate: Effect.gen(function* () {
              release = yield* holdLocks([predecessor]);
            }),
          }
        : {}),
      threadId: successor,
      projectId,
      ...(options.launched === false ? {} : { launchedBy: options.coordinator ?? predecessor }),
      ...(options.successorOf === true ? { succeeds: predecessor } : {}),
    });
    return { predecessor, successor, child: child!, release: Effect.suspend(() => release) };
  });

it.layer(layerAutoTest)("automatic takeover when a launched successor starts", (it) => {
  it.effect("a successor created with successorOf queues a browser-tab copy at creation", () =>
    Effect.gen(function* () {
      const { successor } = yield* setupAuto("autopc", { successorOf: true });
      assert.include(
        yield* previewCloneEffects(successor),
        `effect:seed-create:${successor}:preview.clone`,
      );
    }),
  );

  it.effect("moves the children once the successor's run is active; a manual call agrees", () =>
    Effect.gen(function* () {
      const effective = yield* takeoverEffective(
        ThreadId.make("auto1-p"),
        ThreadId.make("auto1-s"),
      );
      const { predecessor, successor, child } = yield* setupAuto("auto1", { successorOf: true });
      assert.isTrue(Option.isSome(yield* effective), "the takeover became effective by itself");
      assert.equal(ownerOf(yield* thread(child)), successor);
      assert.equal(
        (yield* thread(predecessor)).supersededBy?.threadId,
        successor,
        "folded by the launch with successorOf",
      );
      const transferId = (yield* thread(predecessor)).continuedBy!.transferId;
      // A later manual call returns the same effective transfer and moves nothing twice.
      const manual = yield* takeover(predecessor, successor);
      assert.isTrue(manual.ok);
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor, "manual folds");
      if (manual.ok) {
        assert.equal(manual.result.transferId, transferId);
        assert.deepEqual(
          manual.result.migrated.map((entry) => entry.childThreadId),
          [child],
        );
      }
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const moved = (yield* orchestrator.getThreadProjection(predecessor)).subagents.filter(
        (task) => task.transferredTo !== undefined,
      );
      assert.equal(moved.length, 1);
      assert.equal((yield* thread(child)).ownership?.transferId, transferId);
    }),
  );

  it.effect("records nothing when the predecessor owns no children", () =>
    Effect.gen(function* () {
      const skipped = yield* autoLogged("Auto takeover skipped: the predecessor owns no children");
      const { predecessor, successor } = yield* setupAuto("auto2", {
        child: false,
        successorOf: true,
      });
      assert.isTrue(yield* skipped);
      assert.isUndefined((yield* thread(predecessor)).continuedBy);
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
    }),
  );

  it.effect("a plain launch moves nothing: live and finished children stay with the launcher", () =>
    Effect.gen(function* () {
      const skipped = yield* autoLogged("Auto takeover skipped: not launched as a successor");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { predecessor, successor, child } = yield* setupAuto("auto5");
      assert.isTrue(yield* skipped);
      // A second, finished child next to the live one.
      const parent = (yield* orchestrator.getThreadProjection(predecessor)).runs[0]!;
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("auto5-delegate-2"),
        parentThreadId: predecessor,
        parentRunId: parent.id,
        parentNodeId: parent.rootNodeId!,
        task: "Second job.",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      const finished = (yield* orchestrator.getThreadProjection(predecessor)).subagents.find(
        (task) => task.childThreadId !== null && task.childThreadId !== child,
      )!.childThreadId!;
      yield* finishChild(finished);
      const checked = yield* supersededChecked(predecessor);
      yield* endChildRun(predecessor);
      assert.isTrue(yield* checked);
      const launcher = yield* thread(predecessor);
      assert.isUndefined(launcher.continuedBy, "nothing was taken over");
      assert.isUndefined((yield* thread(successor)).continues);
      assert.isUndefined(launcher.supersededBy);
      assert.isNull(launcher.settledAt);
      assert.equal(ownerOf(yield* thread(child)), predecessor);
      assert.equal(ownerOf(yield* thread(finished)), predecessor);
      assert.isUndefined((yield* thread(child)).ownership);
    }),
  );

  it.effect("leaves the children of a thread that did not launch the starting one", () =>
    Effect.gen(function* () {
      const skipped = yield* autoLogged("Auto takeover skipped: not launched as a successor");
      const { predecessor, child } = yield* setupAuto("auto3", { launched: false });
      assert.isTrue(yield* skipped);
      assert.isUndefined((yield* thread(predecessor)).continuedBy);
      assert.equal(ownerOf(yield* thread(child)), predecessor);
    }),
  );

  it.effect("retries while the predecessor stays busy, then takes over", () =>
    Effect.gen(function* () {
      const trying = yield* autoLogged("Auto takeover trying");
      const retrying = yield* autoLogged("Auto takeover retries while the predecessor is busy");
      const { predecessor, successor, child, release } = yield* setupAuto("auto4", {
        holdPredecessor: true,
        successorOf: true,
      });
      assert.isTrue(yield* trying);
      // Past the try's deadline with the predecessor's lock held: it times out and waits to retry.
      yield* TestClock.adjust("31 seconds");
      assert.isTrue(yield* retrying);
      assert.isUndefined((yield* thread(predecessor)).continuedBy);
      assert.equal(ownerOf(yield* thread(child)), predecessor);
      yield* release;
      const effective = yield* takeoverEffective(predecessor, successor);
      yield* TestClock.adjust("2 seconds");
      assert.isTrue(Option.isSome(yield* effective), "the retry took over");
      assert.equal(ownerOf(yield* thread(child)), successor);
    }),
  );
});

/** A delegated child of `parent`, started by `parent` itself. */
const delegateFrom = (parent: ThreadId, commandId: string, parentRunId?: RunId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const { runs } = yield* orchestrator.getThreadProjection(parent);
    const run = runs.find((row) => parentRunId === undefined || row.id === parentRunId)!;
    const before = new Set(
      (yield* orchestrator.getThreadProjection(parent)).subagents.map((task) => task.childThreadId),
    );
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      createdBy: "agent",
      creationSource: "mcp",
      commandId: CommandId.make(commandId),
      parentThreadId: parent,
      parentRunId: run.id,
      parentNodeId: run.rootNodeId!,
      task: "Own work.",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: "always",
    });
    return (yield* orchestrator.getThreadProjection(parent)).subagents.find(
      (task) => task.childThreadId !== null && !before.has(task.childThreadId),
    )!.childThreadId!;
  });

it.layer(layerAutoTest)("reclaiming children a non-successor took over", (it) => {
  it.effect("hands back what the thread was robbed of, keeps B's own, clears the link", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      // A plain launch of B by A, which owns child C.
      const { predecessor: a, successor: b, child } = yield* setupAuto("rec1");
      const own = yield* delegateFrom(b, "rec1-own");
      // The old bug's state: B took over A's children through the launcher link (manual call).
      const taken = yield* takeover(a, b);
      assert.isTrue(taken.ok);
      assert.equal(ownerOf(yield* thread(child)), b);
      assert.equal((yield* thread(a)).continuedBy?.threadId, b);
      assert.equal((yield* thread(b)).continues?.threadId, a);
      const transferId = (yield* thread(a)).continuedBy!.transferId;
      // A stranger cannot take B's work, a launcher's stranger neither.
      const stranger = ThreadId.make("rec1-x");
      yield* seedThread({ threadId: stranger, projectId: ProjectId.make("rec1-project") });
      const refused = yield* takeover(b, stranger);
      assert.isFalse(refused.ok);
      assert.equal(ownerOf(yield* thread(child)), b);
      // A reclaims.
      const reclaimed = yield* takeover(b, a);
      assert.isTrue(reclaimed.ok);
      if (reclaimed.ok) {
        assert.deepEqual(
          reclaimed.result.migrated.map((entry) => entry.childThreadId),
          [child],
          "only the child B received moved back",
        );
      }
      assert.equal(ownerOf(yield* thread(child)), a);
      assert.equal(ownerOf(yield* thread(own)), b, "B's own child stays with B");
      const after = {
        a: yield* thread(a),
        b: yield* thread(b),
      };
      assert.equal(after.a.continuedBy?.state, "timed_out", "no live link on A");
      assert.equal(after.b.continuedBy?.state, "timed_out", "no live link on B");
      assert.isUndefined(after.b.continues);
      assert.isUndefined(after.a.continues);
      // Removed, not null: null would mean "brought back by the user" and block a later fold.
      assert.isUndefined(after.a.supersededBy, "A is no longer folded under B");
      assert.isNull(after.b.supersededBy ?? null);
      assert.notEqual((yield* thread(child)).ownership?.transferId, transferId);
      // A holds a live task for C again; B's own task is untouched.
      const aTasks = (yield* orchestrator.getThreadProjection(a)).subagents.filter(
        (task) => task.childThreadId === child && task.transferredTo === undefined,
      );
      assert.equal(aTasks.length, 1);
      const bOwn = (yield* orchestrator.getThreadProjection(b)).subagents.filter(
        (task) => task.childThreadId === own,
      );
      assert.isTrue(bOwn.every((task) => task.transferredTo === undefined));
      // Nothing left to reclaim, and a later real handoff is not blocked as a conflict.
      const again = yield* takeover(b, a);
      assert.isFalse(again.ok);
      const handoff = yield* takeover(a, b);
      assert.isTrue(handoff.ok, "a later takeover of A by B is not blocked as a conflict");
      assert.equal(
        (yield* thread(a)).supersededBy?.threadId,
        b,
        "a later real handoff folds A again",
      );
    }),
  );

  it.effect("task Stop accepts the returned anchor after a reclaim", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setupAuto("stop-reclaim");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      assert.isTrue((yield* takeover(successor, predecessor)).ok);
      const subagentId = (yield* thread(child)).ownership!.anchorTaskId;
      const before = (yield* orchestrator.getThreadProjection(child)).runs.at(-1)!;
      const runId = before.id;
      const displaced = yield* orchestrator
        .dispatch({
          type: "thread.stop",
          commandId: CommandId.make("stop-reclaim-displaced"),
          threadId: child,
          subagentTarget: { ownerThreadId: successor, subagentId, runId },
        })
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(displaced));
      assert.deepEqual((yield* orchestrator.getThreadProjection(child)).runs.at(-1), before);
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("stop-reclaim-owner"),
        threadId: child,
        subagentTarget: { ownerThreadId: predecessor, subagentId, runId },
      });
      const stopped = (yield* orchestrator.getThreadProjection(child)).runs.at(-1)!;
      assert.equal(stopped.status, "interrupted");
    }),
  );

  it.effect("a real successor (successorOf) cannot be reclaimed from", () =>
    Effect.gen(function* () {
      const effective = yield* takeoverEffective(ThreadId.make("rec2-p"), ThreadId.make("rec2-s"));
      const { predecessor, successor, child } = yield* setupAuto("rec2", { successorOf: true });
      assert.isTrue(Option.isSome(yield* effective));
      const reclaim = yield* takeover(successor, predecessor);
      assert.isFalse(reclaim.ok);
      assert.equal(ownerOf(yield* thread(child)), successor);
      assert.equal((yield* thread(predecessor)).continuedBy?.threadId, successor);
    }),
  );
});

/** Rows a thread holds for takeover anchors: their tasks, nodes and turn items. */
const anchorRows = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projection = yield* orchestrator.getThreadProjection(threadId);
    const anchored = (id: string) => id.startsWith("takeover:");
    return {
      tasks: projection.subagents.filter((row) => anchored(row.id)).map((row) => String(row.id)),
      nodes: projection.nodes.filter((row) => anchored(row.id)).map((row) => String(row.id)),
      items: projection.turnItems.filter((row) => anchored(row.id)).map((row) => String(row.id)),
    };
  });

it.layer(layerAutoTest)(
  "a takeover moves an earlier takeover's anchor instead of copying it",
  (it) => {
    it.effect("keeps one anchor per child across a chain and a reclaim round trip", () =>
      Effect.gen(function* () {
        const { predecessor: a, successor: b, child } = yield* setupAuto("mv1");
        const c = ThreadId.make("mv1-c");
        yield* seedThread({ threadId: c, projectId: ProjectId.make("mv1-project"), launchedBy: b });
        // The child started before the handoffs, so its anchor's startedAt is not a commit time.
        yield* TestClock.adjust("1 second");
        assert.isTrue((yield* takeover(a, b)).ok);
        const anchorId = String((yield* thread(child)).ownership!.anchorTaskId);
        assert.deepEqual(yield* anchorRows(b), {
          tasks: [anchorId],
          nodes: [anchorId],
          items: [anchorId],
        });
        // B hands on to C: the anchor moves with the child, under the same id.
        const chained = yield* takeover(b, c);
        assert.isTrue(chained.ok);
        assert.equal((yield* thread(child)).ownership?.anchorTaskId, anchorId);
        assert.equal(ownerOf(yield* thread(child)), c);
        assert.deepEqual(yield* anchorRows(c), {
          tasks: [anchorId],
          nodes: [anchorId],
          items: [anchorId],
        });
        assert.deepEqual(yield* anchorRows(b), { tasks: [], nodes: [], items: [] });
        if (chained.ok)
          assert.deepEqual(chained.result.migrated, [
            { childThreadId: child, taskId: NodeId.make(anchorId) },
          ]);
        // The result B and C report is repeatable: a second call answers the same.
        const repeated = yield* takeover(b, c);
        assert.isTrue(repeated.ok);
        if (repeated.ok)
          assert.deepEqual(repeated.result.migrated, [
            { childThreadId: child, taskId: NodeId.make(anchorId) },
          ]);
      }),
    );

    it.effect("a reclaim and a later handoff reuse the one anchor", () =>
      Effect.gen(function* () {
        const { predecessor: a, successor: b, child } = yield* setupAuto("mv2");
        assert.isTrue((yield* takeover(a, b)).ok);
        const anchorId = String((yield* thread(child)).ownership!.anchorTaskId);
        const countAnchors = Effect.gen(function* () {
          const rows = yield* Effect.forEach([a, b], anchorRows);
          return {
            tasks: rows.flatMap((row) => row.tasks),
            nodes: rows.flatMap((row) => row.nodes),
            items: rows.flatMap((row) => row.items),
          };
        });
        const once = { tasks: [anchorId], nodes: [anchorId], items: [anchorId] };
        assert.deepEqual(yield* countAnchors, once);
        // B hands the child back: the anchor returns to A under its id.
        const reclaimed = yield* takeover(b, a);
        assert.isTrue(reclaimed.ok);
        assert.equal(ownerOf(yield* thread(child)), a);
        assert.equal((yield* thread(child)).ownership?.anchorTaskId, anchorId);
        assert.deepEqual(yield* anchorRows(a), once);
        if (reclaimed.ok)
          assert.deepEqual(reclaimed.result.migrated, [
            { childThreadId: child, taskId: NodeId.make(anchorId) },
          ]);
        // A later handoff moves it again; the rows never multiply.
        assert.isTrue((yield* takeover(a, b)).ok);
        assert.deepEqual(yield* countAnchors, once);
        assert.deepEqual(yield* anchorRows(b), once);
      }),
    );

    it.effect("a delivered result on a moved anchor is not finalized or woken again", () =>
      Effect.gen(function* () {
        const { predecessor: a, successor: b, child } = yield* setupAuto("mv3");
        const c = ThreadId.make("mv3-c");
        yield* seedThread({ threadId: c, projectId: ProjectId.make("mv3-project"), launchedBy: b });
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        assert.isTrue((yield* takeover(a, b)).ok);
        // The child's run reports to B's anchor; B receives the result before handing on.
        yield* finishChild(child);
        const received = (yield* orchestrator.getThreadProjection(b)).subagents.find(
          (task) => task.childThreadId === child,
        )!;
        yield* orchestrator.dispatch({
          type: "delegated_task.completion-delivery.acknowledge",
          commandId: CommandId.make("mv3-ack"),
          parentThreadId: b,
          taskId: received.id,
          observedByRunId: (yield* orchestrator.getThreadProjection(b)).runs[0]!.id,
        });
        // The second handoff comes later: the finished child must not take its time (D579).
        yield* TestClock.adjust("1 second");
        assert.isTrue((yield* takeover(b, c)).ok);
        const settled = (yield* orchestrator.getThreadProjection(c)).subagents.find(
          (task) => task.childThreadId === child,
        )!;
        assert.equal(settled.completionDelivery?.state, "disposed");
        // Finished, not current work: same status, start and finish as on B, so it sorts by its
        // real finish and reads its real date on C.
        assert.equal(settled.status, received.status);
        assert.deepEqual(settled.startedAt, received.startedAt);
        assert.deepEqual(settled.completedAt, received.completedAt);
        const toC = Effect.map(
          orchestrator.getThreadProjection(child),
          (projection) =>
            projection.contextTransfers.filter(
              (transfer) => transfer.type === "subagent_result" && transfer.targetThreadId === c,
            ).length,
        );
        // C holds the record that its anchor has the result, so recovery has nothing to finalize.
        assert.equal(yield* toC, 1);
        const runsBefore = (yield* orchestrator.getThreadProjection(c)).runs.length;
        yield* orchestrator.recoverDelegatedTasks;
        const after = (yield* orchestrator.getThreadProjection(c)).subagents.find(
          (task) => task.childThreadId === child,
        )!;
        assert.deepEqual(after, settled);
        assert.equal(yield* toC, 1);
        assert.equal((yield* orchestrator.getThreadProjection(c)).runs.length, runsBefore);
      }),
    );
  },
);

/** Started before an action: once `successor`'s auto takeover ended, the successors still in flight. */
const autoTakeoverEnded = (successor: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const ended = yield* Deferred.make<void>();
    const listener = (message: string, fields: unknown) => {
      if (
        message === "Auto takeover ended" &&
        (fields as { readonly successorThreadId?: unknown } | undefined)?.successorThreadId ===
          successor
      )
        Deferred.doneUnsafe(ended, Effect.void);
    };
    autoLogListeners.add(listener);
    return TestClock.withLive(Deferred.await(ended).pipe(Effect.timeout("5 seconds"))).pipe(
      Effect.andThen(orchestrator.autoTakeoversInFlight),
      Effect.ensuring(Effect.sync(() => autoLogListeners.delete(listener))),
    );
  });

it.layer(layerAutoTest)("automatic takeover keeps only in-flight successors in memory", (it) => {
  it.effect("is empty after a success and after each skip", () =>
    Effect.gen(function* () {
      const succeeded = yield* autoTakeoverEnded(ThreadId.make("mem1-s"));
      const { predecessor, successor, child } = yield* setupAuto("mem1", { successorOf: true });
      // Only the moved child's rebound run may still run its own (skipped) check.
      const inFlight = yield* succeeded;
      assert.isTrue(
        inFlight.every((threadId) => threadId === child),
        `after success: ${inFlight.join(", ")}`,
      );
      assert.equal((yield* thread(predecessor)).continuedBy?.threadId, successor);
      const noChildren = yield* autoTakeoverEnded(ThreadId.make("mem2-s"));
      yield* setupAuto("mem2", { child: false, successorOf: true });
      assert.deepEqual(yield* noChildren, [], "after a skip");
      const notLaunched = yield* autoTakeoverEnded(ThreadId.make("mem3-s"));
      yield* setupAuto("mem3", { launched: false });
      assert.deepEqual(yield* notLaunched, [], "after an unlaunched thread");
    }),
  );

  it.effect("is empty after the retries, then retries once the predecessor's run ends", () =>
    Effect.gen(function* () {
      const gaveUp = yield* autoLogged("Auto takeover retries when the predecessor's run ends");
      const ended = yield* autoTakeoverEnded(ThreadId.make("mem4-s"));
      const trying = yield* autoLogged("Auto takeover trying");
      const { predecessor, child, release } = yield* setupAuto("mem4", {
        holdPredecessor: true,
        successorOf: true,
      });
      assert.isTrue(yield* trying);
      // Five tries, each past its 30 s deadline, with 1 s spacing between them.
      for (let attempt = 0; attempt < 5; attempt++) {
        yield* TestClock.adjust("31 seconds");
        yield* TestClock.adjust("1 second");
      }
      assert.isTrue(yield* gaveUp);
      assert.deepEqual(yield* ended, [], "after exhaustion");
      assert.equal(ownerOf(yield* thread(child)), predecessor);
      yield* release;
      const effective = yield* takeoverEffective(predecessor, ThreadId.make("mem4-s"));
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* effective), "the predecessor's ended run retried it");
      assert.equal(ownerOf(yield* thread(child)), ThreadId.make("mem4-s"));
    }),
  );
});

/** Started before an action: completes once a superseded-settle check of `threadId` ended. */
const supersededChecked = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const seen = yield* Deferred.make<void>();
    const listener = (message: string, fields: unknown) => {
      if (
        message === "Superseded settle check ended" &&
        (fields as { readonly threadId?: unknown } | undefined)?.threadId === threadId
      )
        Deferred.doneUnsafe(seen, Effect.void);
    };
    autoLogListeners.add(listener);
    return TestClock.withLive(Deferred.await(seen).pipe(Effect.timeoutOption("5 seconds"))).pipe(
      Effect.map(Option.isSome),
      Effect.ensuring(Effect.sync(() => autoLogListeners.delete(listener))),
    );
  });

/** A pending question on P's latest run, as a provider records one. */
const pendingRequestOn = (threadId: ThreadId, requestId: string, status = "pending" as const) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`${requestId}:${status}`),
          type: "runtime-request.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: RuntimeRequestId.make(requestId),
            nodeId: run.rootNodeId!,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input",
            status,
            responseCapability: { type: "message" },
            createdAt: now,
            resolvedAt: null,
          },
        },
      ],
    });
  });

it.layer(layerAutoTest)(
  "a successor launched with successorOf supersedes its predecessor",
  (it) => {
    it.effect("folds a running predecessor at once and settles it once its run ends", () =>
      Effect.gen(function* () {
        const predecessor = ThreadId.make("sup1-p");
        const { successor } = yield* setupAuto("sup1", { child: false, successorOf: true });
        const folded = yield* thread(predecessor);
        assert.equal(folded.supersededBy?.threadId, successor, "folded at launch");
        assert.isNull(folded.settledAt, "still running, so not settled");
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        assert.equal(
          (yield* orchestrator.getThreadShell(predecessor))?.supersededBy?.threadId,
          successor,
        );
        const settled = yield* awaitStoredEvent(
          (event) => event.type === "thread.settled" && event.threadId === predecessor,
        );
        yield* endChildRun(predecessor);
        assert.isTrue(Option.isSome(yield* settled), "settled once its run ended");
        const settledAt = (yield* thread(predecessor)).settledAt;
        assert.isNotNull(settledAt);
        // Another ended run changes nothing: the settle is one command per run.
        const checked = yield* supersededChecked(predecessor);
        yield* endChildRun(predecessor, "failed");
        assert.isTrue(yield* checked);
        assert.deepEqual((yield* thread(predecessor)).settledAt, settledAt);
      }),
    );

    it.effect("refuses a thread that succeeds itself and creates nothing", () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make("sup-self");
        yield* seedThread({
          threadId: ThreadId.make("sup-self-project-p"),
          projectId: ProjectId.make("sup-self-project"),
          createProject: true,
        });
        const before = yield* sink.latestSequence();
        const exit = yield* orchestrator
          .dispatch({
            type: "thread.create",
            createdBy: "agent",
            creationSource: "mcp",
            commandId: CommandId.make("sup-self-create"),
            threadId,
            projectId: ProjectId.make("sup-self-project"),
            title: "Self",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            succeeds: {
              threadId,
              commandId: CommandId.make("sup-self-create"),
              at: yield* DateTime.now,
            },
          } as never)
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(exit));
        assert.equal(yield* sink.latestSequence(), before, "nothing written");
      }),
    );

    it.effect("leaves a predecessor with a pending request unsettled", () =>
      Effect.gen(function* () {
        const predecessor = ThreadId.make("sup2-p");
        yield* setupAuto("sup2", { child: false, successorOf: true });
        yield* pendingRequestOn(predecessor, "sup2-request");
        const waits = yield* autoLogged("Superseded thread waits on a pending request");
        yield* endChildRun(predecessor);
        assert.isTrue(yield* waits);
        assert.isNull((yield* thread(predecessor)).settledAt);
      }),
    );

    it.effect("an unsettled predecessor is shown again and not settled by its successor", () =>
      Effect.gen(function* () {
        const predecessor = ThreadId.make("sup3-p");
        yield* setupAuto("sup3", { child: false, successorOf: true });
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.unsettle",
          commandId: CommandId.make("sup3-unsettle"),
          threadId: predecessor,
        } as never);
        assert.isNull((yield* thread(predecessor)).supersededBy);
        assert.isNull((yield* orchestrator.getThreadShell(predecessor))?.supersededBy);
        const checked = yield* supersededChecked(predecessor);
        yield* endChildRun(predecessor);
        assert.isTrue(yield* checked);
        assert.isNull((yield* thread(predecessor)).settledAt);
      }),
    );

    it.effect("a coordinator's successorOf moves the predecessor's children to the successor", () =>
      Effect.gen(function* () {
        const effective = yield* takeoverEffective(
          ThreadId.make("sup4-p"),
          ThreadId.make("sup4-s"),
        );
        const { predecessor, successor, child } = yield* setupAuto("sup4", {
          successorOf: true,
          coordinator: ThreadId.make("sup4-c"),
        });
        assert.isTrue(Option.isSome(yield* effective), "S took over P, not the coordinator");
        assert.equal(ownerOf(yield* thread(child)), successor);
        assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
      }),
    );
  },
);

/** A question or command approval open on the thread's latest run, with the item that shows it. */
const openRequestOn = (threadId: ThreadId, requestId: string, kind: "user_input" | "command") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
    const nodeId = run.rootNodeId!;
    const base = {
      id: TurnItemId.make(`${requestId}-item`),
      threadId,
      runId: run.id,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 900,
      status: "waiting",
      title: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
      requestId: RuntimeRequestId.make(requestId),
    } as const;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`${requestId}:pending`),
          type: "runtime-request.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: RuntimeRequestId.make(requestId),
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind,
            status: "pending",
            responseCapability: { type: "message" },
            createdAt: now,
            resolvedAt: null,
          },
        },
        {
          id: EventId.make(`${requestId}:item`),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          nodeId,
          occurredAt: now,
          payload:
            kind === "user_input"
              ? {
                  ...base,
                  type: "user_input_request",
                  questions: [
                    {
                      id: "target",
                      header: "Target",
                      question: "Deploy to staging or production?",
                      options: [
                        { label: "Staging", description: "Safe" },
                        { label: "Production", description: "Live" },
                      ],
                    },
                  ],
                }
              : {
                  ...base,
                  type: "approval_request",
                  requestKind: "command",
                  prompt: "rm -rf build",
                  reason: "Clean the build output",
                },
        } as OrchestrationV2DomainEvent,
      ],
    });
  });

/** The successor's notices about `requestId`, and the predecessor's copy of the request. */
const handedOver = (predecessor: ThreadId, successor: ThreadId, requestId: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const notices = (yield* orchestrator.getThreadProjection(successor)).messages.filter(
      (message) => message.id === `message:superseded-request:${predecessor}:${requestId}`,
    );
    const request = (yield* orchestrator.getThreadProjection(predecessor)).runtimeRequests.find(
      (candidate) => candidate.id === requestId,
    )!;
    return { notices, request };
  });

it.layer(layerAutoTest)("a superseded predecessor's open requests move to its successor", (it) => {
  it.effect("a question is delivered to the successor once and answered once on P", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req1-p");
      const { successor } = yield* setupAuto("req1", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "req1-question", "user_input");
      assert.isTrue(yield* moved);
      const first = yield* handedOver(predecessor, successor, "req1-question");
      assert.equal(first.notices.length, 1);
      assert.include(first.notices[0]!.text, "Deploy to staging or production?");
      assert.include(first.notices[0]!.text, "Staging | Production");
      assert.equal(first.request.status, "resolved");
      assert.include(String(first.request.answers?.target), "Moved to successor");
      // Another trigger neither re-delivers nor re-closes.
      const checked = yield* supersededChecked(predecessor);
      yield* endChildRun(predecessor);
      assert.isTrue(yield* checked);
      const second = yield* handedOver(predecessor, successor, "req1-question");
      assert.equal(second.notices.length, 1);
      assert.deepEqual(second.request.resolvedAt, first.request.resolvedAt);
    }),
  );

  /** A phone that still shows P's question answers it; `device` is one tap, retried under its id. */
  const answerOn = (
    threadId: ThreadId,
    requestId: string,
    device: string,
    answer: string,
    files: UserInputAttachments[string] = [],
  ) =>
    ThreadMessageIntake.dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make(`${requestId}-${device}`),
        threadId,
        requestId: RuntimeRequestId.make(requestId),
        answers: { target: answer },
        ...(files.length === 0 ? {} : { attachmentsByQuestionId: { target: [...files] } }),
        createdBy: "user",
        creationSource: "mobile",
      },
      { managesProviders: true, followsRedirects: false },
    );
  /** The person's answers to P's questions that `threadId` received, and the runs they got. */
  const answersOn = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { messages, runs } = yield* orchestrator.getThreadProjection(threadId);
      const answers = messages.filter((message) =>
        message.id.startsWith("message:superseded-answer:"),
      );
      return {
        answers,
        runs: runs.filter((run) => answers.some((message) => message.id === run.userMessageId)),
      };
    });

  it.effect("an answer from a phone that missed the handoff reaches the successor once", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("ans1-p");
      const { successor } = yield* setupAuto("ans1", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "ans1-question", "user_input");
      assert.isTrue(yield* moved);
      yield* endChildRun(successor);
      const sent = yield* answerOn(predecessor, "ans1-question", "phone", "Staging").pipe(
        Effect.exit,
      );
      assert.isTrue(Exit.isSuccess(sent), `the phone's answer is taken: ${sent}`);
      yield* answerOn(predecessor, "ans1-question", "phone", "Staging");
      const { answers, runs } = yield* answersOn(successor);
      assert.lengthOf(answers, 1);
      assert.lengthOf(runs, 1, "the successor reads it in one turn");
      assert.equal(answers[0]!.createdBy, "user");
      assert.include(answers[0]!.text, "Deploy to staging or production?\nStaging");
      const second = yield* answerOn(predecessor, "ans1-question", "tablet", "Production").pipe(
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(second), "a second device is told it was answered");
      assert.lengthOf((yield* answersOn(successor)).answers, 1);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a late answer brings its file along, once", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("ans4-p");
      const { successor } = yield* setupAuto("ans4", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "ans4-question", "user_input");
      assert.isTrue(yield* moved);
      yield* endChildRun(successor);
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const id = ChatAttachmentId.make(createPendingAttachmentId()!);
      yield* fs.writeFile(`${config.attachmentsDir}/${id}.png`, new Uint8Array([1, 2, 3]));
      const before = (yield* fs.readDirectory(config.attachmentsDir)).length;
      const answer = answerOn(predecessor, "ans4-question", "phone", "Staging", [
        { type: "image", id, name: "test.png", mimeType: "image/png", sizeBytes: 3 },
      ]);
      yield* answer;
      yield* answer;
      const { answers } = yield* answersOn(successor);
      assert.lengthOf(answers, 1);
      const file = answers[0]!.attachments[0]!;
      assert.isTrue(yield* fs.exists(`${config.attachmentsDir}/${file.id}.png`));
      assert.notInclude(
        answers[0]!.text,
        "test.png",
        "the file is attached, not named in the text",
      );
      assert.lengthOf(yield* fs.readDirectory(config.attachmentsDir), before + 1, "no spare copy");
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a question answered before the handoff still refuses a second answer", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("ans5-p");
      yield* setupAuto("ans5", { child: false, launched: false });
      yield* openRequestOn(predecessor, "ans5-question", "user_input");
      yield* answerOn(predecessor, "ans5-question", "phone", "Staging");
      const successor = ThreadId.make("ans5-s2");
      yield* seedThread({
        threadId: successor,
        projectId: ProjectId.make("ans5-project"),
        launchedBy: predecessor,
        succeeds: predecessor,
      });
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
      const second = yield* answerOn(predecessor, "ans5-question", "tablet", "Production").pipe(
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(second));
      assert.lengthOf((yield* answersOn(successor)).answers, 0);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a late answer follows a second handoff to the live thread", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("ans2-p");
      const { successor } = yield* setupAuto("ans2", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "ans2-question", "user_input");
      assert.isTrue(yield* moved);
      const last = ThreadId.make("ans2-s2");
      yield* seedThread({
        threadId: last,
        projectId: ProjectId.make("ans2-project"),
        launchedBy: successor,
        succeeds: successor,
      });
      yield* answerOn(predecessor, "ans2-question", "phone", "Staging");
      assert.lengthOf((yield* answersOn(last)).answers, 1);
      assert.lengthOf((yield* answersOn(successor)).answers, 0);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a late answer is refused, not lost, when the successor has more access", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("ans3-p");
      const { successor } = yield* setupAuto("ans3", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "ans3-question", "user_input");
      assert.isTrue(yield* moved);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("ans3-restrict"),
        threadId: predecessor,
        runtimeMode: "approval-required",
      });
      const refused = yield* answerOn(predecessor, "ans3-question", "phone", "Staging").pipe(
        Effect.flip,
      );
      assert.match(userFacingDispatchErrorMessage(refused) ?? "", /more access than you chose/);
      yield* answerOn(predecessor, "ans3-question", "phone", "Staging").pipe(Effect.flip);
      yield* answerOn(predecessor, "ans3-question", "second-tap", "Staging").pipe(Effect.flip);
      assert.lengthOf((yield* answersOn(successor)).answers, 0, "it never runs with more access");
      for (const threadId of [predecessor, successor]) {
        const told = (yield* orchestrator.getThreadProjection(threadId)).turnItems.filter(
          (item) => item.type === "system_notice" && item.message.includes("Staging"),
        );
        assert.lengthOf(told, 1, `${threadId} quotes the answer once`);
      }
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("an approval is declined once with the reason and shown with its command", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req2-p");
      const { successor } = yield* setupAuto("req2", { child: false, successorOf: true });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "req2-approval", "command");
      assert.isTrue(yield* moved);
      const { notices, request } = yield* handedOver(predecessor, successor, "req2-approval");
      assert.equal(notices.length, 1);
      assert.include(notices[0]!.text, "rm -rf build");
      assert.equal(request.decision, "decline");
    }),
  );

  it.effect("a close that fails is retried by the next trigger without a second delivery", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req5-p");
      const { successor } = yield* setupAuto("req5", { child: false, successorOf: true });
      // No question item: the answer cannot be built, so the close fails after the delivery.
      const failed = yield* autoLogged("Superseded request delivered but not closed");
      yield* pendingRequestOn(predecessor, "req5-question");
      assert.isTrue(yield* failed);
      const retried = yield* autoLogged("Superseded request delivered but not closed");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* retried);
      const { notices, request } = yield* handedOver(predecessor, successor, "req5-question");
      assert.equal(notices.length, 1, "delivered once");
      assert.equal(request.status, "pending");
    }),
  );

  it.effect("a thread nobody superseded keeps its request", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req3-p");
      const { successor } = yield* setupAuto("req3", { child: false, launched: false });
      const checked = yield* supersededChecked(predecessor);
      yield* openRequestOn(predecessor, "req3-question", "user_input");
      assert.isTrue(yield* checked);
      const { notices, request } = yield* handedOver(predecessor, successor, "req3-question");
      assert.equal(notices.length, 0);
      assert.equal(request.status, "pending");
    }),
  );

  it.effect("a predecessor the user brought back keeps its request", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req4-p");
      const { successor } = yield* setupAuto("req4", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("req4-unsettle"),
        threadId: predecessor,
      } as never);
      const checked = yield* supersededChecked(predecessor);
      yield* openRequestOn(predecessor, "req4-question", "user_input");
      assert.isTrue(yield* checked);
      const { notices, request } = yield* handedOver(predecessor, successor, "req4-question");
      assert.equal(notices.length, 0);
      assert.equal(request.status, "pending");
    }),
  );
});

/** Another agent's notice to `threadId`, held while the thread is idle. */
const heldNoticeTo = (threadId: ThreadId, name: string, sender: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: sender,
      commandId: CommandId.make(`${name}-notice`),
      threadId,
      messageId: MessageId.make(`${name}-notice`),
      text: "FYI: the build is green.",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      holdWhileIdle: true,
    } as never);
    return (yield* orchestrator.getThreadProjection(threadId)).runs.find(
      (candidate) => candidate.userMessageId === `${name}-notice`,
    )!;
  });

/** A merge-back into `threadId`; while pending it refuses messages queued behind its turn. */
const mergeBackInto = (threadId: ThreadId, name: string, status: "pending" | "consumed") =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const side = ThreadId.make(`${name}-side`);
    yield* sink.write({
      events: [
        {
          id: EventId.make(`${name}:merge-back:${status}`),
          type: status === "pending" ? "context-transfer.created" : "context-transfer.updated",
          threadId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            id: `${name}:merge-back`,
            type: "merge_back",
            sourceThreadId: side,
            targetThreadId: threadId,
            sourcePoint: { threadId: side },
            basePoint: null,
            sourceProviderInstanceId: modelSelection.instanceId,
            targetProviderInstanceId: modelSelection.instanceId,
            targetRunId: null,
            status,
            resolution: null,
            createdBy: "agent",
            error: null,
            createdAt: now,
            updatedAt: now,
            consumedAt: status === "consumed" ? now : null,
          },
        } as OrchestrationV2DomainEvent,
      ],
    });
  });

it.layer(layerAutoTest)("a superseded predecessor's handover reaches someone", (it) => {
  it.effect("settling an idle successor does not drop a moved question", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req6-p");
      const { successor } = yield* setupAuto("req6", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* endChildRun(successor);
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "req6-question", "user_input");
      assert.isTrue(yield* moved);
      yield* orchestrator
        .dispatch({
          type: "thread.settle",
          commandId: CommandId.make("req6-settle"),
          threadId: successor,
        } as never)
        .pipe(Effect.exit);
      const { notices, request } = yield* handedOver(predecessor, successor, "req6-question");
      assert.equal(notices.length, 1);
      assert.equal(request.status, "resolved");
      const run = (yield* orchestrator.getThreadProjection(successor)).runs.find(
        (candidate) => candidate.userMessageId === notices[0]!.id,
      )!;
      assert.notEqual(run.status, "cancelled");
      assert.notEqual(run.queueHeld, true);
    }),
  );

  it.effect("a chain P -> S1 -> S2 delivers the question to S2", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req7-p");
      const { successor } = yield* setupAuto("req7", { child: false, successorOf: true });
      const last = ThreadId.make("req7-s2");
      yield* seedThread({
        threadId: last,
        projectId: ProjectId.make("req7-project"),
        launchedBy: successor,
        succeeds: successor,
      });
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "req7-question", "user_input");
      assert.isTrue(yield* moved);
      assert.equal((yield* handedOver(predecessor, successor, "req7-question")).notices.length, 0);
      const { notices, request } = yield* handedOver(predecessor, last, "req7-question");
      assert.equal(notices.length, 1);
      assert.include(String(request.answers?.target), `thread ${last}`);
    }),
  );

  it.effect("a refused delivery is retried with one delivery and one close", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req8-p");
      const { successor } = yield* setupAuto("req8", { child: false, successorOf: true });
      yield* mergeBackInto(successor, "req8", "pending");
      const refused = yield* autoLogged("Superseded request not delivered");
      yield* openRequestOn(predecessor, "req8-question", "user_input");
      assert.isTrue(yield* refused);
      yield* mergeBackInto(successor, "req8", "consumed");
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* moved);
      const { notices, request } = yield* handedOver(predecessor, successor, "req8-question");
      assert.equal(notices.length, 1);
      assert.equal(request.status, "resolved");
    }),
  );

  it.effect("a notice held for a settled superseded thread moves on to its successor once", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req9-p");
      const { successor } = yield* setupAuto("req9", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* settled));
      const forwarded = yield* autoLogged("Superseded notice forwarded to the successor");
      const held = yield* heldNoticeTo(predecessor, "req9", ThreadId.make("req9-peer"));
      assert.isTrue(yield* forwarded);
      const notices = (yield* orchestrator.getThreadProjection(successor)).messages.filter(
        (message) =>
          message.id === `message:superseded-notice:${predecessor}:${held.userMessageId}`,
      );
      assert.equal(notices.length, 1);
      assert.include(notices[0]!.text, "FYI: the build is green.");
      assert.equal(notices[0]!.senderThreadId, ThreadId.make("req9-peer"));
      const dropped = (yield* orchestrator.getThreadProjection(predecessor)).runs.find(
        (run) => run.id === held.id,
      )!;
      assert.equal(dropped.status, "cancelled");
    }),
  );

  it.effect("a chain P -> S1 (archived) -> S2 delivers the question to S2", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("req11-p");
      const { successor } = yield* setupAuto("req11", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const last = ThreadId.make("req11-s2");
      yield* seedThread({
        threadId: last,
        projectId: ProjectId.make("req11-project"),
        launchedBy: successor,
        succeeds: successor,
      });
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("req11-archive"),
        threadId: successor,
      } as never);
      const moved = yield* autoLogged("Superseded request moved to the successor");
      yield* openRequestOn(predecessor, "req11-question", "user_input");
      assert.isTrue(yield* moved);
      const { notices, request } = yield* handedOver(predecessor, last, "req11-question");
      assert.equal(notices.length, 1);
      assert.include(String(request.answers?.target), `thread ${last}`);
    }),
  );

  it.effect("starting a held notice on a settled thread brings the thread back", () =>
    Effect.gen(function* () {
      const target = ThreadId.make("urg1-t");
      yield* seedThread({
        threadId: target,
        projectId: ProjectId.make("urg1-project"),
        createProject: true,
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* endChildRun(target);
      const held = yield* heldNoticeTo(target, "urg1", ThreadId.make("urg1-peer"));
      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("urg1-settle"),
        threadId: target,
      } as never);
      assert.equal((yield* thread(target)).settledOverride, "settled");
      yield* orchestrator.dispatch({
        type: "queued-run.start",
        commandId: CommandId.make("urg1-urgent"),
        threadId: target,
        runId: held.id,
        onlyThisRun: true,
      } as never);
      assert.isNull((yield* thread(target)).settledOverride);
    }),
  );
});

/** A message on `threadId`, sent by the user or by an agent. */
const messageTo = (threadId: ThreadId, name: string, createdBy: "user" | "agent") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy,
      creationSource: createdBy === "user" ? "web" : "mcp",
      commandId: CommandId.make(`${name}-message`),
      threadId,
      messageId: MessageId.make(`${name}-message`),
      text: "Still here?",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "queue_after_active" },
    } as never);
  });

/** What the composer's intake needs beside the orchestrator. */
const layerComposer = layerServerConfig.pipe(
  Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  Layer.provideMerge(ServerSettings.layerTest()),
);

it.layer(layerAutoTest)("a superseded predecessor keeps what it must", (it) => {
  it.effect("replays a queued composer reply on the original successor even after unsettle", () =>
    Effect.gen(function* () {
      const { predecessor, successor } = yield* setupAuto("composer-replay", {
        child: false,
        successorOf: true,
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const messageId = MessageId.make("composer-reply");
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const id = ChatAttachmentId.make(createPendingAttachmentId()!);
      yield* fs.writeFile(`${config.attachmentsDir}/${id}.png`, new Uint8Array([1, 2, 3]));
      const before = yield* fs.readDirectory(config.attachmentsDir);
      const send = ThreadMessageIntake.dispatchCommand(
        {
          type: "message.dispatch",
          commandId: CommandId.make("composer-send"),
          messageId,
          threadId: predecessor,
          createdBy: "user",
          creationSource: "web",
          text: "One reply",
          modelSelection: { ...modelSelection, model: "predecessor-only" },
          titleSeed: "old title",
          dispatchMode: { type: "queue_after_active" },
          attachments: [
            { type: "image", id, name: "test.png", mimeType: "image/png", sizeBytes: 3 },
          ],
        },
        { managesProviders: true },
      );
      const service = yield* ThreadManagement.ThreadManagementService;
      const stale = yield* send.pipe(
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          ...service,
          getThreadEventSequence: () => Effect.succeed(0),
        }),
        Effect.flip,
      );
      assert.equal(stale._tag, "OrchestratorCommandRejectedError");
      assert.sameMembers(yield* fs.readDirectory(config.attachmentsDir), before);
      const result = yield* send;
      assert.equal(result.redirectedToThreadId, successor);
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("composer-unsettle"),
        reason: "user",
        threadId: predecessor,
      });
      assert.isNull((yield* thread(predecessor)).supersededBy);
      const replay = yield* send;
      assert.isTrue(replay.replayed);
      assert.lengthOf(yield* fs.readDirectory(config.attachmentsDir), before.length + 1);
      assert.equal(replay.redirectedToThreadId, successor);
      assert.equal(replay.sequence, result.sequence);
      assert.equal((yield* orchestrator.getMessagesById(predecessor, [messageId])).size, 0);
      const target = yield* orchestrator.getThreadProjection(successor);
      assert.equal(target.messages.filter((row) => row.id === messageId).length, 1);
      const queued = target.runs.filter((run) => run.userMessageId === messageId);
      assert.lengthOf(queued, 1);
      assert.equal(queued[0]?.status, "queued");
      assert.equal(target.thread.modelSelection.model, modelSelection.model);
      assert.notEqual(target.thread.title, "old title");
    }).pipe(Effect.provide(layerComposer)),
  );

  /** P -> S1 (archived), and what the composer of P sends. */
  const setupArchivedMiddle = (name: string) =>
    Effect.gen(function* () {
      const { predecessor, successor } = yield* setupAuto(name, {
        child: false,
        successorOf: true,
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const archive = orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make(`${name}-archive`),
        threadId: successor,
      } as never);
      const messageId = MessageId.make(`${name}-reply`);
      const send = ThreadMessageIntake.dispatchCommand(
        {
          type: "message.dispatch",
          commandId: CommandId.make(`${name}-send`),
          messageId,
          threadId: predecessor,
          createdBy: "user",
          creationSource: "web",
          text: "One reply",
          dispatchMode: { type: "queue_after_active" },
          attachments: [],
        },
        { managesProviders: true },
      );
      const received = (threadId: ThreadId) =>
        Effect.map(
          orchestrator.getMessagesById(threadId, [messageId]),
          (messages) => messages.size,
        );
      return { predecessor, successor, archive, send, received };
    });

  it.effect("a composer reply crosses an archived middle thread to the live end, once", () =>
    Effect.gen(function* () {
      const name = "composer-archived";
      const s = yield* setupArchivedMiddle(name);
      const last = ThreadId.make(`${name}-s2`);
      yield* seedThread({
        threadId: last,
        projectId: ProjectId.make(`${name}-project`),
        launchedBy: s.successor,
        succeeds: s.successor,
      });
      yield* s.archive;
      const result = yield* s.send;
      assert.equal(result.redirectedToThreadId, last);
      assert.equal(yield* s.received(last), 1);
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make(`${name}-unsettle`),
        reason: "user",
        threadId: s.predecessor,
      });
      const replay = yield* s.send;
      assert.isTrue(replay.replayed);
      assert.equal(replay.redirectedToThreadId, last);
      assert.equal(yield* s.received(last), 1);
      assert.equal(yield* s.received(s.successor), 0);
      assert.equal(yield* s.received(s.predecessor), 0);
    }).pipe(Effect.provide(layerComposer)),
  );

  it.effect("a composer reply is refused when the chain ends on an archived thread", () =>
    Effect.gen(function* () {
      const s = yield* setupArchivedMiddle("composer-archived-end");
      yield* s.archive;
      const refused = yield* s.send.pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorCommandRejectedError");
      assert.equal(yield* s.received(s.successor), 0);
      assert.equal(yield* s.received(s.predecessor), 0);
    }).pipe(Effect.provide(layerComposer)),
  );

  it.effect("a stale whole-row write neither drops nor revives the fold", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup7-p");
      const { successor } = yield* setupAuto("sup7", { child: false, successorOf: true });
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const { supersededBy: _supersededBy, ...stale } = yield* thread(predecessor);
      yield* sink.write({
        events: [
          {
            id: EventId.make("sup7-stale"),
            type: "thread.metadata-updated",
            threadId: predecessor,
            occurredAt: now,
            payload: { ...stale, title: "Renamed", supersededBy: null },
          },
        ],
      });
      const written = yield* thread(predecessor);
      assert.equal(written.title, "Renamed");
      assert.equal(written.supersededBy?.threadId, successor);
    }),
  );

  it.effect("refuses a second successor while the first is live and writes nothing", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup8-p");
      yield* setupAuto("sup8", { child: false, successorOf: true });
      const unclaimed = ThreadId.make("sup8-q");
      yield* seedThread({ threadId: unclaimed, projectId: ProjectId.make("sup8-project") });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const before = yield* sink.latestSequence();
      const at = yield* DateTime.now;
      const create = (name: string, extra: object, succeeds = predecessor) =>
        orchestrator
          .dispatch({
            type: "thread.create",
            createdBy: "agent",
            creationSource: "mcp",
            commandId: CommandId.make(name),
            threadId: ThreadId.make(name),
            projectId: ProjectId.make("sup8-project"),
            title: "Second",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            succeeds: { threadId: succeeds, commandId: CommandId.make(name), at },
            ...extra,
          } as never)
          .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(yield* create("sup8-second", {})), "a live successor exists");
      assert.isTrue(
        Exit.isFailure(
          yield* create(
            "sup8-delegated",
            {
              delegatedFrom: {
                environmentId: "environment:elsewhere",
                threadId: "thread:elsewhere",
                title: "Elsewhere",
              },
            },
            unclaimed,
          ),
        ),
        "a delegated thread succeeds nothing",
      );
      assert.equal(yield* sink.latestSequence(), before, "nothing written");
    }),
  );

  it.effect("a Stop hook's continuation runs before the settle", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup11-p");
      yield* setupAuto("sup11", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const run = (yield* orchestrator.getThreadProjection(predecessor)).runs[0]!;
      yield* outbox.enqueue([
        {
          id: `effect:hook.continue:${run.id}`,
          commandId: CommandId.make("sup11-hook"),
          threadId: predecessor,
          request: { type: "hook.continue", sourceRunId: run.id },
        },
      ]);
      const waits = yield* autoLogged("Superseded thread waits on a hook continuation");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* waits);
      assert.isNull((yield* thread(predecessor)).settledAt, "the continuation goes first");
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* outbox.cancelUnsettled({
        threadId: predecessor,
        effectTypes: ["hook.continue"],
        reason: "The hook chose not to continue.",
      });
      assert.isTrue(Option.isSome(yield* settled), "settled once the continuation ended");
    }),
  );

  it.effect("a pinned predecessor stays pinned and settles only once unpinned", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup12-p");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* setupAuto("sup12", { child: false, successorOf: true });
      // Pinned before the handoff: written directly, since the pin command would unfold it.
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("sup12-pinned"),
            type: "thread.metadata-updated",
            threadId: predecessor,
            occurredAt: now,
            payload: { ...(yield* thread(predecessor)), pinnedAt: now },
          },
        ],
      });
      const checked = yield* supersededChecked(predecessor);
      yield* endChildRun(predecessor);
      assert.isTrue(yield* checked);
      assert.isNull((yield* thread(predecessor)).settledAt, "pinned, so it stays");
      assert.isNotNull((yield* thread(predecessor)).pinnedAt);
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* orchestrator.dispatch({
        type: "thread.unpin",
        commandId: CommandId.make("sup12-unpin"),
        threadId: predecessor,
      });
      assert.isTrue(Option.isSome(yield* settled), "settled once unpinned");
    }),
  );

  it.effect("a stale direct user send cannot reopen a predecessor after handoff", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup9-p");
      const { successor } = yield* setupAuto("sup9", { child: false, successorOf: true });
      yield* messageTo(predecessor, "sup9-agent", "agent");
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor, "agent");
      const rejected = yield* messageTo(predecessor, "sup9-user", "user").pipe(Effect.flip);
      assert.equal(rejected._tag, "OrchestratorCommandRejectedError");
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
    }),
  );
});

const layerComposerReplies = layerServerConfig.pipe(
  Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  Layer.provideMerge(ServerSettings.layerTest()),
);

it.layer(layerAutoTest)("composer replies across versions and access levels", (it) => {
  type Mode = "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  const setup = (name: string) =>
    Effect.gen(function* () {
      const { predecessor, successor } = yield* setupAuto(name, {
        child: false,
        successorOf: true,
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const messageId = MessageId.make(`${name}-reply`);
      const send = (
        sender: { readonly followsRedirects?: boolean },
        fields: {
          readonly composerRuntimeMode?: Mode;
          readonly composerInteractionMode?: "default" | "plan";
          readonly expectsSuccessor?: boolean;
          readonly dispatchMode?: { readonly type: "start_immediately" };
        } = {},
      ) =>
        ThreadMessageIntake.dispatchCommand(
          {
            type: "message.dispatch",
            commandId: CommandId.make(`${name}-send`),
            messageId,
            threadId: predecessor,
            createdBy: "user",
            creationSource: "mobile",
            text: "One reply",
            dispatchMode: { type: "queue_after_active" },
            attachments: [],
            ...fields,
          },
          { managesProviders: true, ...sender },
        );
      const received = (threadId: ThreadId) =>
        Effect.map(
          orchestrator.getMessagesById(threadId, [messageId]),
          (messages) => messages.size,
        );
      return { predecessor, successor, send, received, orchestrator };
    });

  it.effect("a client that cannot follow a redirect brings the old thread back, once", () =>
    Effect.gen(function* () {
      const s = yield* setup("legacy-send");
      const result = yield* s.send({ followsRedirects: false });
      assert.isUndefined(result.redirectedToThreadId);
      assert.isNull((yield* thread(s.predecessor)).supersededBy);
      assert.equal(yield* s.received(s.predecessor), 1);
      assert.equal(yield* s.received(s.successor), 0);
      const replay = yield* s.send({ followsRedirects: false });
      assert.isTrue(replay.replayed);
      assert.equal(yield* s.received(s.predecessor), 1);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a T3 handoff in progress still refuses such a client", () =>
    Effect.gen(function* () {
      const s = yield* setup("legacy-transfer");
      const sql = yield* SqlClient.SqlClient;
      for (const state of ["released", "started"]) {
        yield* sql`
          UPDATE orchestration_v2_projection_threads
          SET payload_json = json_set(payload_json, '$.handoffTransfer', json(${JSON.stringify({
            requestId: "request",
            generation: "generation",
            sourceThreadId: s.predecessor,
            successorThreadId: s.successor,
            runId: "run",
            state,
          })}))
          WHERE thread_id = ${s.predecessor}
        `;
        yield* s.send({ followsRedirects: false }).pipe(Effect.flip);
      }
      assert.equal(yield* s.received(s.predecessor), 0);
      assert.equal(yield* s.received(s.successor), 0);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("refuses a reply whose chosen access is below the successor's", () =>
    Effect.gen(function* () {
      const s = yield* setup("access-above");
      const before = (yield* s.orchestrator.getThreadProjection(s.successor)).runs.length;
      const refused = yield* s
        .send(
          { followsRedirects: true },
          { composerRuntimeMode: "approval-required", expectsSuccessor: true },
        )
        .pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorCommandRejectedError");
      assert.match(userFacingDispatchErrorMessage(refused) ?? "", /more access than you chose/);
      assert.equal(yield* s.received(s.predecessor), 0);
      assert.equal(yield* s.received(s.successor), 0);
      assert.lengthOf((yield* s.orchestrator.getThreadProjection(s.successor)).runs, before);
      assert.equal((yield* thread(s.predecessor)).supersededBy?.threadId, s.successor);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect.each([
    { name: "access-equal", composer: "full-access", successor: "full-access" },
    { name: "access-below", composer: "auto", successor: "approval-required" },
  ] as const)("sends to a successor that is no more permissive ($name)", (options) =>
    Effect.gen(function* () {
      const s = yield* setup(options.name);
      if (options.successor !== "full-access") {
        yield* endChildRun(s.successor);
        yield* s.orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make(`${options.name}-mode`),
          threadId: s.successor,
          runtimeMode: options.successor,
        });
      }
      const result = yield* s.send(
        { followsRedirects: true },
        { composerRuntimeMode: options.composer, expectsSuccessor: true },
      );
      assert.equal(result.redirectedToThreadId, s.successor);
      assert.equal(yield* s.received(s.successor), 1);
      assert.equal((yield* thread(s.successor)).runtimeMode, options.successor);
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  const setInteractionMode = (threadId: ThreadId, interactionMode: "default" | "plan") =>
    Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
      orchestrator.dispatch({
        type: "thread.interaction-mode.set",
        commandId: CommandId.make(`${threadId}-${interactionMode}`),
        threadId,
        interactionMode,
      }),
    );

  it.effect.each([
    { name: "plan-idle", running: false },
    { name: "plan-running", running: true },
  ])("a reply sent in Plan is only planned by the successor ($name)", ({ name, running }) =>
    Effect.gen(function* () {
      const s = yield* setup(name);
      if (!running) yield* endChildRun(s.successor);
      const result = yield* s.send(
        { followsRedirects: true },
        {
          composerRuntimeMode: "full-access",
          composerInteractionMode: "plan",
          expectsSuccessor: true,
          dispatchMode: { type: "start_immediately" },
        },
      );
      assert.equal(result.redirectedToThreadId, s.successor);
      assert.equal((yield* thread(s.successor)).interactionMode, "plan");
      const { runs, messages } = yield* s.orchestrator.getThreadProjection(s.successor);
      const reply = messages.find((message) => message.text === "One reply")!;
      const run = runs.find((candidate) => candidate.userMessageId === reply.id);
      assert.isDefined(run, "it gets its own turn instead of joining one that may change files");
      if (running) assert.equal(run!.status, "queued");
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a reply without Plan leaves a successor in Plan there", () =>
    Effect.gen(function* () {
      const s = yield* setup("plan-stays");
      yield* setInteractionMode(s.successor, "plan");
      yield* s.send(
        { followsRedirects: true },
        { composerInteractionMode: "default", expectsSuccessor: true },
      );
      assert.equal(yield* s.received(s.successor), 1);
      assert.equal((yield* thread(s.successor)).interactionMode, "plan");
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("a client that cannot follow a redirect plans on the old thread", () =>
    Effect.gen(function* () {
      const s = yield* setup("plan-legacy");
      // Such a phone sets the thread's mode before it sends.
      yield* setInteractionMode(s.predecessor, "plan");
      yield* s.send({ followsRedirects: false });
      assert.equal(yield* s.received(s.predecessor), 1);
      assert.equal(yield* s.received(s.successor), 0);
      assert.equal((yield* thread(s.predecessor)).interactionMode, "plan");
      assert.equal((yield* thread(s.successor)).interactionMode, "default");
    }).pipe(Effect.provide(layerComposerReplies)),
  );

  it.effect("refuses a reply sent without settings once its successor is gone", () =>
    Effect.gen(function* () {
      const s = yield* setup("no-successor");
      yield* s.orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("no-successor-unsettle"),
        reason: "user",
        threadId: s.predecessor,
      });
      const refused = yield* s
        .send({}, { composerRuntimeMode: "approval-required", expectsSuccessor: true })
        .pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorCommandRejectedError");
      assert.equal(yield* s.received(s.predecessor), 0);
      // An ordinary reply there keeps working.
      yield* s.send({}, { composerRuntimeMode: "approval-required" });
      assert.equal(yield* s.received(s.predecessor), 1);
    }).pipe(Effect.provide(layerComposerReplies)),
  );
});

/** A person's steer on P's latest run that the provider has not read, as intake records one. */
const unreadSteerOn = (
  threadId: ThreadId,
  name: string,
  extra: object = {},
  messageId = MessageId.make(`${name}-steer`),
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
    const shared = {
      createdBy: "user",
      creationSource: "web",
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      text: `Correction for ${name}`,
      attachments: [],
      updatedAt: now,
      ...extra,
    } as const;
    const target = { threadId, runId: run.id, nodeId: run.rootNodeId!, occurredAt: now };
    yield* sink.write({
      events: [
        {
          ...target,
          id: EventId.make(`${name}:steer-message`),
          type: "message.updated",
          payload: { ...shared, id: messageId, role: "user", streaming: false, createdAt: now },
        },
        {
          ...target,
          id: EventId.make(`${name}:steer-item`),
          type: "turn-item.updated",
          payload: {
            ...shared,
            id: TurnItemId.make(`turn-item:message:${messageId}`),
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "pending",
            title: null,
            startedAt: now,
            completedAt: null,
            type: "user_message",
            messageId,
            inputIntent: "steer",
          },
        },
      ] as never,
    });
    return messageId;
  });

/** P's copy of a steer, the runs either thread gave its text, and the notices P shows about it. */
const steerOutcome = (predecessor: ThreadId, successor: ThreadId, messageId: MessageId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const p = yield* orchestrator.getThreadProjection(predecessor);
    const s = yield* orchestrator.getThreadProjection(successor);
    const text = p.messages.find((message) => message.id === messageId)!.text;
    const copies = s.messages.filter((message) => message.text === text);
    return {
      copies,
      runs: s.runs.filter((run) => copies.some((copy) => copy.id === run.userMessageId)),
      ownRuns: p.runs.filter((run) => run.userMessageId === messageId),
      item: p.turnItems.find(
        (item) => item.type === "user_message" && item.messageId === messageId,
      )!,
      notices: p.turnItems.flatMap((item) => (item.type === "system_notice" ? [item.message] : [])),
    };
  });

const assertMovedOnce = (predecessor: ThreadId, successor: ThreadId, messageId: MessageId) =>
  Effect.gen(function* () {
    const { copies, runs, ownRuns, item, notices } = yield* steerOutcome(
      predecessor,
      successor,
      messageId,
    );
    assert.lengthOf(copies, 1, "the successor holds one copy");
    assert.equal(copies[0]!.createdBy, "user");
    assert.equal(copies[0]!.creationSource, "web");
    assert.lengthOf(runs, 1, "the successor runs it once");
    assert.lengthOf(ownRuns, 0, "the predecessor never runs it");
    assert.equal(item.status, "cancelled", "the predecessor's copy is handled");
    assert.lengthOf(
      notices.filter((notice) => notice.includes(`Thread ${successor}`)),
      1,
      "the predecessor says where it went",
    );
  });

/** Started before an action: completes once P's copy of the steer is marked handled. */
const steerHandled = (threadId: ThreadId, messageId: MessageId) =>
  awaitStoredEvent(
    (event) =>
      event.type === "turn-item.updated" &&
      event.threadId === threadId &&
      event.payload.type === "user_message" &&
      event.payload.messageId === messageId &&
      event.payload.status === "cancelled",
  );

const stopRequestOn = (threadId: ThreadId, name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`${name}:stop`),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`${name}:stop`),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "run_interrupt_request",
            message: "Stop",
          },
        },
      ] as never,
    });
  });

it.layer(layerAutoTest)("an accepted steer follows its thread's handoff", (it) => {
  /** P runs a real turn that took a steer, then S succeeds P before the provider answers it. */
  const setupDeclinedSteer = (name: string, reportsSteerAcceptance?: true) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
      const projectId = ProjectId.make(`${name}-project`);
      const predecessor = ThreadId.make(`${name}-p`);
      const successor = ThreadId.make(`${name}-s`);
      yield* seedThread({ threadId: predecessor, projectId, createProject: true });
      yield* endChildRun(predecessor);
      const send = (part: string, dispatchMode: unknown) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${name}-${part}`),
          threadId: predecessor,
          messageId: MessageId.make(`${name}-${part}`),
          text: `The ${part} of ${name}`,
          attachments: [],
          modelSelection,
          dispatchMode,
        } as never);
      yield* send("start", { type: "start_immediately" });
      const run = (yield* orchestrator.getThreadProjection(predecessor)).runs.find(
        (candidate) => candidate.userMessageId === `${name}-start`,
      )!;
      const session = yield* makeHeldSession("open", {
        declinesSteers: true,
        ...(reportsSteerAcceptance === undefined ? {} : { reportsSteerAcceptance }),
      });
      yield* Deferred.succeed(session.release, undefined);
      const running = yield* awaitStoredEvent(
        (event) =>
          event.type === "provider-turn.updated" &&
          event.threadId === predecessor &&
          event.payload.status === "running",
      );
      yield* executor
        .execute(
          {
            id: `effect:${name}:provider-turn.start`,
            threadId: predecessor,
            request: { type: "provider-turn.start", runId: run.id },
          } as never,
          { willRetry: false },
        )
        .pipe(Effect.provideService(TestSession, session.open));
      assert.isTrue(Option.isSome(yield* running), "P's turn runs");
      yield* send("steer", { type: "steer_active", targetRunId: run.id });
      const messageId = MessageId.make(`${name}-steer`);
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const steer = (yield* outbox.firstSteers(predecessor, [messageId])).get(messageId);
      assert.isDefined(steer, "the steer was accepted for delivery");
      yield* seedThread({
        threadId: successor,
        projectId,
        launchedBy: predecessor,
        succeeds: predecessor,
      });
      assert.equal((yield* thread(predecessor)).supersededBy?.threadId, successor);
      /** Delivers the steer as the effect worker does; `attempt` mimics its retries. */
      const deliver = executor.execute(steer!, { willRetry: false });
      return { predecessor, successor, messageId, session, deliver };
    });

  it.effect.each([undefined, true] as const)(
    "a steer the provider declines runs once on the successor (reports acceptance: %s)",
    (reportsSteerAcceptance) =>
      Effect.gen(function* () {
        const { predecessor, successor, messageId, deliver } = yield* setupDeclinedSteer(
          `mv1-${reportsSteerAcceptance === true ? "ack" : "plain"}`,
          reportsSteerAcceptance,
        );
        const handled = yield* steerHandled(predecessor, messageId);
        const delivered = yield* deliver.pipe(Effect.exit);
        assert.isTrue(Exit.isSuccess(delivered), `the delivery is taken over: ${delivered}`);
        assert.isTrue(Option.isSome(yield* handled), "moved without waiting for P's run to end");
        yield* assertMovedOnce(predecessor, successor, messageId);
        // The worker can run a settled effect again after a crash, and P's run still ends.
        yield* deliver.pipe(Effect.exit);
        const settled = yield* awaitStoredEvent(
          (event) => event.type === "thread.settled" && event.threadId === predecessor,
        );
        yield* endChildRun(predecessor);
        assert.isTrue(Option.isSome(yield* settled));
        yield* assertMovedOnce(predecessor, successor, messageId);
        // P is no longer superseded, so only the recorded move can stop a late replay here.
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.unsettle",
          commandId: CommandId.make(`${predecessor}-unsettle`),
          reason: "user",
          threadId: predecessor,
        });
        assert.isNull((yield* thread(predecessor)).supersededBy);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`command:steer-follow-up:${predecessor}-replay`),
          threadId: predecessor,
          messageId,
          steerFollowUpOfRunId: (yield* orchestrator.getThreadProjection(
            predecessor,
          )).messages.find((message) => message.id === messageId)!.runId!,
          text: "replayed",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        } as never);
        yield* assertMovedOnce(predecessor, successor, messageId);
      }),
  );

  it.effect("a declined steer the successor's access refuses ends with one notice", () =>
    Effect.gen(function* () {
      const { predecessor, successor, messageId, deliver } = yield* setupDeclinedSteer("mv-access");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const restrict = (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make(`${threadId}-restrict`),
          threadId,
          runtimeMode: "approval-required",
        });
      const assertRefusedOnce = Effect.gen(function* () {
        const { copies, runs, ownRuns, item, notices } = yield* steerOutcome(
          predecessor,
          successor,
          messageId,
        );
        assert.lengthOf(copies, 0, "it never runs with more access");
        assert.lengthOf([...runs, ...ownRuns], 0);
        assert.equal(item.status, "cancelled", "it is no longer waiting");
        const text = "The steer of mv-access";
        const told = (list: ReadonlyArray<string>) => list.filter((line) => line.includes(text));
        assert.lengthOf(told(notices), 1, "the old thread says so once");
        const shown = (yield* orchestrator.getThreadProjection(successor)).turnItems.flatMap(
          (entry) => (entry.type === "system_notice" ? [entry.message] : []),
        );
        assert.lengthOf(told(shown), 1, "the thread the person works in says so once");
      });
      yield* restrict(predecessor);
      const handled = yield* steerHandled(predecessor, messageId);
      yield* deliver.pipe(Effect.exit);
      assert.isTrue(Option.isSome(yield* handled), "refused for good");
      yield* assertRefusedOnce;
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* settled), "the old thread settles");
      // Neither a repeated delivery, nor lower access, nor a restart sends or tells it again.
      yield* deliver.pipe(Effect.exit);
      yield* restrict(successor);
      yield* orchestrator.recoverDelegatedTasks;
      yield* assertRefusedOnce;
    }),
  );

  it.effect("a declined steer from a thread in Plan is only planned by the successor", () =>
    Effect.gen(function* () {
      const { predecessor, successor, messageId, deliver } = yield* setupDeclinedSteer("mv-plan");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.interaction-mode.set",
        commandId: CommandId.make("mv-plan-mode"),
        threadId: predecessor,
        interactionMode: "plan",
      });
      const handled = yield* steerHandled(predecessor, messageId);
      yield* deliver.pipe(Effect.exit);
      assert.isTrue(Option.isSome(yield* handled));
      yield* assertMovedOnce(predecessor, successor, messageId);
      assert.equal((yield* thread(successor)).interactionMode, "plan");
    }),
  );

  it.effect("a declined steer leaves an archived predecessor too", () =>
    Effect.gen(function* () {
      const { predecessor, successor, messageId, deliver } = yield* setupDeclinedSteer("mv8");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("mv8-archive"),
        threadId: predecessor,
      } as never);
      const handled = yield* steerHandled(predecessor, messageId);
      const delivered = yield* deliver.pipe(Effect.exit);
      assert.isTrue(Exit.isSuccess(delivered), `the delivery is taken over: ${delivered}`);
      assert.isTrue(Option.isSome(yield* handled));
      yield* assertMovedOnce(predecessor, successor, messageId);
    }),
  );

  it.effect("a predecessor brought back after a refused move runs the steer itself", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv9-p");
      const { successor } = yield* setupAuto("mv9", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const messageId = yield* unreadSteerOn(predecessor, "mv9");
      yield* mergeBackInto(successor, "mv9", "pending");
      const refused = yield* autoLogged("Superseded steer not moved");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* refused);
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("mv9-unsettle"),
        reason: "user",
        threadId: predecessor,
      });
      assert.isNull((yield* thread(predecessor)).supersededBy);
      const queued = yield* awaitStoredEvent(
        (event) =>
          event.type === "run.created" &&
          event.threadId === predecessor &&
          event.payload.userMessageId === messageId,
      );
      yield* endChildRun(successor);
      assert.isTrue(Option.isSome(yield* queued));
      const outcome = yield* steerOutcome(predecessor, successor, messageId);
      assert.lengthOf(outcome.ownRuns, 1);
      assert.lengthOf(outcome.copies, 0);
    }),
  );

  it.effect("a steer unread when the turn ended runs once on the successor", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv2-p");
      const { successor } = yield* setupAuto("mv2", { child: false, successorOf: true });
      const messageId = yield* unreadSteerOn(predecessor, "mv2");
      const handled = yield* steerHandled(predecessor, messageId);
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* handled), "moved to the successor");
      yield* assertMovedOnce(predecessor, successor, messageId);
      assert.isTrue(Option.isSome(yield* settled), "P settles once nothing is left on it");
      // Recovery finds nothing more to do, also after the user brings P back.
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("mv2-unsettle"),
        reason: "user",
        threadId: predecessor,
      });
      yield* orchestrator.recoverDelegatedTasks;
      yield* assertMovedOnce(predecessor, successor, messageId);
    }),
  );

  it.effect("a chain P -> S1 -> S2 moves the steer to S2", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv3-p");
      const { successor } = yield* setupAuto("mv3", { child: false, successorOf: true });
      const last = ThreadId.make("mv3-s2");
      yield* seedThread({
        threadId: last,
        projectId: ProjectId.make("mv3-project"),
        launchedBy: successor,
        succeeds: successor,
      });
      const messageId = yield* unreadSteerOn(predecessor, "mv3");
      const handled = yield* steerHandled(predecessor, messageId);
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* handled));
      yield* assertMovedOnce(predecessor, last, messageId);
      assert.lengthOf((yield* steerOutcome(predecessor, successor, messageId)).copies, 0);
    }),
  );

  /** A steer with the file `<name>.txt` moved from P to S, and P's own file nobody else holds. */
  const setupMovedFile = (name: string) =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make(`${name}-p`);
      const { successor } = yield* setupAuto(name, { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const attached = (id: string) => ({
        attachments: [
          { type: "file", id, name: `${id}.txt`, mimeType: "text/plain", sizeBytes: 1 },
        ],
      });
      const messageId = yield* unreadSteerOn(predecessor, name, attached(name));
      const handled = yield* steerHandled(predecessor, messageId);
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* handled));
      yield* assertMovedOnce(predecessor, successor, messageId);
      yield* unreadSteerOn(predecessor, `${name}-own`, attached(`${name}-own`));
      const copy = (yield* orchestrator.getThreadProjection(successor)).messages.find((message) =>
        message.id.startsWith("message:superseded-"),
      )!;
      assert.equal(copy.attachments[0]?.id, name, "the moved message has its file");
      const remove = (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make(`${threadId}-delete`),
          threadId,
        } as never);
      /** Files the cleanup of `threadId`'s deletion removes. */
      const cleaned = (threadId: ThreadId) =>
        Effect.map(
          sql<{ readonly id: string }>`
            SELECT file.value AS id FROM orchestration_v2_effect_outbox AS effect,
              json_each(effect.payload_json, '$.attachmentIds') AS file
            WHERE effect.effect_type = 'attachment.cleanup' AND effect.thread_id = ${threadId}
            ORDER BY id`,
          (rows) => rows.map((row) => row.id),
        );
      return { predecessor, successor, copy, sql, remove, cleaned };
    });

  it.effect("deleting the old thread keeps a moved message's file until its last thread goes", () =>
    Effect.gen(function* () {
      const s = yield* setupMovedFile("mvf1");
      yield* s.remove(s.predecessor);
      assert.deepEqual(yield* s.cleaned(s.predecessor), ["mvf1-own"], "only the unused file goes");
      yield* s.remove(s.successor);
      assert.deepEqual(yield* s.cleaned(s.successor), ["mvf1"]);
    }),
  );

  it.effect("deleting the successor first keeps the file the old thread still shows", () =>
    Effect.gen(function* () {
      const s = yield* setupMovedFile("mvf2");
      yield* s.remove(s.successor);
      assert.deepEqual(yield* s.cleaned(s.successor), []);
      yield* s.remove(s.predecessor);
      assert.deepEqual(yield* s.cleaned(s.predecessor), ["mvf2", "mvf2-own"]);
    }),
  );

  it.effect("deleting both threads together frees their shared file", () =>
    Effect.gen(function* () {
      const s = yield* setupMovedFile("mvf3");
      yield* s.sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json,
          '$.lineage.parentThreadId', ${s.predecessor},
          '$.lineage.rootThreadId', ${s.predecessor},
          '$.lineage.relationshipToParent', 'subagent')
        WHERE thread_id = ${s.successor}`;
      yield* s.remove(s.predecessor);
      assert.isNotNull((yield* thread(s.successor)).deletedAt, "deleted along");
      assert.include(
        [...(yield* s.cleaned(s.predecessor)), ...(yield* s.cleaned(s.successor))],
        "mvf3",
      );
    }),
  );

  it.effect("a file dropped from the moved message stays with the old thread", () =>
    Effect.gen(function* () {
      const s = yield* setupMovedFile("mvf4");
      const store = yield* ProjectionStore.ProjectionStoreV2;
      yield* s.sql`
        UPDATE orchestration_v2_projection_messages
        SET payload_json = json_set(payload_json, '$.attachments', json('[]'))
        WHERE message_id = ${s.copy.id}`;
      // What the cleanup of an edited queued message must not remove.
      const referenced = () =>
        store.getThreadAttachmentIds(s.successor, { includeShownByLiveFork: true });
      assert.include(yield* referenced(), "mvf4");
      yield* s.remove(s.predecessor);
      assert.notInclude(yield* referenced(), "mvf4");
    }),
  );

  it.effect("Stop on the predecessor still discards an unread steer", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv4-p");
      const { successor } = yield* setupAuto("mv4", { child: false, successorOf: true });
      const messageId = yield* unreadSteerOn(predecessor, "mv4");
      yield* stopRequestOn(predecessor, "mv4");
      const handled = yield* steerHandled(predecessor, messageId);
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      yield* endChildRun(predecessor, "failed");
      assert.isTrue(Option.isSome(yield* handled));
      assert.isTrue(Option.isSome(yield* settled));
      const outcome = yield* steerOutcome(predecessor, successor, messageId);
      assert.lengthOf(outcome.copies, 0, "the successor never gets it");
      assert.lengthOf(outcome.ownRuns, 0);
      assert.isTrue(outcome.notices.some((notice) => notice.includes("before Stop")));
    }),
  );

  it.effect("a refused move leaves the steer unread until the successor takes it", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv5-p");
      const { successor } = yield* setupAuto("mv5", { child: false, successorOf: true });
      const messageId = yield* unreadSteerOn(predecessor, "mv5");
      yield* mergeBackInto(successor, "mv5", "pending");
      const refused = yield* autoLogged("Superseded steer not moved");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* refused);
      const held = yield* steerOutcome(predecessor, successor, messageId);
      assert.equal(held.item.status, "pending", "still visible as unread");
      assert.lengthOf(held.copies, 0);
      assert.isNull((yield* thread(predecessor)).settledAt, "P does not settle over it");
      yield* mergeBackInto(successor, "mv5", "consumed");
      const handled = yield* steerHandled(predecessor, messageId);
      yield* endChildRun(successor);
      assert.isTrue(Option.isSome(yield* handled), "retried when the successor's run ended");
      yield* assertMovedOnce(predecessor, successor, messageId);
    }),
  );

  it.effect("a guest's steer stays on the thread the guest can see", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv7-p");
      const { successor } = yield* setupAuto("mv7", { child: false, successorOf: true });
      const messageId = yield* unreadSteerOn(predecessor, "mv7", {
        context: {
          version: 1,
          records: [],
          guest: { guestMessageId: "mv7-guest", name: "Guest", text: "Correction for mv7" },
        },
      });
      const queued = yield* awaitStoredEvent(
        (event) =>
          event.type === "run.created" &&
          event.threadId === predecessor &&
          event.payload.userMessageId === messageId,
      );
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* queued));
      assert.lengthOf((yield* steerOutcome(predecessor, successor, messageId)).copies, 0);
    }),
  );

  it.effect("a steer stays on its thread when the successor is gone", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("mv6-p");
      const { successor } = yield* setupAuto("mv6", { child: false, successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("mv6-archive"),
        threadId: successor,
      } as never);
      const messageId = yield* unreadSteerOn(predecessor, "mv6");
      const queued = yield* awaitStoredEvent(
        (event) =>
          event.type === "run.created" &&
          event.threadId === predecessor &&
          event.payload.userMessageId === messageId,
      );
      yield* endChildRun(predecessor);
      assert.isTrue(Option.isSome(yield* queued), "P is the current thread again");
      const outcome = yield* steerOutcome(predecessor, successor, messageId);
      assert.lengthOf(outcome.ownRuns, 1);
      assert.lengthOf(outcome.copies, 0);
    }),
  );
});

/** Auto takeover off, so the predecessor keeps its children. */
const layerSupersedeNoAuto = makeLayerTest(SqlitePersistence.layerMemory).pipe(
  Layer.provideMerge(Logger.layer([autoLogger], { mergeWithExisting: false })),
  Layer.provideMerge(Layer.succeed(References.MinimumLogLevel, "Debug")),
);

it.layer(layerSupersedeNoAuto)("a superseded predecessor with work left", (it) => {
  it.effect("settles only after its running child ends", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup10-p");
      yield* setupAuto("sup10", { successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const waits = yield* autoLogged("Superseded thread waits on its background work");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* waits);
      assert.isNull((yield* thread(predecessor)).settledAt, "its child still runs");
      const task = (yield* orchestrator.getThreadProjection(predecessor)).subagents[0]!;
      const settled = yield* awaitStoredEvent(
        (event) => event.type === "thread.settled" && event.threadId === predecessor,
      );
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("sup10-child-done"),
            type: "subagent.updated",
            threadId: predecessor,
            ...(task.runId === null ? {} : { runId: task.runId }),
            occurredAt: now,
            payload: { ...task, status: "completed", completedAt: now, updatedAt: now },
          },
        ],
      });
      assert.isTrue(Option.isSome(yield* settled), "settled once the child ended");
    }),
  );

  it.effect("a held notice with no live successor stays held and the check ends", () =>
    Effect.gen(function* () {
      const predecessor = ThreadId.make("sup11-p");
      const { successor } = yield* setupAuto("sup11", { successorOf: true });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const waits = yield* autoLogged("Superseded thread waits on its background work");
      yield* endChildRun(predecessor);
      assert.isTrue(yield* waits);
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("sup11-archive"),
        threadId: successor,
      } as never);
      const held = yield* heldNoticeTo(predecessor, "sup11", ThreadId.make("sup11-peer"));
      assert.equal(held.queueHeld, true);
      const task = (yield* orchestrator.getThreadProjection(predecessor)).subagents[0]!;
      const checked = yield* supersededChecked(predecessor);
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("sup11-child-done"),
            type: "subagent.updated",
            threadId: predecessor,
            ...(task.runId === null ? {} : { runId: task.runId }),
            occurredAt: now,
            payload: { ...task, status: "completed", completedAt: now, updatedAt: now },
          },
        ],
      });
      assert.isTrue(yield* checked, "no retry loop without a live successor");
      const kept = (yield* orchestrator.getThreadProjection(predecessor)).runs.find(
        (run) => run.id === held.id,
      )!;
      assert.equal(kept.status, "queued");
      assert.equal(kept.queueHeld, true);
    }),
  );
});

/** Every auto-takeover server process over one database file; the probe stays the test's. */
const layerAutoFile = (dbPath: string, autoTakeover: AutoTakeover) =>
  makeLayerTest(SqlitePersistence.layerFromPath(dbPath), autoTakeover).pipe(
    Layer.provideMerge(Logger.layer([autoLogger], { mergeWithExisting: true })),
    Layer.provideMerge(Layer.succeed(References.MinimumLogLevel, "Debug")),
    Layer.provideMerge(layerProbe),
  );

it.layer(NodeServices.layer)("automatic takeover after a restart", (it) => {
  it.effect("startup recovery takes over for a successor that was already running", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      const name = "restart-auto";
      const predecessor = ThreadId.make(`${name}-p`);
      const successor = ThreadId.make(`${name}-s`);
      // Process 1 dies before its auto takeover ran: modelled with the feature off there.
      const child = yield* setupAuto(name, { successorOf: true }).pipe(
        Effect.map((setup) => setup.child),
        Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))),
      );
      // Process 2: no run of S updates; only startup recovery can trigger the takeover.
      yield* Effect.gen(function* () {
        assert.isUndefined((yield* thread(predecessor)).continuedBy);
        const effective = yield* takeoverEffective(predecessor, successor);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.recoverDelegatedTasks;
        assert.isTrue(Option.isSome(yield* effective), "startup recovery took over");
        assert.equal(ownerOf(yield* thread(child)), successor);
        // A manual call afterwards agrees and moves nothing twice.
        const transferId = (yield* thread(predecessor)).continuedBy!.transferId;
        const manual = yield* takeover(predecessor, successor);
        assert.isTrue(manual.ok && manual.result.transferId === transferId);
      }).pipe(
        Effect.provide(
          Layer.fresh(layerAutoFile(dbPath, { enabled: true, attempts: 5, retrySpacingMs: 1_000 })),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("startup recovery settles a superseded predecessor that became idle", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      const predecessor = ThreadId.make("restart-sup-p");
      // Process 1: P's run ended while a request was pending, so it stayed unsettled.
      yield* Effect.gen(function* () {
        yield* setupAuto("restart-sup", { child: false, successorOf: true });
        yield* pendingRequestOn(predecessor, "restart-sup-request");
        const checked = yield* supersededChecked(predecessor);
        yield* endChildRun(predecessor);
        assert.isTrue(yield* checked);
      }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
      // Process 2: the request was answered while the server was down; recovery settles P.
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const now = yield* DateTime.now;
        const pending = (yield* orchestrator.getThreadProjection(predecessor)).runtimeRequests[0]!;
        yield* sink.write({
          events: [
            {
              id: EventId.make("restart-sup-resolved"),
              type: "runtime-request.updated",
              threadId: predecessor,
              runId: (yield* orchestrator.getThreadProjection(predecessor)).runs[0]!.id,
              occurredAt: now,
              payload: { ...pending, status: "resolved", resolvedAt: now },
            } as OrchestrationV2DomainEvent,
          ],
        });
        assert.isNull((yield* thread(predecessor)).settledAt);
        const settled = yield* awaitStoredEvent(
          (event) => event.type === "thread.settled" && event.threadId === predecessor,
        );
        yield* orchestrator.recoverDelegatedTasks;
        assert.isTrue(Option.isSome(yield* settled), "startup recovery settled it");
      }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
    }).pipe(Effect.scoped),
  );

  it.effect.each([false, true])(
    "startup recovery moves an unread steer to the successor once (settled: %s)",
    (settledBefore) =>
      Effect.gen(function* () {
        const dbPath = yield* databaseFile;
        const name = `restart-steer-${settledBefore}`;
        const predecessor = ThreadId.make(`${name}-p`);
        const successor = ThreadId.make(`${name}-s`);
        // Process 1 dies between the run's end and its reaction: modelled by a refusing successor.
        const messageId = yield* Effect.gen(function* () {
          yield* setupAuto(name, { child: false, successorOf: true });
          if (settledBefore) {
            const settled = yield* awaitStoredEvent(
              (event) => event.type === "thread.settled" && event.threadId === predecessor,
            );
            yield* endChildRun(predecessor);
            assert.isTrue(Option.isSome(yield* settled));
            return yield* unreadSteerOn(predecessor, name);
          }
          const steer = yield* unreadSteerOn(predecessor, name);
          yield* mergeBackInto(successor, name, "pending");
          const checked = yield* supersededChecked(predecessor);
          yield* endChildRun(predecessor);
          assert.isTrue(yield* checked);
          yield* mergeBackInto(successor, name, "consumed");
          return steer;
        }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
        // Processes 2 and 3: the first recovery moves it, the second finds nothing left.
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const handled = yield* steerHandled(predecessor, messageId);
          yield* orchestrator.recoverDelegatedTasks;
          assert.isTrue(Option.isSome(yield* handled), "startup recovery moved it");
          yield* assertMovedOnce(predecessor, successor, messageId);
        }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          yield* orchestrator.recoverDelegatedTasks;
          yield* assertMovedOnce(predecessor, successor, messageId);
        }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
      }).pipe(Effect.scoped),
  );

  it.effect("the live reconciler retries a refused move without another ended run", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      yield* Effect.gen(function* () {
        const predecessor = ThreadId.make("tick-steer-p");
        const { successor } = yield* setupAuto("tick-steer", { child: false, successorOf: true });
        const messageId = yield* unreadSteerOn(predecessor, "tick-steer");
        yield* mergeBackInto(successor, "tick-steer", "pending");
        const checked = yield* supersededChecked(predecessor);
        yield* endChildRun(predecessor);
        assert.isTrue(yield* checked);
        yield* mergeBackInto(successor, "tick-steer", "consumed");
        const handled = yield* steerHandled(predecessor, messageId);
        yield* reconcilerTick;
        assert.isTrue(Option.isSome(yield* handled));
        yield* assertMovedOnce(predecessor, successor, messageId);
      }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
    }).pipe(Effect.scoped),
  );

  it.effect("startup returns while seeding is blocked and shutdown interrupts it", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      const interrupted = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const store = (yield* ProjectionStore.ProjectionStoreV2) as {
          -readonly [
            K in keyof ProjectionStore.ProjectionStoreV2["Service"]
          ]: ProjectionStore.ProjectionStoreV2["Service"][K];
        };
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        store.getAutoTakeoverPage = () =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as([]),
            Effect.ensuring(Deferred.succeed(interrupted, undefined)),
          );
        yield* orchestrator.recoverDelegatedTasks.pipe(Effect.timeout("5 seconds"));
        yield* Deferred.await(entered);
        assert.isFalse(yield* Deferred.isDone(release));
      }).pipe(
        Effect.provide(
          Layer.fresh(layerAutoFile(dbPath, { enabled: true, attempts: 1, retrySpacingMs: 0 })),
        ),
      );
      assert.isTrue(yield* Deferred.isDone(interrupted), "scope closure interrupted seeding");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "bounded indexed pages exclude settled and archived active successors; automatic admission revalidates",
    () =>
      Effect.gen(function* () {
        const dbPath = yield* databaseFile;
        yield* Effect.gen(function* () {
          const settled = yield* setupAuto("seed-settled", { successorOf: true });
          const archived = yield* setupAuto("seed-archived", { successorOf: true });
          const live = yield* setupAuto("seed-live", { successorOf: true });
          // A plain launch is no successor: recovery never seeds it.
          const plain = yield* setupAuto("seed-plain");
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          // Persist the historical state under review: active runs can survive a settlement/restart.
          const mark = (id: ThreadId, archived = false) =>
            Effect.gen(function* () {
              const now = yield* DateTime.now;
              yield* (yield* EventSink.EventSinkV2).write({
                events: [
                  {
                    id: EventId.make(`mark:${id}`),
                    type: "thread.metadata-updated",
                    threadId: id,
                    occurredAt: now,
                    payload: {
                      ...(yield* thread(id)),
                      ...(archived
                        ? { archivedAt: now }
                        : { settledAt: now, settledOverride: "settled" as const }),
                    },
                  },
                ],
              });
            });
          yield* mark(settled.successor);
          yield* mark(archived.successor, true);
          const store = (yield* ProjectionStore.ProjectionStoreV2) as {
            -readonly [
              K in keyof ProjectionStore.ProjectionStoreV2["Service"]
            ]: ProjectionStore.ProjectionStoreV2["Service"][K];
          };
          const eligible: ThreadId[] = [];
          let after = "";
          for (;;) {
            const page = yield* store.getAutoTakeoverPage("running", after, 1);
            assert.isAtMost(page.length, 1);
            if (page.length === 0) break;
            after = page[0]!.threadId;
            if (page[0]!.eligible) eligible.push(page[0]!.threadId);
          }
          assert.include(eligible, live.successor);
          assert.notInclude(eligible, settled.successor);
          assert.notInclude(eligible, archived.successor);
          assert.notInclude(eligible, plain.successor, "a plain launch is not seeded");
          const sql = yield* SqlClient.SqlClient;
          const plan =
            yield* sql`EXPLAIN QUERY PLAN SELECT DISTINCT thread_id FROM orchestration_v2_projection_runs
          INDEXED BY orchestration_v2_projection_runs_recovery_idx
          WHERE status IN ('queued','preparing','starting','running','waiting') AND status = 'running'
            AND thread_id > '' ORDER BY thread_id LIMIT 1`;
          assert.include(JSON.stringify(plan), "orchestration_v2_projection_runs_recovery_idx");
          yield* Effect.log("auto takeover seed plan", JSON.stringify(plan));
          // Schedule while live, then settle while the attempt waits for P's admission lock.
          const release = yield* holdLocks([live.predecessor]);
          const trying = yield* autoLogged("Auto takeover trying");
          const ended = yield* autoTakeoverEnded(live.successor);
          yield* orchestrator.recoverDelegatedTasks.pipe(
            Effect.provideService(AutoTakeoverSettings, {
              enabled: true,
              attempts: 1,
              retrySpacingMs: 0,
              seedBatchSize: 1,
            }),
          );
          yield* trying;
          yield* mark(live.successor);
          yield* release;
          yield* ended;
          // Manual takeover of both settled successors remains allowed.
          assert.isTrue((yield* takeover(settled.predecessor, settled.successor)).ok);
          yield* Effect.yieldNow;
          assert.isUndefined((yield* thread(live.predecessor)).continuedBy);
          assert.equal(ownerOf(yield* thread(live.child!)), live.predecessor);
          assert.isTrue((yield* takeover(live.predecessor, live.successor)).ok);
        }).pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
      }).pipe(Effect.scoped),
  );

  it.effect("startup recovery does nothing while the feature is off", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      const name = "restart-off";
      const predecessor = ThreadId.make(`${name}-p`);
      const inProcess = <A, E>(body: Effect.Effect<A, E, ProcessServices>) =>
        body.pipe(Effect.provide(Layer.fresh(layerAutoFile(dbPath, autoTakeoverOff))));
      const child = yield* inProcess(
        Effect.map(setupAuto(name, { successorOf: true }), (setup) => setup.child),
      );
      yield* inProcess(
        Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const store = (yield* ProjectionStore.ProjectionStoreV2) as {
            -readonly [
              K in keyof ProjectionStore.ProjectionStoreV2["Service"]
            ]: ProjectionStore.ProjectionStoreV2["Service"][K];
          };
          const original = store.getAutoTakeoverPage;
          let queries = 0;
          store.getAutoTakeoverPage = (...args) => {
            queries++;
            return original(...args);
          };
          yield* orchestrator.recoverDelegatedTasks;
          yield* Effect.yieldNow;
          assert.equal(queries, 0, "disabled recovery never queries candidates");
          store.getAutoTakeoverPage = original;
          assert.deepEqual(yield* orchestrator.autoTakeoversInFlight, []);
          assert.isUndefined((yield* thread(predecessor)).continuedBy);
          assert.equal(ownerOf(yield* thread(child)), predecessor);
        }),
      );
    }).pipe(Effect.scoped),
  );
});

/**
 * t3_thread_send from a moved child, through the real MCP service over these layers: a send to a
 * former owner reaches the current owner, also when a takeover commits mid-send.
 */
const layerMcpTest = OrchestratorMcpService.layer.pipe(
  Layer.provide(layerServerConfig.pipe(Layer.provide(NodeServices.layer))),
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      Layer.mock(SecretRequests.SecretRequests)({}),
      Layer.mock(RemoteDelegation.RemoteDelegation)({}),
      ServerSettings.layerTest(),
      NodeCrypto.layer,
    ),
  ),
  Layer.provideMerge(layerForwardTest),
);

/** A delegated child D of A, moved A -> B by a takeover; C is B's launched successor, E a bystander. */
const setupMovedChild = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projectId = ProjectId.make(`${name}-project`);
    const a = ThreadId.make(`${name}-a`);
    const b = ThreadId.make(`${name}-b`);
    const c = ThreadId.make(`${name}-c`);
    const e = ThreadId.make(`${name}-e`);
    const parent = yield* seedThread({ threadId: a, projectId, createProject: true });
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      createdBy: "agent",
      creationSource: "mcp",
      commandId: CommandId.make(`${name}-delegate`),
      parentThreadId: a,
      parentRunId: parent.runId,
      parentNodeId: parent.rootNodeId,
      task: "Investigate the migration.",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: "always",
    });
    const d = (yield* orchestrator.getThreadProjection(a)).subagents.find(
      (candidate) => candidate.childThreadId !== null,
    )!.childThreadId!;
    yield* seedThread({ threadId: b, projectId, launchedBy: a });
    assert.isTrue((yield* takeover(a, b)).ok, "A -> B");
    yield* seedThread({ threadId: c, projectId, launchedBy: b });
    yield* seedThread({ threadId: e, projectId });
    const scope: McpInvocationScope = {
      environmentId: EnvironmentId.make(`environment:${name}`),
      requestNamespace: `provider-session:${d}`,
      thread: {
        threadId: d,
        providerSessionId: `provider-session:${d}`,
        providerInstanceId: modelSelection.instanceId,
      },
      client: undefined,
      capabilities: new Set(["orchestration"]),
      issuedAt: 1,
    };
    const send = (threadId: ThreadId, tag: string) =>
      Effect.flatMap(OrchestratorMcpService.OrchestratorMcpService, (service) =>
        service.sendToThread(scope, {
          environmentId: "local",
          threadId,
          message: `Report ${tag}`,
          freshContext: true,
          clientRequestId: `${name}-${tag}`,
        } as never),
      ).pipe(
        Effect.map((sent) => {
          if (isOrchestratorMcpThreadSendRefused(sent)) throw new Error(`refused: ${sent.reason}`);
          return sent;
        }),
      );
    /** D's messages on `threadId`, by text. */
    const messagesFromD = (threadId: ThreadId) =>
      Effect.map(orchestrator.getThreadProjection(threadId), (projection) =>
        projection.messages
          .filter((message) => message.senderThreadId === d)
          .map((message) => message.text),
      );
    return { a, b, c, d, e, send, messagesFromD };
  });

it.layer(layerMcpTest)("t3_thread_send from a moved child", (it) => {
  it.effect("a send to a former owner lands once on the current owner, others keep theirs", () =>
    Effect.gen(function* () {
      const { a, b, c, d, e, send, messagesFromD } = yield* setupMovedChild("mcp-redirect");
      assert.isTrue((yield* takeover(b, c)).ok, "B -> C");
      assert.equal(ownerOf(yield* thread(d)), c);
      const toA = yield* send(a, "to-a");
      assert.equal(toA.threadId, c);
      assert.equal(toA.redirected?.fromThreadId, a);
      assert.equal(toA.redirected?.toThreadId, c);
      const toB = yield* send(b, "to-b");
      assert.equal(toB.threadId, c);
      assert.equal(toB.redirected?.fromThreadId, b);
      assert.equal(toB.redirected?.toThreadId, c);
      const toE = yield* send(e, "to-e");
      assert.equal(toE.threadId, e);
      assert.isUndefined(toE.redirected);
      assert.deepEqual(yield* messagesFromD(c), ["Report to-a", "Report to-b"]);
      assert.deepEqual(yield* messagesFromD(e), ["Report to-e"]);
      assert.deepEqual(yield* messagesFromD(a), []);
      assert.deepEqual(yield* messagesFromD(b), []);
    }),
  );

  it.effect("task ids from every former owner still resolve after the anchor moved on", () =>
    Effect.gen(function* () {
      const { a, b, c, d } = yield* setupMovedChild("mcp-alias");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const original = (yield* orchestrator.getThreadProjection(a)).subagents.find(
        (task) => task.childThreadId === d,
      )!;
      const anchorId = (yield* thread(d)).ownership!.anchorTaskId;
      assert.isTrue((yield* takeover(b, c)).ok, "B -> C");
      for (const [owner, taskId] of [
        [a, original.id],
        [b, anchorId],
        [c, anchorId],
      ] as const)
        assert.equal(
          (yield* service.taskStatus(parentScope(owner), taskId)).childThreadId,
          d,
          `task_status ${taskId} from ${owner}`,
        );
      // The old holders never stop the child; the current owner's anchor is the live one.
      const refused = yield* service.cancelTask(parentScope(b), { taskId: anchorId } as never);
      assert.equal(refused.status, "transferred");
    }),
  );

  it.effect("a takeover between the owner read and the dispatch sends to the new owner", () =>
    Effect.gen(function* () {
      const { a, b, c, d, send, messagesFromD } = yield* setupMovedChild("mcp-race");
      const reached = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      let reads = 0;
      probe.ownerRead = (child, owner) =>
        child === d && owner === b && reads++ === 0
          ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(proceed)))
          : Effect.void;
      const sending = yield* send(a, "raced").pipe(Effect.forkChild);
      yield* Deferred.await(reached);
      // D's owner read B; B -> C commits before the send reaches B's lock.
      assert.isTrue((yield* takeover(b, c)).ok, "B -> C");
      yield* Deferred.succeed(proceed, undefined);
      const sent = yield* Fiber.join(sending).pipe(Effect.ensuring(Effect.sync(resetProbe)));
      assert.equal(sent.threadId, c);
      assert.equal(sent.redirected?.fromThreadId, a);
      assert.equal(sent.redirected?.toThreadId, c);
      assert.deepEqual(yield* messagesFromD(c), ["Report raced"]);
      assert.deepEqual(yield* messagesFromD(b), []);
    }),
  );
});

it.layer(
  makeLayerTest(SqlitePersistence.layerMemory, autoTakeoverOff, {
    holdAgentNoticesForIdleThreads: true,
    providerInstances: { [modelSelection.instanceId]: { driver, enabled: true } },
  }),
)("agent notices to an idle thread", (it) => {
  const setupNotices = (name: string) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const management = yield* ThreadManagement.ThreadManagementService;
      const projectId = ProjectId.make(`${name}-project`);
      const sender = ThreadId.make(`${name}-sender`);
      const target = ThreadId.make(`${name}-target`);
      yield* seedThread({ threadId: sender, projectId, createProject: true });
      yield* seedThread({ threadId: target, projectId });
      const send = (key: string, text: string, urgentReason?: string) =>
        management.sendToThread({
          projectId,
          threadId: target,
          commandId: CommandId.make(`${name}-command-${key}`),
          messageId: MessageId.make(`${name}-message-${key}`),
          text,
          attachments: [],
          mode: "auto",
          senderThreadId: sender,
          createdBy: "agent",
          creationSource: "mcp",
          ...(urgentReason === undefined ? {} : { urgentReason }),
        });
      /** The target's runs after its seeded one: which message, its status, whether it is held. */
      const sentRuns = Effect.map(orchestrator.getThreadProjection(target), ({ runs }) =>
        runs
          .filter((run) => run.ordinal > 1)
          .toSorted((left, right) => left.ordinal - right.ordinal)
          .map((run) => [
            run.userMessageId.replace(`${name}-message-`, ""),
            run.status === "queued" || run.status === "cancelled" ? run.status : "started",
            run.status === "queued" && run.queueHeld === true,
          ]),
      );
      return { target, send, sentRuns };
    });

  it.effect("wait held, and an urgent retry starts the held copy", () =>
    Effect.gen(function* () {
      const { target, send, sentRuns } = yield* setupNotices("notice-retry");
      yield* endChildRun(target);
      yield* send("a", "FYI: the branch moved.");
      assert.deepEqual(yield* sentRuns, [["a", "queued", true]]);
      yield* send("a", "FYI: the branch moved.", "blocking question");
      assert.deepEqual(yield* sentRuns, [["a", "started", false]]);
    }),
  );

  it.effect("an urgent resend in other words replaces the held copy", () =>
    Effect.gen(function* () {
      const { target, send, sentRuns } = yield* setupNotices("notice-reworded");
      yield* endChildRun(target);
      yield* send("a", "FYI: the branch moved.");
      yield* send("b", "Stop: the branch moved under you.", "blocking question");
      assert.deepEqual(yield* sentRuns, [
        ["a", "cancelled", false],
        ["b", "started", false],
      ]);
      // The held copy does not run once the urgent one is done.
      yield* endChildRun(target);
      yield* (yield* TestQuiescence).awaitIdle;
      assert.deepEqual(yield* sentRuns, [
        ["a", "cancelled", false],
        ["b", "started", false],
      ]);
    }),
  );

  it.effect("are not held while the target works", () =>
    Effect.gen(function* () {
      const { send, sentRuns } = yield* setupNotices("notice-active");
      yield* send("a", "FYI: the branch moved.");
      assert.deepEqual(yield* sentRuns, [["a", "queued", false]]);
    }),
  );
});

/** C hands its open task to a successor as t3_thread_launch does for a delegated child. */
const handOff = (
  parent: ThreadId,
  taskId: NodeId,
  from: ThreadId,
  key: string,
  agentExecutionIntent?: { readonly modelSelection: ModelSelection },
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator
      .dispatch({
        type: "delegated_task.handoff",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make(key),
        parentThreadId: parent,
        taskId,
        fromChildThreadId: from,
        message: "Continue the migration.",
        modelSelection,
        ...(agentExecutionIntent === undefined ? {} : { agentExecutionIntent }),
        runtimeMode: "full-access",
        interactionMode: "default",
      })
      .pipe(Effect.exit); // A refused handoff records nothing; the task row shows the outcome.
    return (yield* orchestrator.getThreadProjection(parent)).subagents.find(
      (task) => task.id === taskId,
    )!;
  });

const taskOf = (parent: ThreadId, taskId: NodeId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.getThreadProjection(parent),
  ).pipe(Effect.map((projection) => projection.subagents.find((task) => task.id === taskId)!));

it.layer(layerTest)("delegated child handoff", (it) => {
  it.effect("H1: the successor is a sibling child bound to the parent's task", () =>
    Effect.gen(function* () {
      const s = yield* setup("h1");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const task = yield* handOff(s.predecessor, s.taskId, s.child, "h1-handoff");
      const successor = task.childThreadId!;
      assert.notEqual(successor, s.child);
      assert.deepEqual(task.handedOffFrom, [s.child]);
      const projection = yield* orchestrator.getThreadProjection(successor);
      assert.equal(projection.thread.lineage.relationshipToParent, "subagent");
      assert.equal(projection.thread.lineage.parentThreadId, s.predecessor);
      assert.deepEqual(projection.thread.forkedFrom, { type: "node", nodeId: s.taskId });
      assert.equal(projection.runs.length, 1, "the successor starts on the brief");
      const item = (yield* orchestrator.getThreadProjection(s.predecessor)).turnItems.find(
        (row) => row.type === "subagent" && row.subagentId === s.taskId,
      );
      assert.equal(item?.type === "subagent" ? item.childThreadId : null, successor);
      assert.include(item?.type === "subagent" ? item.progress : "", "Handed off to successor");
    }),
  );

  it.effect("a finished old child does not wait for the children its successor took over", () =>
    Effect.gen(function* () {
      const s = yield* setup("h1-settle");
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const nested = yield* delegateFrom(s.child, "h1-settle-nested");
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "h1-settle-handoff"))
        .childThreadId!;
      assert.isTrue((yield* takeover(s.child, successor)).ok);
      assert.equal(ownerOf(yield* thread(nested)), successor);
      yield* endRun(s.child);
      // The handoff moved the only open task away, so the sweep treats the old child as reported
      // and never asks whether a child it created still runs.
      const rows = yield* store.getSettlementCandidates(undefined, true);
      assert.equal(rows.find((row) => row.id === s.child)?.subagentParentOpen, false);
      assert.include(yield* store.listAppOwnedChildThreadIds(s.child, true), nested);
    }),
  );

  it.effect("R4: the successor works in the old child's project and checkout", () =>
    Effect.gen(function* () {
      const s = yield* setup("r4-workspace");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("r4-workspace-child-worktree"),
        threadId: s.child,
        branch: "feature/child",
        worktreePath: "/worktrees/child",
      });
      const task = yield* handOff(s.predecessor, s.taskId, s.child, "r4-workspace-handoff");
      const child = (yield* orchestrator.getThreadProjection(s.child)).thread;
      const successor = (yield* orchestrator.getThreadProjection(task.childThreadId!)).thread;
      assert.equal(successor.projectId, child.projectId);
      assert.equal(successor.branch, "feature/child");
      assert.equal(successor.worktreePath, "/worktrees/child");
      assert.equal(
        (yield* orchestrator.getThreadProjection(task.childThreadId!)).runs.length,
        1,
        "the successor starts at once, with no workspace to prepare",
      );
    }),
  );

  it.effect("H2: only the successor's result reaches the parent, once, across a chain", () =>
    Effect.gen(function* () {
      const s = yield* setup("h2");
      const first = (yield* handOff(s.predecessor, s.taskId, s.child, "h2-a")).childThreadId!;
      // The old child's own last message after the handoff is not the task's result.
      yield* replyOnChild(s.child, "partial from the old child");
      yield* finishChild(s.child);
      assert.isNull((yield* taskOf(s.predecessor, s.taskId)).result);
      // The successor hands off again; the second successor's result is the one result.
      const second = (yield* handOff(s.predecessor, s.taskId, first, "h2-b")).childThreadId!;
      assert.notEqual(second, first);
      yield* finishChild(first);
      const between = yield* taskOf(s.predecessor, s.taskId);
      assert.isNull(between.result, "the first successor's end is not the result either");
      assert.deepEqual(between.handedOffFrom, [s.child, first]);
      yield* replyOnChild(second, "final from the last successor");
      yield* finishChild(second);
      const task = yield* taskOf(s.predecessor, s.taskId);
      assert.equal(task.result, "final from the last successor");
      assert.equal(task.status, "completed");
      assert.isTrue(notifiable(task));
    }),
  );

  it.effect("H3: task_cancel on the original task id stops the current successor", () =>
    Effect.gen(function* () {
      const s = yield* setup("h3");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "h3-a")).childThreadId!;
      // task_cancel resolves the child from the task row, as the MCP handler does.
      const bound = (yield* taskOf(s.predecessor, s.taskId)).childThreadId!;
      assert.equal(bound, successor);
      yield* orchestrator.cancelDelegatedTask({
        parentThreadId: s.predecessor,
        taskId: s.taskId,
        command: {
          type: "thread.stop",
          commandId: CommandId.make("h3-cancel"),
          threadId: bound,
          stopDelegatedTasks: false,
        },
        stopDescendants: () => Effect.void,
      });
      const task = yield* taskOf(s.predecessor, s.taskId);
      assert.isDefined(task.cancelledRunId, "the task is cancelled");
      const successorRuns = (yield* orchestrator.getThreadProjection(successor)).runs;
      assert.isTrue(successorRuns.some((run) => run.id === task.cancelledRunId));
    }),
  );

  it.effect("H4: a finished task, a repeat and an ex-child's second launch do not rebind", () =>
    Effect.gen(function* () {
      // Finished first: no successor, the result stays the old child's.
      const done = yield* setup("h4-done");
      yield* replyOnChild(done.child, "done before the handoff");
      yield* finishChild(done.child);
      const kept = yield* handOff(done.predecessor, done.taskId, done.child, "h4-done-a");
      assert.equal(kept.childThreadId, done.child);
      assert.equal(kept.result, "done before the handoff");
      assert.isUndefined(kept.handedOffFrom);
      // A repeat of one handoff makes one successor; a second launch by C rebinds nothing.
      const s = yield* setup("h4");
      const first = (yield* handOff(s.predecessor, s.taskId, s.child, "h4-a")).childThreadId!;
      const replay = yield* handOff(s.predecessor, s.taskId, s.child, "h4-a");
      assert.equal(replay.childThreadId, first);
      const again = yield* handOff(s.predecessor, s.taskId, s.child, "h4-b");
      assert.equal(again.childThreadId, first);
      assert.deepEqual(again.handedOffFrom, [s.child]);
    }),
  );

  it.effect("H5: a handoff racing the old child's end delivers one result", () =>
    Effect.gen(function* () {
      const s = yield* setup("h5");
      yield* replyOnChild(s.child, "old child's final");
      yield* Effect.all([handOff(s.predecessor, s.taskId, s.child, "h5-a"), finishChild(s.child)], {
        concurrency: "unbounded",
      });
      const after = yield* taskOf(s.predecessor, s.taskId);
      if (after.childThreadId === s.child) {
        // The result won: no successor was bound and the result is the old child's.
        assert.equal(after.result, "old child's final");
        assert.isUndefined(after.handedOffFrom);
        return;
      }
      // The rebind won: the old child's end wrote nothing; the successor's is the one result.
      assert.isNull(after.result);
      yield* replyOnChild(after.childThreadId!, "successor's final");
      yield* finishChild(after.childThreadId!);
      assert.equal((yield* taskOf(s.predecessor, s.taskId)).result, "successor's final");
    }),
  );

  it.effect("H6: the binding persists across a restart and recovery", () =>
    Effect.gen(function* () {
      const s = yield* setup("h6");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "h6-a")).childThreadId!;
      yield* outbox.reconcileAfterProcessLoss;
      yield* orchestrator.recoverDelegatedTasks;
      const replay = yield* handOff(s.predecessor, s.taskId, s.child, "h6-a");
      assert.equal(replay.childThreadId, successor);
      yield* replyOnChild(successor, "after restart");
      yield* finishChild(successor);
      assert.equal((yield* taskOf(s.predecessor, s.taskId)).result, "after restart");
    }),
  );
});

/** Ends `child`'s latest run as the provider would, without waiting for any result write. */
const endRun = (child: ThreadId, status: "completed" | "rolled_back" = "completed") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const run = (yield* orchestrator.getThreadProjection(child)).runs.toSorted(
      (a, b) => b.ordinal - a.ordinal,
    )[0]!;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`end:${run.id}`),
          type: "run.updated",
          threadId: child,
          runId: run.id,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: { ...run, status, completedAt: now },
        },
      ],
    });
  });

/** The parent's own MCP session, as delegate_task's caller. */
const parentScope = (parent: ThreadId): McpInvocationScope => ({
  environmentId: EnvironmentId.make(`environment:${parent}`),
  requestNamespace: `provider-session:${parent}`,
  thread: {
    threadId: parent,
    providerSessionId: `provider-session:${parent}`,
    providerInstanceId: modelSelection.instanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

/** The parent's t3_thread_wait on `child` until its delegated work settles. */
const waitOn = (parent: ThreadId, child: ThreadId) =>
  Effect.flatMap(OrchestratorMcpService.OrchestratorMcpService, (service) =>
    service.waitForThread(parentScope(parent), {
      threadId: child,
      timeoutMs: 45_000,
      untilDelegatedWorkSettled: true,
    } as never),
  );
/** Joins within real time, so a wait that never follows fails instead of hanging. */
const joinWithin = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  TestClock.withLive(Fiber.join(fiber).pipe(Effect.timeout("10 seconds")));
const settleLive = TestClock.withLive(Effect.sleep("150 millis"));

it.layer(layerMcpTest)("delegated child handoff over MCP", (it) => {
  it.effect.each(["person", "agent"] as const)(
    "task Stop by %s reaches only the queued follow-up, including behind unrelated work",
    (caller) =>
      Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const hold = yield* DispatchHold.DispatchHold;
        for (const order of ["idle", "busy", "started"] as const) {
          const name = `stop-queue-${caller}-${order}`;
          const s = yield* setup(name);
          yield* finishChild(s.child);
          const child = orchestrator.getThreadProjection(s.child);
          if (order === "busy") yield* messageTo(s.child, `${name}-other`, "user");
          const before = (yield* child).runs.at(-1)!;
          const send = messageTo(s.child, name, "user");
          if (order === "busy") yield* send;
          else yield* hold.hold.pipe(Effect.andThen(send), Effect.ensuring(hold.release));
          const queued = (yield* child).runs.at(-1)!;
          assert.equal(queued.status, "queued");
          const taskId = queued.delegatedTaskId!;
          const task = yield* taskOf(s.predecessor, taskId);
          assert.equal(task.status, "pending");
          assert.equal(task.queuedChildRunId, queued.id);
          const start = orchestrator.dispatch({
            type: "queued-run.start",
            threadId: s.child,
            commandId: CommandId.make(`${name}-start`),
            runId: queued.id,
            onlyThisRun: true,
          });
          if (caller === "person") {
            const subagentTarget = {
              ownerThreadId: s.predecessor,
              subagentId: taskId,
              runId: queued.id,
            };
            if (order === "started") yield* start;
            yield* orchestrator.dispatch({
              type: "thread.stop",
              threadId: s.child,
              commandId: CommandId.make(`${name}-stop`),
              subagentTarget,
            });
          } else {
            const reached = yield* Deferred.make<void>();
            const proceed = yield* Deferred.make<void>();
            probe.taskBindingRead = () =>
              Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(proceed)));
            const cancel = yield* service
              .cancelTask(parentScope(s.predecessor), { taskId })
              .pipe(Effect.ensuring(Effect.sync(resetProbe)), Effect.forkChild);
            yield* Deferred.await(reached);
            if (order === "started") yield* start;
            yield* Deferred.succeed(proceed, undefined);
            assert.equal((yield* joinWithin(cancel)).status, "cancel_requested");
            assert.equal((yield* taskOf(s.predecessor, taskId)).cancelledRunId, queued.id);
          }
          const after = yield* child;
          const stopped = after.runs.find((run) => run.id === queued.id)!;
          if (order === "started") assert.equal(stopped.status, "interrupted");
          else if (caller === "agent") assert.equal(stopped.status, "cancelled");
          else {
            assert.equal(stopped.status, "queued");
            assert.isTrue(stopped.queueHeld);
          }
          assert.equal(after.runs.find((run) => run.id === before.id)?.status, before.status);
        }
      }),
  );

  it.effect.each(["person", "agent"] as const)(
    "task Stop by %s follows an untagged completion turn and its nested worker",
    (caller) =>
      Effect.gen(function* () {
        const name = `stop-wake-${caller}`;
        const s = yield* setup(name);
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        yield* finishChild(s.child);
        yield* messageTo(s.child, name, "user");
        const child = orchestrator.getThreadProjection(s.child);
        const followup = (yield* child).runs.at(-1)!;
        const taskId = followup.delegatedTaskId!;
        const first = yield* delegateFrom(s.child, `${name}-first`, followup.id);
        yield* endRun(s.child);
        yield* finishChild(first);
        const runId = yield* queuePredecessorWake(
          { ...s, predecessor: s.child, predecessorRunId: followup.id },
          name,
        );
        const wake = (yield* child).runs.find((run) => run.id === runId)!;
        assert.isUndefined(wake.delegatedTaskId);
        assert.equal(wake.status, "starting");
        const worker = yield* delegateFrom(s.child, `${name}-nested`, runId);
        const commandId = CommandId.make(`${name}-stop`);
        const stop = (subagentId: NodeId, id: CommandId) =>
          orchestrator.dispatch({
            type: "thread.stop",
            threadId: s.child,
            commandId: id,
            subagentTarget: { ownerThreadId: s.predecessor, subagentId, runId },
          });
        const wrong = yield* stop(s.taskId, CommandId.make(`${name}-wrong`)).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(wrong));
        assert.equal((yield* child).runs.at(-1)!.status, "starting");
        if (caller === "person") {
          yield* stop(taskId, commandId);
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          const effect = yield* outbox.get(`effect:${commandId}:delegated-tasks.stop`);
          const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
          yield* executor.execute(Option.getOrThrow(effect), { willRetry: false });
        } else {
          const cancelled = yield* service.cancelTask(parentScope(s.predecessor), { taskId });
          assert.equal(cancelled.status, "cancel_requested");
          assert.equal((yield* taskOf(s.predecessor, taskId)).cancelledRunId, runId);
        }
        assert.equal((yield* child).runs.find((run) => run.id === runId)?.status, "interrupted");
        const stopped = (yield* orchestrator.getThreadProjection(worker)).runs[0]!;
        assert.equal(stopped.status, "interrupted");
      }),
  );

  it.effect("task_cancel and task Stop refuse a new attempt of the same open task", () =>
    Effect.gen(function* () {
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const s = yield* setup("stop-attempt");
      const nested = yield* delegateGrandchild(s.child, "stop-attempt");
      const child = orchestrator.getThreadProjection(s.child);
      const runId = (yield* child).runs[0]!.id;
      const reached = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      probe.taskBindingRead = () =>
        Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(proceed)));
      const cancelling = yield* service
        .cancelTask(parentScope(s.predecessor), { taskId: s.taskId })
        .pipe(Effect.flip, Effect.ensuring(Effect.sync(resetProbe)), Effect.forkChild);
      yield* Deferred.await(reached);
      yield* endRun(s.child);
      yield* messageTo(s.child, "stop-attempt-next", "user");
      const next = (yield* child).runs.at(-1)!;
      assert.notEqual(next.id, runId);
      assert.equal(next.status, "starting");
      assert.isNull((yield* taskOf(s.predecessor, s.taskId)).result);
      assert.isUndefined(next.delegatedTaskId);
      const stale = yield* orchestrator
        .dispatch({
          type: "thread.stop",
          threadId: s.child,
          commandId: CommandId.make("stop-attempt-stale"),
          subagentTarget: { ownerThreadId: s.predecessor, subagentId: s.taskId, runId },
        })
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(stale));
      yield* Deferred.succeed(proceed, undefined);
      const refusal = yield* joinWithin(cancelling);
      assert.equal(refusal.code, "task_not_cancellable");
      assert.include(refusal.message, "started another run");
      assert.deepEqual((yield* child).runs.at(-1), next);
      assert.equal((yield* orchestrator.getThreadProjection(nested)).runs[0]!.status, "starting");
    }),
  );

  it.effect("task_cancel refuses a child reused between the task read and Stop", () =>
    Effect.gen(function* () {
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const s = yield* setup("cancel-reused");
      const reached = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      probe.taskBindingRead = (_taskId, child) =>
        child === s.child
          ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(proceed)))
          : Effect.void;
      const cancelling = yield* service
        .cancelTask(parentScope(s.predecessor), { taskId: s.taskId })
        .pipe(Effect.exit, Effect.ensuring(Effect.sync(resetProbe)), Effect.forkChild);
      yield* Deferred.await(reached);
      yield* finishChild(s.child);
      const newer = yield* thirdPartyTurn(s, "cancel-reused");
      yield* Deferred.succeed(proceed, undefined);
      assert.isTrue(Exit.isFailure(yield* joinWithin(cancelling)));
      assert.deepEqual((yield* orchestrator.getThreadProjection(s.child)).runs.at(-1), newer);
    }),
  );

  it.effect("task_cancel stops nested work while user Stops and another cancel wait", () =>
    Effect.gen(function* () {
      const { ThreadTakeoverProbe } = yield* Effect.promise(() => import("./ThreadTakeover.ts"));
      const defaults = yield* ThreadTakeoverProbe;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const setupTree = yield* setup("cancel-tree");
      const { predecessor, child, taskId } = setupTree;
      const nested = yield* delegateGrandchild(child, "cancel-tree");
      const read = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      const cancel = service.cancelTask(parentScope(predecessor), { taskId });
      const first = yield* cancel.pipe(
        Effect.provideService(ThreadTakeoverProbe, {
          ...defaults,
          stopTasksRead: (id) =>
            id === child
              ? Deferred.succeed(read, undefined).pipe(Effect.andThen(Deferred.await(proceed)))
              : Effect.void,
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(read);
      const stop = (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.stop",
          threadId,
          commandId: CommandId.make(`user-stop:${threadId}`),
        });
      const late = yield* delegateFrom(child, "cancel-late").pipe(
        Effect.exit,
        Effect.forkChild({ startImmediately: true }),
      );
      const parentStop = yield* stop(predecessor).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      const workerStop = yield* stop(child).pipe(Effect.forkChild({ startImmediately: true }));
      const secondRead = yield* Deferred.make<void>();
      const releaseSecond = yield* Deferred.make<void>();
      const second = yield* cancel.pipe(
        Effect.provideService(ThreadTakeoverProbe, {
          ...defaults,
          taskBindingRead: () =>
            Deferred.succeed(secondRead, undefined).pipe(
              Effect.andThen(Deferred.await(releaseSecond)),
            ),
        }),
        Effect.flip,
        Effect.forkChild,
      );
      yield* Deferred.await(secondRead);
      yield* Deferred.succeed(proceed, undefined);
      assert.equal((yield* joinWithin(first)).status, "cancel_requested");
      yield* joinWithin(parentStop);
      yield* joinWithin(workerStop);
      assert.isTrue(Exit.isFailure(yield* joinWithin(late)));
      assert.lengthOf((yield* orchestrator.getThreadProjection(child)).subagents, 1);
      for (const id of [child, nested]) {
        const { runs } = yield* orchestrator.getThreadProjection(id);
        assert.include(["cancelled", "interrupted"], runs[0]!.status);
      }
      const next = yield* thirdPartyTurn(setupTree, "cancel-tree");
      assert.equal(next.status, "starting");
      yield* Deferred.succeed(releaseSecond, undefined);
      const repeated = yield* joinWithin(second);
      assert.equal(repeated.code, "task_not_cancellable");
      assert.include(repeated.message, "moved, ended or started another run");
      assert.isTrue((yield* stop(child)).replayed);
      assert.deepEqual((yield* orchestrator.getThreadProjection(child)).runs.at(-1), next);
    }),
  );

  it.effect("task_cancel stops open work on an idle nested worker", () =>
    Effect.gen(function* () {
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const sink = yield* EventSink.EventSinkV2;
      const { predecessor, child, taskId } = yield* setup("cancel-idle");
      const nested = yield* delegateGrandchild(child, "cancel-idle");
      const runId = yield* finishChild(nested);
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("cancel-idle-limit"),
            type: "thread.metadata-updated",
            threadId: nested,
            occurredAt: now,
            payload: {
              ...(yield* thread(nested)),
              limitRecovery: { runId, resetAt: DateTime.formatIso(now), autoResume: true },
            },
          },
        ],
      });
      const cancelling = yield* service
        .cancelTask(parentScope(predecessor), { taskId })
        .pipe(Effect.forkChild);
      yield* joinWithin(cancelling);
      assert.isFalse((yield* thread(nested)).limitRecovery?.autoResume);
    }),
  );

  it.effect("R2-1: a handoff between task_cancel's read and its stop cancels the successor", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-cancel");
      const nested = yield* delegateGrandchild(s.child, "r2-cancel");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const reached = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      let reads = 0;
      probe.taskBindingRead = (_taskId, child) =>
        child === s.child && reads++ === 0
          ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(proceed)))
          : Effect.void;
      const cancelling = yield* service
        .cancelTask(parentScope(s.predecessor), {
          taskId: s.taskId,
          clientRequestId: "r2-cancel-key",
        } as never)
        .pipe(Effect.forkChild);
      yield* Deferred.await(reached);
      // task_cancel read C; C's handoff commits before cancellation takes the parent's lock.
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-cancel-a"))
        .childThreadId!;
      assert.notEqual(successor, s.child);
      assert.isTrue((yield* takeover(s.child, successor)).ok);
      assert.equal(ownerOf(yield* thread(nested)), successor);
      yield* Deferred.succeed(proceed, undefined);
      const cancelled = yield* joinWithin(cancelling).pipe(
        Effect.ensuring(Effect.sync(resetProbe)),
      );
      assert.equal(cancelled.status, "cancel_requested");
      assert.equal(
        (yield* orchestrator.getThreadProjection(nested)).runs[0]!.status,
        "interrupted",
      );
      const task = yield* taskOf(s.predecessor, s.taskId);
      assert.equal(task.childThreadId, successor, "the binding stays the successor's");
      assert.isDefined(task.cancelledRunId, "the task is cancelled");
      const successorRuns = (yield* orchestrator.getThreadProjection(successor)).runs;
      assert.isTrue(
        successorRuns.some((run) => run.id === task.cancelledRunId),
        "the successor's run is the cancelled one",
      );
    }),
  );

  it.effect("a new owner's message and wait follow the old child's handoff", () =>
    Effect.gen(function* () {
      // A owns C; A -> B moves C to B, whose task for it gets a new id; C hands off to D.
      const s = yield* setup("r2-send-owner");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok, "A -> B");
      const onB = (yield* orchestrator.getThreadProjection(s.successor)).subagents.find(
        (task) => task.childThreadId === s.child,
      )!;
      assert.notEqual(onB.id, s.taskId);
      const current = (yield* handOff(s.successor, onB.id, s.child, "r2-send-owner-a"))
        .childThreadId!;
      assert.notEqual(current, s.child);
      const sent = yield* service.sendToThread(parentScope(s.successor), {
        environmentId: "local",
        threadId: s.child,
        message: "Use the new schema.",
        freshContext: true,
        clientRequestId: "r2-send-owner-b",
      } as never);
      const received = (threadId: ThreadId) =>
        Effect.map(
          orchestrator.getThreadProjection(threadId),
          ({ messages }) =>
            messages.filter((message) => message.text === "Use the new schema.").length,
        );
      assert.equal(sent.threadId, current);
      assert.equal(yield* received(current), 1);
      assert.equal(yield* received(s.child), 0);
      yield* endRun(s.child);
      const waiting = yield* waitOn(s.successor, s.child).pipe(Effect.forkChild);
      yield* TestClock.adjust("46 seconds");
      const result = yield* joinWithin(waiting);
      assert.equal(result.threadId, current);
      assert.isTrue(result.timedOut);
      assert.isDefined(result.next);
    }),
  );

  it.effect("R2-2a: a wait started before the handoff answers with the successor's result", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-wait-before");
      const waiting = yield* waitOn(s.predecessor, s.child).pipe(Effect.forkChild);
      yield* settleLive;
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-wb-a"))
        .childThreadId!;
      // The old child's end is not the answer.
      yield* replyOnChild(s.child, "partial from the old child");
      yield* endRun(s.child);
      yield* settleLive;
      yield* replyOnChild(successor, "final from the successor");
      const finalRun = yield* finishChild(successor);
      const result = yield* joinWithin(waiting);
      assert.equal(result.threadId, successor);
      assert.equal(result.resultRun?.runId, finalRun);
      assert.equal(result.resultRun?.status, "completed");
    }),
  );

  it.effect("R2-2b: a wait started after the handoff with the original child id follows it", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-wait-after");
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-wa-a"))
        .childThreadId!;
      yield* endRun(s.child);
      const waiting = yield* waitOn(s.predecessor, s.child).pipe(Effect.forkChild);
      yield* settleLive;
      yield* replyOnChild(successor, "final from the successor");
      const finalRun = yield* finishChild(successor);
      const result = yield* joinWithin(waiting);
      assert.equal(result.threadId, successor);
      assert.equal(result.resultRun?.runId, finalRun);
    }),
  );

  it.effect("R2-2c: a wait follows a two-successor chain to the last result", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-wait-chain");
      const waiting = yield* waitOn(s.predecessor, s.child).pipe(Effect.forkChild);
      yield* settleLive;
      const first = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-wc-a")).childThreadId!;
      yield* endRun(s.child);
      const second = (yield* handOff(s.predecessor, s.taskId, first, "r2-wc-b")).childThreadId!;
      yield* replyOnChild(first, "partial from the first successor");
      yield* endRun(first);
      yield* settleLive;
      yield* replyOnChild(second, "final from the last successor");
      const finalRun = yield* finishChild(second);
      const result = yield* joinWithin(waiting);
      assert.equal(result.threadId, second);
      assert.equal(result.resultRun?.runId, finalRun);
      assert.equal(
        (yield* taskOf(s.predecessor, s.taskId)).result,
        "final from the last successor",
      );
    }),
  );

  it.effect("R2-3: a send to the old child id reaches the last successor and says so", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-send");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const first = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-send-a")).childThreadId!;
      yield* endRun(s.child);
      const second = (yield* handOff(s.predecessor, s.taskId, first, "r2-send-b")).childThreadId!;
      yield* endRun(first);
      const sent = yield* service.sendToThread(parentScope(s.predecessor), {
        threadId: s.child,
        message: "Also cover the edge case.",
        mode: "queue",
        clientRequestId: "r2-send-key",
      } as never);
      assert.isFalse(isOrchestratorMcpThreadSendRefused(sent));
      if (isOrchestratorMcpThreadSendRefused(sent)) return;
      assert.equal(sent.threadId, second);
      assert.equal(sent.redirected?.fromThreadId, s.child);
      assert.equal(sent.redirected?.toThreadId, second);
      const texts = (threadId: ThreadId) =>
        Effect.map(orchestrator.getThreadProjection(threadId), (projection) =>
          projection.messages.map((message) => message.text),
        );
      assert.include(yield* texts(second), "Also cover the edge case.");
      assert.notInclude(yield* texts(s.child), "Also cover the edge case.");
    }),
  );
});

/** `replyOnChild` plus the timeline entry that shows the reply to a reader of C's thread. */
const showReplyOnChild = (child: ThreadId, text: string) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const runId = yield* replyOnChild(child, text);
    const now = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`reply-item:${runId}`),
          type: "turn-item.updated",
          threadId: child,
          runId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`reply-item:${runId}`),
            threadId: child,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1_000,
            type: "assistant_message",
            messageId: MessageId.make(`reply:${runId}`),
            status: "completed",
            title: null,
            text,
            streaming: false,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          },
        },
      ],
    });
  });

/** The state of the notice about C's result on `holder`, after `reader` read C's thread. */
const deliveryAfterRead = (reader: ThreadId, holder: ThreadId, child: ThreadId, runId: RunId) =>
  Effect.gen(function* () {
    const service = yield* OrchestratorMcpService.OrchestratorMcpService;
    yield* service.readThread(parentScope(reader), { threadId: child });
    const task = yield* recordedTask(holder, child, runId);
    assert.isDefined(task, "the successor records the child's result");
    return task?.completionDelivery?.state;
  });

it.layer(layerMcpTest)("reading a moved child's result", (it) => {
  it.effect(
    "a result that arrived after the takeover is acknowledged by the new owner's read",
    () =>
      Effect.gen(function* () {
        const s = yield* setup("read-moved-live");
        yield* takeover(s.predecessor, s.successor);
        yield* showReplyOnChild(s.child, "found the cause");
        const runId = yield* finishChild(s.child);
        assert.notEqual(
          yield* deliveryAfterRead(s.predecessor, s.successor, s.child, runId),
          "acknowledged",
          "a former owner's read acknowledges nothing for the new one",
        );
        assert.equal(
          yield* deliveryAfterRead(s.successor, s.successor, s.child, runId),
          "acknowledged",
        );
      }),
  );

  it.effect("a result that waited on the predecessor is acknowledged by the new owner's read", () =>
    Effect.gen(function* () {
      const s = yield* setup("read-moved-finished", { completionWake: "settled_only" });
      yield* showReplyOnChild(s.child, "found the cause");
      const runId = yield* finishChild(s.child);
      yield* takeover(s.predecessor, s.successor);
      assert.equal(
        yield* deliveryAfterRead(s.successor, s.successor, s.child, runId),
        "acknowledged",
      );
    }),
  );

  it.effect("after two moves only the last owner's read acknowledges the result", () =>
    Effect.gen(function* () {
      const s = yield* setup("read-moved-chain");
      const last = yield* seedSuccessorOf(s, "read-moved-chain");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      assert.isTrue((yield* takeover(s.successor, last)).ok);
      yield* showReplyOnChild(s.child, "found the cause");
      const runId = yield* finishChild(s.child);
      for (const former of [s.predecessor, s.successor]) {
        assert.notEqual(yield* deliveryAfterRead(former, last, s.child, runId), "acknowledged");
      }
      assert.equal(yield* deliveryAfterRead(last, last, s.child, runId), "acknowledged");
    }),
  );

  it.effect("a thread that took its child back acknowledges the result by reading it", () =>
    Effect.gen(function* () {
      const s = yield* setup("read-moved-back");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      assert.isTrue((yield* takeover(s.successor, s.predecessor)).ok);
      yield* showReplyOnChild(s.child, "found the cause");
      const runId = yield* finishChild(s.child);
      // The closed row of the first move must not swallow the wake owed to the creator.
      assert.isTrue(notifiable(yield* recordedTask(s.predecessor, s.child, runId)));
      assert.notEqual(
        yield* deliveryAfterRead(s.successor, s.predecessor, s.child, runId),
        "acknowledged",
      );
      assert.equal(
        yield* deliveryAfterRead(s.predecessor, s.predecessor, s.child, runId),
        "acknowledged",
      );
    }),
  );
});

/**
 * Holds the old child's result finalization before it takes the parent's lock, starts the parent's
 * wait and ends the old child. Returns once the wait saw the child settle (the gate's probe) or,
 * on a build without the gate, already answered.
 */
const lateHandoffWindow = (name: string) =>
  Effect.gen(function* () {
    const s = yield* setup(name);
    const finalizing = yield* Deferred.make<void>();
    const finalize = yield* Deferred.make<void>();
    const sawSettled = yield* Deferred.make<void>();
    let reads = 0;
    probe.ownerRead = (child) =>
      child === s.child && reads++ === 0
        ? Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(finalize)))
        : Effect.void;
    probe.waitChildSettled = (taskId, child) =>
      taskId === s.taskId && child === s.child
        ? Deferred.succeed(sawSettled, undefined).pipe(Effect.asVoid)
        : Effect.void;
    const waiting = yield* waitOn(s.predecessor, s.child).pipe(Effect.forkChild);
    yield* replyOnChild(s.child, "old child's final");
    yield* endRun(s.child);
    yield* TestClock.withLive(Deferred.await(finalizing).pipe(Effect.timeout("10 seconds")));
    yield* TestClock.withLive(
      Effect.raceFirst(Deferred.await(sawSettled), Effect.asVoid(Fiber.await(waiting))).pipe(
        Effect.timeout("10 seconds"),
      ),
    );
    return { ...s, waiting, releaseFinalize: Deferred.succeed(finalize, undefined) };
  });

it.layer(layerMcpTest)("delegated child handoff during the old child's finalization", (it) => {
  it.effect(
    "R2b-1a: a handoff after the old child settled, before its result, moves the wait",
    () =>
      Effect.gen(function* () {
        const s = yield* lateHandoffWindow("r2b-late");
        // The wait saw C settle while P's task is still open; C's handoff wins P's lock.
        const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2b-late-a"))
          .childThreadId!;
        assert.notEqual(successor, s.child, "the handoff commits before finalization");
        yield* s.releaseFinalize;
        yield* replyOnChild(successor, "final from the successor");
        const finalRun = yield* finishChild(successor);
        const result = yield* joinWithin(s.waiting).pipe(Effect.ensuring(Effect.sync(resetProbe)));
        assert.equal(result.threadId, successor, "the wait answers for the successor");
        assert.equal(result.resultRun?.runId, finalRun);
        assert.isFalse(result.timedOut);
        assert.equal((yield* taskOf(s.predecessor, s.taskId)).result, "final from the successor");
      }),
  );

  it.effect(
    "R2b-1b: finalization winning the lock answers the wait, and the handoff is refused",
    () =>
      Effect.gen(function* () {
        const s = yield* lateHandoffWindow("r2b-final");
        // Until P records the result, the wait has no answer.
        assert.isUndefined(s.waiting.pollUnsafe(), "the wait stays open while the task is open");
        yield* s.releaseFinalize;
        const result = yield* joinWithin(s.waiting).pipe(Effect.ensuring(Effect.sync(resetProbe)));
        assert.equal(result.threadId, s.child);
        assert.isFalse(result.timedOut);
        assert.equal(result.resultRun?.status, "completed");
        const task = yield* handOff(s.predecessor, s.taskId, s.child, "r2b-final-a");
        assert.equal(task.childThreadId, s.child, "a closed task is not handed off");
        assert.equal(task.result, "old child's final");
      }),
  );

  it.effect("R3-1: a child rolled back past all its work answers the wait as rolled back", () =>
    Effect.gen(function* () {
      const s = yield* setup("r3-rolled-back");
      const waiting = yield* waitOn(s.predecessor, s.child).pipe(Effect.forkChild);
      yield* settleLive;
      yield* endRun(s.child, "rolled_back");
      yield* settleLive;
      // Nothing records a result for a rolled-back child, so a wait still open runs out here.
      yield* TestClock.adjust("60 seconds");
      const result = yield* joinWithin(waiting);
      assert.isFalse(result.timedOut, "a rolled-back child is a settled answer");
      assert.equal(result.threadId, s.child);
      assert.equal(result.resultRun?.status, "rolled_back");
      const task = yield* taskOf(s.predecessor, s.taskId);
      assert.equal(task.childThreadId, s.child);
      assert.isNull(task.result, "the task stays open");
    }),
  );

  it.effect("R2d: the successor carries the launch's model selection provenance", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2d-provenance");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const intent = { modelSelection };
      const task = yield* handOff(s.predecessor, s.taskId, s.child, "r2d-handoff", intent);
      const projection = yield* orchestrator.getThreadProjection(task.childThreadId!);
      assert.deepEqual(projection.thread.agentExecutionIntent, intent);
      // The turn-start gate: an agent-started subagent run needs an intent matching its selection.
      const run = projection.runs[0];
      assert.isDefined(run, "the successor starts on the brief");
      assert.isTrue(
        agentSelectionMatchesRun(
          projection.thread.agentExecutionIntent!.modelSelection,
          run!.modelSelection,
        ),
      );
    }),
  );
});

it.layer(layerTest)("delegated child handoff moves the old child's own children", (it) => {
  it.effect("R2-4: the successor takes over the old child's app-owned children", () =>
    Effect.gen(function* () {
      const s = yield* setup("r2-grand");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const childRun = (yield* orchestrator.getThreadProjection(s.child)).runs.toSorted(
        (a, b) => b.ordinal - a.ordinal,
      )[0]!;
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("r2-grand-subtask"),
        parentThreadId: s.child,
        parentRunId: childRun.id,
        parentNodeId: childRun.rootNodeId!,
        task: "Check the schema.",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      const grandchild = (yield* orchestrator.getThreadProjection(s.child)).subagents.find(
        (task) => task.childThreadId !== null,
      )!.childThreadId!;
      const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-grand-a"))
        .childThreadId!;
      assert.equal((yield* thread(successor)).launchedBy?.threadId, s.child);
      const outcome = yield* takeover(s.child, successor);
      assert.isTrue(outcome.ok, outcome.ok ? "" : outcome.message);
      assert.equal(ownerOf(yield* thread(grandchild)), successor);
      // The task itself stays bound to the successor under the original parent.
      assert.equal((yield* taskOf(s.predecessor, s.taskId)).childThreadId, successor);
    }),
  );

  it.effect("R2b-2: after an owner takeover, the successor still takes over the grandchild", () =>
    Effect.gen(function* () {
      // A (predecessor) owns C; C owns G. A -> B moves C to B, but C's lineage parent stays A.
      const s = yield* setup("r2b-grand");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const childRun = (yield* orchestrator.getThreadProjection(s.child)).runs.toSorted(
        (a, b) => b.ordinal - a.ordinal,
      )[0]!;
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("r2b-grand-subtask"),
        parentThreadId: s.child,
        parentRunId: childRun.id,
        parentNodeId: childRun.rootNodeId!,
        task: "Check the schema.",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      const grandTask = (yield* orchestrator.getThreadProjection(s.child)).subagents.find(
        (task) => task.childThreadId !== null,
      )!;
      const grandchild = grandTask.childThreadId!;
      const moved = yield* takeover(s.predecessor, s.successor);
      assert.isTrue(moved.ok, moved.ok ? "" : moved.message);
      assert.equal(ownerOf(yield* thread(s.child)), s.successor, "A -> B moved C to B");
      // C hands its task (now B's, under a new anchor id) to a successor S, a subagent of B.
      const onB = (yield* orchestrator.getThreadProjection(s.successor)).subagents.find(
        (task) => task.childThreadId === s.child,
      )!;
      const successor = (yield* handOff(s.successor, onB.id, s.child, "r2b-grand-a"))
        .childThreadId!;
      assert.notEqual(successor, s.child, "the handoff under B rebinds");
      assert.equal((yield* thread(successor)).lineage.parentThreadId, s.successor);
      const outcome = yield* takeover(s.child, successor);
      assert.isTrue(outcome.ok, outcome.ok ? "" : outcome.message);
      assert.equal(ownerOf(yield* thread(grandchild)), successor);
      // G's result lands once, on S's task; C's task was closed by the move, not by the result.
      yield* replyOnChild(grandchild, "schema checked");
      const runId = yield* finishChild(grandchild);
      const onSuccessor = (yield* orchestrator.getThreadProjection(successor)).subagents.filter(
        (task) => task.childThreadId === grandchild && task.result !== null,
      );
      assert.deepEqual(
        onSuccessor.map((task) => task.result),
        ["schema checked"],
      );
      assert.isTrue(notifiable(yield* recordedTask(successor, grandchild, runId)));
      const onChild = (yield* orchestrator.getThreadProjection(s.child)).subagents.find(
        (task) => task.id === grandTask.id,
      )!;
      assert.equal(onChild.transferredTo?.threadId, successor);
      assert.equal(onChild.completionDelivery?.state, "disposed");
    }),
  );
});

/** Every delegated-task child thread in the database (one test per database file). */
const delegatedChildren = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly threadId: string }>`
    SELECT thread_id AS threadId FROM orchestration_v2_projection_threads
    WHERE thread_id LIKE 'thread:delegated-task:%'`;
  return rows.map((row) => row.threadId);
});
/** What the parent was told about the task: its result, delivery and the parent's messages. */
const deliveredToParent = (parent: ThreadId, taskId: NodeId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projection = yield* orchestrator.getThreadProjection(parent);
    const task = projection.subagents.find((row) => row.id === taskId)!;
    return {
      result: task.result,
      resultRunId: task.resultRunId,
      delivery: task.completionDelivery?.state,
      parentMessages: projection.messages.length,
    };
  });

it.layer(NodeServices.layer)("delegated child handoff across a real restart", (it) => {
  it.effect("R2-3: a handoff committed before its start effect ran recovers to one result", () =>
    Effect.gen(function* () {
      const dbPath = yield* databaseFile;
      const inProcess = processOver(dbPath);
      // Process 1: the handoff commits, then the process dies before any effect runs.
      const first = yield* inProcess(
        Effect.gen(function* () {
          const s = yield* setup("r2-restart");
          const successor = (yield* handOff(s.predecessor, s.taskId, s.child, "r2-restart-a"))
            .childThreadId!;
          return { ...s, successor };
        }),
      );
      // Process 2: fresh services over the same file; startup recovery runs the start effect.
      const delivered = yield* inProcess(
        Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          yield* startupAfterProcessLoss;
          const task = yield* taskOf(first.predecessor, first.taskId);
          assert.equal(task.childThreadId, first.successor, "the binding persisted");
          assert.deepEqual(task.handedOffFrom, [first.child]);
          const item = (yield* orchestrator.getThreadProjection(first.predecessor)).turnItems.find(
            (row) => row.type === "subagent" && row.subagentId === first.taskId,
          );
          assert.equal(item?.type === "subagent" ? item.childThreadId : null, first.successor);
          // A replay after the lost response makes nothing new.
          const replay = yield* handOff(
            first.predecessor,
            first.taskId,
            first.child,
            "r2-restart-a",
          );
          assert.equal(replay.childThreadId, first.successor);
          assert.sameMembers(yield* delegatedChildren, [first.child, first.successor]);
          yield* replyOnChild(first.child, "old child's late message");
          yield* endRun(first.child);
          yield* replyOnChild(first.successor, "final after restart");
          yield* finishChild(first.successor);
          const delivered = yield* deliveredToParent(first.predecessor, first.taskId);
          assert.equal(delivered.result, "final after restart");
          assert.isTrue(notifiable(yield* taskOf(first.predecessor, first.taskId)));
          return delivered;
        }),
      );
      // Process 3: startup again adds no successor and no second result.
      yield* inProcess(
        Effect.gen(function* () {
          yield* startupAfterProcessLoss;
          assert.sameMembers(yield* delegatedChildren, [first.child, first.successor]);
          assert.deepEqual(yield* deliveredToParent(first.predecessor, first.taskId), delivered);
        }),
      );
    }).pipe(Effect.scoped),
  );
});

/** Deletes one thread as the thread menu does. */
const deleteThread = (threadId: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "thread.delete",
      commandId: CommandId.make(`delete:${threadId}`),
      threadId,
    }),
  );
const isLive = (threadId: ThreadId) =>
  Effect.map(thread(threadId), ({ deletedAt }) => deletedAt === null);

/** A provider's own subagent of `parent`; a takeover leaves it with its creator. */
const seedNativeSubagent = (parent: ThreadId, threadId: ThreadId) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const {
      ownership: _ownership,
      continuedBy: _continuedBy,
      supersededBy: _supersededBy,
      ...creator
    } = yield* thread(parent);
    yield* sink.write({
      events: [
        {
          id: EventId.make(`seed-native:${threadId}`),
          type: "thread.created",
          threadId,
          occurredAt: yield* DateTime.now,
          payload: {
            ...creator,
            id: threadId,
            creationSource: "provider",
            lineage: {
              parentThreadId: parent,
              rootThreadId: creator.lineage.rootThreadId,
              relationshipToParent: "subagent",
            },
          },
        },
      ],
    });
    return threadId;
  });

it.layer(layerTest)("deleting a thread whose subagents moved", (it) => {
  it.effect("the replaced thread's deletion keeps moved subagents running, not the others", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { predecessor, successor, child } = yield* setup("del1");
      const grandchild = yield* delegateGrandchild(child, "del1");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      const native = yield* seedNativeSubagent(predecessor, ThreadId.make("del1-native"));
      const nested = yield* seedNativeSubagent(native, ThreadId.make("del1-native-nested"));
      const runsOf = (id: ThreadId) =>
        Effect.map(orchestrator.getThreadProjection(id), ({ runs }) =>
          runs.map(({ id: runId, status }) => [runId, status]),
        );
      const before = [yield* runsOf(child), yield* runsOf(grandchild)];

      yield* deleteThread(predecessor);

      assert.isFalse(yield* isLive(predecessor));
      assert.isTrue(yield* isLive(child), "the moved subagent stays");
      assert.isTrue(yield* isLive(grandchild), "and so does its own subagent");
      assert.deepEqual([yield* runsOf(child), yield* runsOf(grandchild)], before, "still running");
      assert.isFalse(yield* isLive(native), "a subagent that did not move goes with its creator");
      assert.isFalse(yield* isLive(nested));
    }),
  );

  it.effect("a moved subagent still reports to its new owner once the old thread is deleted", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("del6");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      yield* deleteThread(predecessor);
      const runId = yield* finishChild(child);
      assert.isTrue(notifiable(yield* recordedTask(successor, child, runId)));
    }),
  );

  // A moved subagent goes once its creator and its current owner are both deleted, in any order.
  it.effect.each(["old thread first", "new owner first"] as const)(
    "a moved subagent goes with the last of its two threads: %s",
    (order) =>
      Effect.gen(function* () {
        const name = order === "old thread first" ? "del2a" : "del2b";
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const { predecessor, successor, child } = yield* setup(name);
        const own = yield* delegateFrom(successor, `${name}-own`);
        const grandchild = yield* delegateGrandchild(child, name);
        assert.isTrue((yield* takeover(predecessor, successor)).ok);
        const [first, last] =
          order === "old thread first" ? [predecessor, successor] : [successor, predecessor];
        const activeRuns = (id: ThreadId) =>
          Effect.map(orchestrator.getThreadProjection(id), ({ runs }) =>
            runs.filter(({ status }) => status !== "cancelled").map(({ status }) => status),
          );

        yield* deleteThread(first);
        assert.isTrue(yield* isLive(child), "one of its two threads still lives");
        assert.isTrue(yield* isLive(grandchild));
        if (first === predecessor) {
          assert.isNotEmpty(yield* activeRuns(child), "its owner still lives");
        } else {
          assert.isEmpty(yield* activeRuns(child), "its owner is gone");
          assert.isEmpty(yield* activeRuns(grandchild), "its own work stops too");
        }
        assert.equal(yield* isLive(own), first === predecessor, "an own subagent never waits");

        yield* deleteThread(last);
        assert.isFalse(yield* isLive(child), "none of its two threads is left");
        assert.isFalse(yield* isLive(grandchild), "its own subagent goes with it");
        assert.isFalse(yield* isLive(own));
        assert.isEmpty(yield* activeRuns(child), "its run is stopped");
        assert.isEmpty(yield* activeRuns(grandchild));
      }),
  );

  it.effect.each(["user_input", "command"] as const)(
    "deleting the owner cancels a moved subagent's pending %s without losing history",
    (kind) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const s = yield* setup(`del-wait-${kind}`);
        assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
        yield* openRequestOn(s.child, `del-request-${kind}`, kind);
        const before = yield* orchestrator.getThreadProjection(s.child);
        assert.equal(before.runtimeRequests[0]!.status, "pending");
        yield* deleteThread(s.successor);
        const after = yield* orchestrator.getThreadProjection(s.child);
        assert.equal(after.runtimeRequests[0]!.status, "cancelled");
        assert.equal(after.runs[0]!.status, "cancelled");
        assert.isNull(after.thread.deletedAt);
        assert.deepEqual(after.messages, before.messages);
        assert.equal(after.thread.worktreePath, before.thread.worktreePath);
      }),
  );

  it.effect("deleting the owner closes earlier waits during a moved subagent's second run", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { predecessor, successor, child } = yield* setup("del-two");
      const grandchild = yield* delegateGrandchild(child, "del-two");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      yield* endRun(child);
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("del-two-follow-up"),
        threadId: child,
        messageId: MessageId.make("del-two-follow-up"),
        text: "One more check.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      } as never);
      const before = yield* orchestrator.getThreadProjection(child);
      assert.deepEqual(
        before.runs.map((run) => run.status),
        ["completed", "starting"],
      );
      assert.equal(before.runs[0]!.delegatedCompletion?.disposition ?? "open", "open");
      assert.equal(
        before.subagents.find((task) => task.childThreadId === grandchild)?.runId,
        before.runs[0]!.id,
      );
      yield* deleteThread(successor);
      const after = yield* orchestrator.getThreadProjection(child);
      assert.equal(after.runs[0]!.delegatedCompletion?.disposition, "disposed");
      assert.equal(
        after.subagents.find((task) => task.childThreadId === grandchild)?.completionDelivery
          ?.state,
        "disposed",
      );
      assert.deepEqual(
        after.runs.map((run) => run.status),
        ["completed", "cancelled"],
      );
      assert.deepEqual(after.messages, before.messages);
      assert.isNull(after.thread.deletedAt);
      assert.equal(after.thread.worktreePath, before.thread.worktreePath);
      assert.equal(
        (yield* orchestrator.getThreadProjection(grandchild)).runs[0]!.status,
        "cancelled",
      );
    }),
  );

  it.effect.each(["thread", "global", "living owner"] as const)(
    "deletion respects ownership at a queued worker's usage reset: %s",
    (mode) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const { predecessor, successor, child } = yield* setup(`del-queue-${mode}`);
        assert.isTrue((yield* takeover(predecessor, successor)).ok);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`queue-after-limit-${mode}`),
          threadId: child,
          messageId: MessageId.make(`queue-after-limit-${mode}`),
          text: "Next check",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        } as never);
        const before = yield* orchestrator.getThreadProjection(child);
        const run = before.runs[0]!;
        assert.equal(before.runs[1]?.status, "queued");
        const now = yield* DateTime.now;
        const resetAt = DateTime.formatIso(DateTime.add(now, { minutes: 1 }));
        yield* sink.write({
          events: [
            {
              id: EventId.make(`limit-failure-${mode}`),
              type: "run.updated",
              threadId: child,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "failed", completedAt: now },
            },
            {
              id: EventId.make(`limit-error-${mode}`),
              type: "turn-item.updated",
              threadId: child,
              runId: run.id,
              occurredAt: now,
              payload: {
                id: TurnItemId.make(`limit-error-${mode}`),
                type: "error",
                threadId: child,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                status: "failed",
                title: "Usage limit reached",
                startedAt: now,
                completedAt: now,
                updatedAt: now,
                failure: {
                  class: "usage_limit",
                  message: "Limit reached",
                  code: "usageLimitExceeded",
                  retryable: null,
                  resetAt,
                },
              },
            },
          ],
        });
        if (mode !== "global") {
          yield* sink.write({
            events: [
              {
                id: EventId.make(`limit-arm-${mode}`),
                type: "thread.metadata-updated",
                threadId: child,
                occurredAt: now,
                payload: {
                  ...(yield* thread(child)),
                  limitRecovery: { runId: run.id, resetAt, autoResume: true },
                },
              },
            ],
          });
        }
        yield* deleteThread(mode === "living owner" ? predecessor : successor);
        const after = yield* orchestrator.getThreadProjection(child);
        assert.isNull(after.thread.deletedAt);
        assert.equal(after.runs[0]?.status, "failed");
        if (mode === "living owner") {
          assert.isTrue(after.thread.limitRecovery?.autoResume);
          assert.equal(after.runs[1]?.status, "queued");
          return;
        }
        assert.equal(after.runs[1]?.status, "cancelled");
        const shell = ProjectionStore.threadShellFromProjection(after);
        assert.equal(shell.lastErrorClass, "usage_limit");
        assert.isNull(limitRecoveryCommand(shell, true, Date.parse(resetAt)));
        assert.isFalse(after.thread.limitRecovery?.autoResume);
      }),
  );

  it.effect("deletion reaches an acknowledged grandchild through an idle worker", () =>
    Effect.gen(function* () {
      const name = "del-ack";
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const { predecessor, successor, child } = yield* setup(name);
      const grandchild = yield* delegateGrandchild(child, name);
      const snapshot = (yield* orchestrator.getThreadProjection(child)).runs[0]!;
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      yield* finishChild(grandchild);
      const grandchildTask = (yield* orchestrator.getThreadProjection(child)).subagents.find(
        (task) => task.childThreadId === grandchild,
      )!;
      yield* orchestrator.dispatch({
        type: "delegated_task.completion-delivery.acknowledge",
        commandId: CommandId.make(`${name}-ack-grandchild`),
        parentThreadId: child,
        taskId: grandchildTask.id,
        observedByRunId: snapshot.id,
      });
      yield* endRun(child);
      const before = yield* orchestrator.getThreadProjection(child);
      const run = (yield* orchestrator.getThreadProjection(grandchild)).runs[0]!;
      const now = yield* DateTime.now;
      const target = { threadId: grandchild, runId: run.id, nodeId: run.rootNodeId! };
      const providerThreadId = run.providerThreadId!;
      const providerTurnId = ProviderTurnId.make("del-ack-turn");
      yield* sink.write({
        events: [
          {
            ...target,
            id: EventId.make("del-ack-turn"),
            occurredAt: now,
            type: "provider-turn.updated",
            payload: {
              id: providerTurnId,
              providerThreadId,
              nodeId: target.nodeId,
              runAttemptId: run.activeAttemptId,
              nativeTurnRef: null,
              ordinal: 1,
              status: "completed",
              startedAt: now,
              completedAt: now,
            },
          },
          {
            ...target,
            id: EventId.make("del-ack-command"),
            occurredAt: now,
            type: "turn-item.updated",
            payload: {
              ...target,
              providerThreadId,
              providerTurnId,
              id: TurnItemId.make("del-ack-command"),
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 900,
              status: "running",
              title: null,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              type: "command_execution",
              input: "check",
            },
          },
        ],
      });
      yield* deleteThread(successor);
      const retained = yield* orchestrator.getThreadProjection(child);
      assert.deepEqual(retained, before);
      assert.equal(before.runs.at(-1)?.status, "completed");
      const after = yield* orchestrator.getThreadProjection(grandchild);
      assert.equal(
        after.turnItems.find((item) => item.type === "command_execution")?.status,
        "interrupted",
      );
    }),
  );

  it.effect("deleting the owner between runs stops a moved worker and its pending child", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { predecessor, successor, child } = yield* setup("del-between");
      const grandchild = yield* delegateGrandchild(child, "del-between");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      yield* endRun(child);
      yield* deleteThread(successor);
      const after = yield* orchestrator.getThreadProjection(child);
      assert.equal(
        (yield* orchestrator.getThreadProjection(grandchild)).runs[0]!.status,
        "cancelled",
      );
      assert.equal(after.runs[0]!.status, "completed");
      assert.equal(after.runs[0]!.delegatedCompletion?.disposition, "stopped");
      assert.isNull(after.thread.deletedAt);
      assert.isTrue(yield* isLive(grandchild));
    }),
  );

  it.effect.each([
    "watch",
    "limit",
    "command",
    "active-command",
    "active-watch",
    "queued-command",
  ] as const)("deleting the owner stops a moved worker's %s", (scenario) =>
    Effect.gen(function* () {
      const kind = scenario.replace(/^(active|queued)-/u, "");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const { predecessor, successor, child } = yield* setup(`del-between-${scenario}`);
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      if (!scenario.startsWith("active-") && scenario !== "queued-command") yield* endRun(child);
      if (scenario === "queued-command")
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("queue-before-delete"),
          messageId: MessageId.make("queue-before-delete"),
          threadId: child,
          text: "Later",
          attachments: [],
          createdBy: "user",
          creationSource: "web",
          dispatchMode: { type: "queue_after_active" },
        });
      const projection = yield* orchestrator.getThreadProjection(child);
      const run = projection.runs[0]!;
      const now = yield* DateTime.now;
      if (scenario === "active-command") {
        // A provider can report a task without a matching turn item.
        const taskId = NodeId.make("retained-native-task");
        const provider = projection.providerThreads.find((row) => row.id === run.providerThreadId)!;
        yield* sink.write({
          events: [
            {
              id: EventId.make("retained-roster"),
              type: "provider-thread.updated",
              threadId: child,
              runId: run.id,
              occurredAt: now,
              payload: {
                ...provider,
                updatedAt: now,
                pendingBackgroundTasks: [
                  { kind: "command", taskId: "retained-job", runId: run.id },
                ],
              },
            },
            {
              id: EventId.make("retained-stream-item"),
              type: "turn-item.updated",
              threadId: child,
              runId: run.id,
              occurredAt: now,
              payload: {
                id: TurnItemId.make("retained-stream-item"),
                threadId: child,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerThreadId: provider.id,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 899,
                status: "running",
                title: null,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                type: "assistant_message",
                messageId: MessageId.make("retained-stream"),
                text: "Working",
                streaming: true,
              },
            },
            {
              id: EventId.make("retained-native-task"),
              type: "subagent.updated",
              threadId: child,
              runId: run.id,
              nodeId: taskId,
              occurredAt: now,
              payload: {
                id: taskId,
                threadId: child,
                runId: run.id,
                parentNodeId: run.rootNodeId!,
                origin: "provider_native",
                createdBy: "agent",
                driver,
                providerInstanceId: modelSelection.instanceId,
                providerThreadId: null,
                childThreadId: null,
                nativeTaskRef: null,
                prompt: "Native review",
                title: null,
                model: null,
                result: null,
                status: "running",
                startedAt: now,
                completedAt: null,
                updatedAt: now,
              },
            },
            {
              id: EventId.make("retained-stream"),
              type: "message.updated",
              threadId: child,
              runId: run.id,
              occurredAt: now,
              payload: {
                id: MessageId.make("retained-stream"),
                threadId: child,
                runId: run.id,
                nodeId: null,
                role: "assistant",
                text: "Working",
                attachments: [],
                streaming: true,
                createdBy: "agent",
                creationSource: "server",
                createdAt: now,
                updatedAt: now,
              },
            },
          ],
        });
      }
      if (kind === "watch") {
        yield* orchestrator.dispatch({
          type: "thread.pull-request.watch",
          commandId: CommandId.make(`del-between-${scenario}-watch`),
          threadId: predecessor,
          host: "github.com",
          repository: "example/project",
          number: 1,
          watching: true,
          link: { url: "https://github.com/example/project/pull/1", source: "agent" },
        });
        // A subagent cannot create a new watch today. Exercise an already stored watch.
        const pullRequests = (yield* thread(predecessor)).pullRequests;
        yield* sink.write({
          events: [
            {
              id: EventId.make(`del-between-${scenario}-stored-watch`),
              threadId: child,
              occurredAt: now,
              type: "thread.pull-request-synced",
              providerInstanceId: projection.thread.providerInstanceId,
              payload: { ...projection.thread, pullRequests },
            },
          ],
        });
        assert.isDefined((yield* thread(child)).pullRequests?.[0]?.watch);
      } else if (kind === "limit") {
        yield* sink.write({
          events: [
            {
              id: EventId.make("del-between-limit"),
              threadId: child,
              occurredAt: now,
              type: "thread.metadata-updated",
              payload: {
                ...projection.thread,
                limitRecovery: {
                  runId: run.id,
                  resetAt: DateTime.formatIso(now),
                  autoResume: true,
                },
              },
            },
          ],
        });
      } else {
        const target = { threadId: child, runId: run.id, nodeId: run.rootNodeId! };
        const providerThreadId = run.providerThreadId!;
        const providerTurnId = ProviderTurnId.make(`del-between-${scenario}-turn`);
        yield* sink.write({
          events: [
            {
              ...target,
              id: EventId.make(`del-between-${scenario}-turn`),
              occurredAt: now,
              type: "provider-turn.updated",
              payload: {
                id: providerTurnId,
                providerThreadId,
                nodeId: target.nodeId,
                runAttemptId: run.activeAttemptId,
                nativeTurnRef: null,
                ordinal: 1,
                status: "completed",
                startedAt: now,
                completedAt: now,
              },
            },
            {
              ...target,
              id: EventId.make(`del-between-${scenario}-command`),
              occurredAt: now,
              type: "turn-item.updated",
              payload: {
                ...target,
                providerThreadId,
                providerTurnId,
                id: TurnItemId.make(`del-between-${scenario}-command`),
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 900,
                status: "running",
                title: null,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                type: "command_execution",
                input: "check",
              },
            },
          ],
        });
      }
      yield* deleteThread(successor);
      const after = yield* orchestrator.getThreadProjection(child);
      assert.isFalse(after.runs.some((run) => run.status === "queued"));
      if (scenario.startsWith("active-") || scenario === "queued-command") {
        assert.isTrue(
          after.turnItems.some(
            (item) =>
              item.runId === run.id &&
              item.type === "run_interrupt_request" &&
              item.status === "completed",
          ),
        );
      }
      if (scenario === "active-command") {
        assert.equal(
          after.subagents.find((task) => task.id === NodeId.make("retained-native-task"))?.status,
          "interrupted",
        );
      }
      assert.isFalse(after.turnItems.some((item) => "streaming" in item && item.streaming));
      assert.isFalse(after.messages.some((message) => message.streaming));
      assert.isFalse(after.providerThreads.some((row) => row.pendingBackgroundTasks?.length));
      assert.isNull(after.thread.deletedAt);
      if (kind === "watch") assert.isDefined(after.thread.pullRequests?.[0]?.endedWatch?.stoppedAt);
      if (kind === "limit") assert.isFalse(after.thread.limitRecovery?.autoResume);
      if (kind === "command")
        assert.equal(
          after.turnItems.find((item) => item.type === "command_execution")?.status,
          "interrupted",
        );
    }),
  );

  it.effect("deleting the former owner after take-back leaves the waiting worker alone", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { predecessor, successor, child } = yield* setup("del-return");
      const grandchild = yield* delegateGrandchild(child, "del-return");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      assert.isTrue((yield* takeover(successor, predecessor)).ok);
      yield* endRun(child);
      const before = yield* orchestrator.getThreadProjection(child);
      yield* deleteThread(successor);
      assert.deepEqual(yield* orchestrator.getThreadProjection(child), before);
      assert.equal(
        (yield* orchestrator.getThreadProjection(grandchild)).runs[0]!.status,
        "starting",
      );
    }),
  );

  it.effect("deleting the owner leaves an idle moved subagent alone", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const s = yield* setup("del-idle");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      yield* finishChild(s.child);
      const before = yield* orchestrator.getThreadProjection(s.child);
      yield* deleteThread(s.successor);
      assert.deepEqual(yield* orchestrator.getThreadProjection(s.child), before);
    }),
  );

  it.effect("deleting the owner preserves an idle moved subagent's waiting rewind", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const s = yield* setup("del-rewind");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      yield* finishChild(s.child);
      const { runs } = yield* orchestrator.getThreadProjection(s.child);
      const commandId = CommandId.make("del-rewind-pending");
      yield* outbox.enqueue([
        {
          id: "effect:del-rewind-pending",
          commandId,
          threadId: s.child,
          request: {
            type: "provider-thread.rollback",
            providerThreadId: runs[0]!.providerThreadId!,
            checkpointId: CheckpointId.make("checkpoint:del-rewind"),
            scopeId: CheckpointScopeId.make("scope:del-rewind"),
          },
        },
      ]);
      const before = yield* outbox.listByCommandId(commandId);
      assert.lengthOf(before, 1);
      assert.equal(before[0]!.status, "pending");
      yield* deleteThread(s.successor);
      assert.deepEqual(yield* outbox.listByCommandId(commandId), before);
    }),
  );

  it.effect("deleting an owner leaves moved subagents of other threads alone", () =>
    Effect.gen(function* () {
      const gone = yield* setup("del7a");
      const kept = yield* setup("del7b");
      assert.isTrue((yield* takeover(gone.predecessor, gone.successor)).ok);
      assert.isTrue((yield* takeover(kept.predecessor, kept.successor)).ok);
      yield* deleteThread(kept.predecessor);
      yield* deleteThread(gone.predecessor);
      yield* deleteThread(gone.successor);
      assert.isFalse(yield* isLive(gone.child));
      assert.isTrue(yield* isLive(kept.child));
    }),
  );

  it.effect("a subagent handed on twice outlives both earlier owners, not the last one", () =>
    Effect.gen(function* () {
      const s = yield* setup("del3");
      const last = yield* seedSuccessorOf(s, "del3");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      assert.isTrue((yield* takeover(s.successor, last)).ok);
      yield* deleteThread(s.successor);
      yield* deleteThread(s.predecessor);
      assert.isTrue(yield* isLive(s.child));
      assert.equal(ownerOf(yield* thread(s.child)), last);
      yield* deleteThread(last);
      assert.isFalse(yield* isLive(s.child));
    }),
  );

  it.effect("a subagent handed on twice does not wait for the owner in between", () =>
    Effect.gen(function* () {
      const s = yield* setup("del8");
      const last = yield* seedSuccessorOf(s, "del8");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      assert.isTrue((yield* takeover(s.successor, last)).ok);
      yield* deleteThread(last);
      assert.isTrue(yield* isLive(s.child), "its creator still lives");
      assert.equal((yield* orchestrator.getThreadProjection(s.child)).runs[0]!.status, "cancelled");
      yield* deleteThread(s.predecessor);
      assert.isFalse(yield* isLive(s.child));
      assert.isTrue(yield* isLive(s.successor));
    }),
  );

  it.effect("a subagent its creator took back goes with the creator", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("del4");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      assert.isTrue((yield* takeover(successor, predecessor)).ok);
      assert.equal(ownerOf(yield* thread(child)), predecessor);
      yield* deleteThread(predecessor);
      assert.isFalse(yield* isLive(child));
    }),
  );

  // Old and new owner share a root here, so the family read lists the moved subagent for both.
  it.effect.each([
    { deleted: ["successor"], live: true },
    { deleted: ["predecessor"], live: true },
    { deleted: ["predecessor", "successor"], live: false },
    { deleted: ["successor", "predecessor"], live: false },
    { deleted: ["parent of both"], live: false },
    { deleted: ["predecessor", "parent of both"], live: false },
  ] as const)("between two subagents of one thread: deleting $deleted", ({ deleted, live }) =>
    Effect.gen(function* () {
      const name = `del5-${deleted.join("-").replaceAll(" ", "-")}`;
      const s = yield* setup(name);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const moved = yield* delegateGrandchild(s.child, name);
      const next = (yield* handOff(s.predecessor, s.taskId, s.child, `${name}-handoff`))
        .childThreadId!;
      assert.notEqual(next, s.child);
      if (ownerOf(yield* thread(moved)) !== next)
        assert.isTrue((yield* takeover(s.child, next)).ok);
      assert.equal(ownerOf(yield* thread(moved)), next);
      const root = (id: ThreadId) => Effect.map(thread(id), ({ lineage }) => lineage.rootThreadId);
      assert.equal(yield* root(next), yield* root(moved));
      const threads = {
        successor: next,
        predecessor: s.child,
        "parent of both": s.predecessor,
      };
      for (const [index, which] of deleted.entries()) {
        assert.isTrue(yield* isLive(moved), `before delete ${index + 1}`);
        yield* deleteThread(threads[which]);
      }
      assert.equal(yield* isLive(moved), live);
      assert.equal((yield* orchestrator.getThreadProjection(moved)).thread.id, moved);
    }),
  );

  // Nothing cleans up a moved subagent that an earlier version left without both threads.
  it.effect("an unrelated deletion never reaches a subagent whose threads are long gone", () =>
    Effect.gen(function* () {
      const s = yield* setup("del9");
      const sql = yield* SqlClient.SqlClient;
      const moved = yield* delegateGrandchild(s.child, "del9");
      const next = (yield* handOff(s.predecessor, s.taskId, s.child, "del9-handoff"))
        .childThreadId!;
      if (ownerOf(yield* thread(moved)) !== next)
        assert.isTrue((yield* takeover(s.child, next)).ok);
      // As the earlier rule left it: both threads deleted, the subagent not.
      for (const id of [s.child, next])
        yield* sql`UPDATE orchestration_v2_projection_threads
          SET deleted_at = '2026-01-01T00:00:00.000Z',
            payload_json = json_set(payload_json, '$.deletedAt', '2026-01-01T00:00:00.000Z')
          WHERE thread_id = ${id}`;
      yield* deleteThread(s.predecessor);
      assert.isTrue(yield* isLive(moved));
    }),
  );
});

it.layer(layerForwardTest)("stopping a thread whose subagents moved", (it) => {
  /** What Stop on a thread runs for its subagents. */
  const stopSubagentsOf = (threadId: ThreadId) =>
    Effect.flatMap(ThreadManagement.ThreadManagementService, (management) =>
      management.stopDelegatedTasks({ threadId, commandId: CommandId.make(`stop:${threadId}`) }),
    );
  const runsOf = (threadId: ThreadId) =>
    Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
      Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) => runs),
    );
  const isStopped = (threadId: ThreadId) =>
    Effect.map(
      runsOf(threadId),
      (runs) => runs.at(-1)!.status === "interrupted" || runs.at(-1)!.status === "cancelled",
    );

  it.effect("the replaced thread stops only the subagents it still owns", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("stop1");
      const grandchild = yield* delegateGrandchild(child, "stop1");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      const kept = yield* delegateFrom(predecessor, "stop1-kept");
      const before = [yield* runsOf(child), yield* runsOf(grandchild)];

      yield* stopSubagentsOf(predecessor);

      assert.deepEqual([yield* runsOf(child), yield* runsOf(grandchild)], before);
      assert.isTrue(yield* isStopped(kept), "a subagent that did not move is stopped");
    }),
  );

  it.effect("the new owner stops the moved subagent and that one's own", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("stop2");
      const grandchild = yield* delegateGrandchild(child, "stop2");
      const { StopOwnerPath, ThreadTakeoverProbe } = yield* Effect.promise(
        () => import("./ThreadTakeover.ts"),
      );
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const defaults = yield* ThreadTakeoverProbe;
      let moved = false;
      yield* stopSubagentsOf(predecessor).pipe(
        Effect.provideService(ThreadTakeoverProbe, {
          ...defaults,
          stopTasksRead: (id) =>
            id !== predecessor
              ? Effect.void
              : takeover(predecessor, successor).pipe(
                  Effect.provideService(Orchestrator.OrchestratorV2, orchestrator),
                  Effect.orDie,
                  Effect.map((result) => {
                    moved = result.ok;
                  }),
                ),
        }),
      );
      assert.isTrue(moved);
      assert.isFalse(yield* isStopped(child));
      assert.isFalse(yield* isStopped(grandchild));
      // Exercise stale paths directly too, even if a future walk prunes this subtree.
      for (const [threadId, path] of [
        [child, [predecessor]],
        [grandchild, [predecessor, child]],
      ] as const) {
        yield* orchestrator
          .dispatch({
            type: "thread.stop",
            threadId,
            commandId: CommandId.make(`stale:${threadId}`),
            stopDelegatedTasks: false,
          })
          .pipe(Effect.provideService(StopOwnerPath, path));
        assert.isFalse(yield* isStopped(threadId));
      }
      yield* stopSubagentsOf(successor);
      assert.isTrue(yield* isStopped(child));
      assert.isTrue(yield* isStopped(grandchild));
    }),
  );

  it.effect("Stop follows a child handed off after the parent's task read", () =>
    Effect.gen(function* () {
      const { predecessor, taskId, child } = yield* setup("stop-handoff");
      const nested = yield* delegateGrandchild(child, "stop-handoff");
      const { ThreadTakeoverProbe } = yield* Effect.promise(() => import("./ThreadTakeover.ts"));
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const defaults = yield* ThreadTakeoverProbe;
      let successor = child;
      yield* stopSubagentsOf(predecessor).pipe(
        Effect.provideService(ThreadTakeoverProbe, {
          ...defaults,
          stopTasksRead: (id) =>
            id !== predecessor || successor !== child
              ? Effect.void
              : Effect.gen(function* () {
                  const task = yield* handOff(predecessor, taskId, child, "stop-handoff-next");
                  successor = task.childThreadId!;
                  assert.notEqual(successor, child);
                  assert.isTrue((yield* takeover(child, successor)).ok);
                }).pipe(
                  Effect.provideService(Orchestrator.OrchestratorV2, orchestrator),
                  Effect.orDie,
                ),
        }),
      );
      assert.notEqual(successor, child);
      assert.isTrue(yield* isStopped(successor));
      assert.isTrue(yield* isStopped(nested));
    }),
  );

  it.effect("a stopped child cannot hand off before its result reaches the parent", () =>
    Effect.gen(function* () {
      const { predecessor, taskId, child } = yield* setup("stop-late-handoff");
      const release = yield* Deferred.make<void>();
      probe.ownerRead = (id) => (id === child ? Deferred.await(release) : Effect.void);
      yield* Effect.gen(function* () {
        yield* stopSubagentsOf(predecessor);
        assert.isTrue(yield* isStopped(child));
        assert.isNull((yield* taskOf(predecessor, taskId)).result);
        const task = yield* handOff(predecessor, taskId, child, "stop-late-handoff-next");
        assert.equal(task.childThreadId, child);
      }).pipe(
        Effect.ensuring(
          Effect.sync(resetProbe).pipe(Effect.andThen(Deferred.succeed(release, undefined))),
        ),
      );
    }),
  );

  it.effect("a subagent handed on twice is stopped by its last owner only", () =>
    Effect.gen(function* () {
      const s = yield* setup("stop3");
      const last = yield* seedSuccessorOf(s, "stop3");
      assert.isTrue((yield* takeover(s.predecessor, s.successor)).ok);
      assert.isTrue((yield* takeover(s.successor, last)).ok);
      yield* stopSubagentsOf(s.predecessor);
      yield* stopSubagentsOf(s.successor);
      assert.isFalse(yield* isStopped(s.child));
      yield* stopSubagentsOf(last);
      assert.isTrue(yield* isStopped(s.child));
    }),
  );

  it.effect("a thread that took its subagent back stops it again", () =>
    Effect.gen(function* () {
      const { predecessor, successor, child } = yield* setup("stop4");
      assert.isTrue((yield* takeover(predecessor, successor)).ok);
      assert.isTrue((yield* takeover(successor, predecessor)).ok);
      yield* stopSubagentsOf(successor);
      assert.isFalse(yield* isStopped(child));
      yield* stopSubagentsOf(predecessor);
      assert.isTrue(yield* isStopped(child));
    }),
  );
});
