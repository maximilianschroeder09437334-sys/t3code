import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as SecretResolver from "../secrets/SecretResolver.ts";
import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as ServerSourceControlHost from "../sourceControl/ServerSourceControlHost.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkflowAgentThreads from "../workflows/WorkflowAgentThreads.ts";
import * as WorkflowStore from "../workflows/WorkflowStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ThreadIssueService from "./ThreadIssueService.ts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as SqlClient from "effect/sql/SqlClient";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as LegacyV1ThreadImporter from "./legacy/LegacyV1ThreadImporter.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionReplay from "../../testkit/ProjectionReplay.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ThreadWorkspaceService from "../project/ThreadWorkspaceService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as DeviceHost from "../device/DeviceHost.ts";
import * as DeviceService from "../device/DeviceService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ResourceCleanupService from "./ResourceCleanupService.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as DelegatedTaskQuestionReactor from "./DelegatedTaskQuestionReactor.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as ActivityLedger from "../activity/ActivityLedger.ts";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as CoreHandoff from "./CoreHandoff.ts";
import * as DispatchHold from "./DispatchHold.ts";
import * as Exit from "effect/Exit";
import * as HandoffGit from "../git/GitManager.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Exercise a real detached child independently of the runtime layer process services.
import * as NodeChildProcess from "node:child_process";
import * as ProviderStart from "./ProviderTurnStartService.ts";
import * as Schema from "effect/Schema";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
import * as TransferAdmission from "./HandoffTransferAdmission.ts";
import { agentMessageId, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { WorkflowForge, unavailable as unavailableForge } from "../workflows/WorkflowForge.ts";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";
import { canSuggestPrompt } from "@t3tools/provider-core/server/promptSuggestion";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import type { ApplicationStoredEvent } from "@t3tools/contracts/applicationEvent";
import {
  CheckpointId,
  CheckpointRef,
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  TurnItemId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  AuthSessionId,
} from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2Run,
  type OrchestrationV2SecretRequestStatus,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2RuntimeRequest,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run as OrchestrationV2RunSchema,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  OrchestrationV2ThreadProjection as ThreadProjectionSchema,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { createAttachmentId } from "../attachmentStore.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { ROLLBACK_FAILED_MESSAGE } from "./CheckpointRollbackService.ts";
import {
  makeRun,
  makeThread,
  makeTurnItem,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import { resolveAutoSettlementAt } from "./ThreadSettlementService.ts";
import { layerNoTaskFolders } from "../../testkit/ProviderTurnStartFixtures.ts";
import { shellStreamItemFromThreadShell } from "./ShellStream.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import {
  CONTEXT_HANDOFF_NUDGE,
  contextRolloverNoticeId,
  contextRolloverFollowupId,
} from "./ContextRollover.ts";
import { ActivityLedgerError } from "@t3tools/contracts/activityLedger";
import {
  DEFAULT_TERMINAL_ID,
  type TerminalAttachStreamEvent,
  type TerminalError,
} from "@t3tools/contracts/terminal";
import { GitCommandError } from "@t3tools/contracts/git";
import { HandoffWorkspace } from "@t3tools/contracts/handoff";
import { WsRpcGroup } from "@t3tools/contracts/rpc";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { withAuthenticatedHandoffResponse } from "../auth/HandoffResponseAuthority.ts";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import type { PtyExitEvent } from "@t3tools/shared/PtyAdapter";
import { DocumentText } from "../provider/DocumentText.ts";
import { makeProviderFailureTurnItem } from "@t3tools/provider-core/server/failure";
import { projectThreadProjectionForWire } from "./WireProjection.ts";
import { queryHandoffReadiness } from "./CoreHandoffReadiness.ts";
import { requestHandoffApproval } from "./HandoffApproval.ts";
import { userFacingDispatchErrorMessage } from "./UserFacingErrors.ts";

const layerProjectSetupScriptRunnerNoScript = Layer.succeed(
  ProjectSetupScriptRunner.ProjectSetupScriptRunner,
  {
    runForThread: () => Effect.succeed({ status: "no-script" }),
  },
);

const layerWorkspacePathsNoop = Layer.succeed(WorkspacePaths.WorkspacePaths, {
  normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
  resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
    Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
});

const layerProjectEnrichmentNoop = Layer.succeed(
  ProjectEnrichmentService.ProjectEnrichmentService,
  {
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
  },
);

const layerServerEnvironmentTest = Layer.succeed(ServerEnvironment.ServerEnvironment, {
  getEnvironmentId: Effect.succeed(EnvironmentId.make("runtime-layer-test")),
  getDescriptor: Effect.die("unused ServerEnvironment.getDescriptor"),
});

const layerServerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-orchestration-v2-runtime-layer-",
}).pipe(Layer.provide(NodeServices.layer));

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const alternateInstanceId = ProviderInstanceId.make("codex_alternate");

const layerVcsProcess = VcsProcess.layer.pipe(Layer.provide(NodeServices.layer));

const layerGitVcsDriverTest = GitVcsDriver.layer.pipe(
  Layer.provide(layerVcsProcess),
  Layer.provide(NodeServices.layer),
);

const layerVcsDriverRegistryTest = VcsDriverRegistry.layer.pipe(
  Layer.provide(layerVcsProcess),
  Layer.provide(layerServerConfig),
  Layer.provide(NodeServices.layer),
);

const layerSourceControlProviderRegistryTest = SourceControlProviderRegistry.layer.pipe(
  Layer.provide(SourceControlBuiltInDrivers.layer),
  Layer.provide(ServerSourceControlHost.layer),
  Layer.provide(layerVcsDriverRegistryTest),
  Layer.provide(layerVcsProcess),
  Layer.provide(layerGitVcsDriverTest),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(FeatureFlags.layer),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(NodeServices.layer),
);

const decodeHandoffFixtureProvider = Schema.decodeEffect(OrchestrationV2ProviderThread);

const layerPlatformTest = Layer.mergeAll(
  layerProjectSetupScriptRunnerNoScript,
  layerSourceControlProviderRegistryTest,
  layerGitVcsDriverTest,
  layerVcsDriverRegistryTest,
  layerProjectEnrichmentNoop,
  layerWorkspacePathsNoop,
  FeatureFlags.layer,
  FetchHttpClient.layer,
  WorktreeSetupTracker.layer,
  ProjectCloneTracker.layer.pipe(
    Layer.provide(
      SourceControlRepositoryService.layer.pipe(
        Layer.provide(layerGitVcsDriverTest),
        Layer.provide(layerSourceControlProviderRegistryTest),
        Layer.provide(NodeServices.layer),
      ),
    ),
  ),
).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provide(layerServerConfig),
);

const layerCheckpointStoreTest = CheckpointStore.layer.pipe(
  Layer.provide(layerVcsDriverRegistryTest),
);

const driver = ProviderDriverKind.make("codex");
const orchestrationAdapter = {
  instanceId: modelSelection.instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("sessions are not used by lifecycle tests"),
} as ProviderAdapter.ProviderAdapter["Service"];
const providerInstance = {
  instanceId: modelSelection.instanceId,
  driverKind: driver,
  continuationIdentity: {
    driverKind: driver,
    continuationKey: "codex:test",
  },
  displayName: "Codex test",
  enabled: true,
  snapshot: { getSnapshot: Effect.succeed({}) } as unknown as ProviderInstance["snapshot"],
  orchestrationAdapter,
  textGeneration: {} as ProviderInstance["textGeneration"],
} satisfies ProviderInstance;
const alternateProviderInstance = {
  ...providerInstance,
  instanceId: alternateInstanceId,
  continuationIdentity: {
    driverKind: driver,
    continuationKey: "codex:test:alternate",
  },
  displayName: "Codex alternate test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: alternateInstanceId,
  },
} satisfies ProviderInstance;
const claudeInstanceId = ProviderInstanceId.make("claude_test");
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const claudeProviderInstance = {
  ...providerInstance,
  instanceId: claudeInstanceId,
  driverKind: claudeDriver,
  continuationIdentity: { driverKind: claudeDriver, continuationKey: "claude:test" },
  displayName: "Claude test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: claudeInstanceId,
    driver: claudeDriver,
  },
} satisfies ProviderInstance;

const antigravityInstanceId = ProviderInstanceId.make("antigravity_test");
const antigravityDriver = ProviderDriverKind.make("antigravity");
const antigravityProviderInstance = {
  ...providerInstance,
  instanceId: antigravityInstanceId,
  driverKind: antigravityDriver,
  continuationIdentity: { driverKind: antigravityDriver, continuationKey: "antigravity:test" },
  displayName: "Antigravity test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: antigravityInstanceId,
    driver: antigravityDriver,
    getCapabilities: () =>
      Effect.succeed({
        ...CodexProviderCapabilities,
        turns: { ...CodexProviderCapabilities.turns, supportsNativeGoals: true },
      }),
  },
} satisfies ProviderInstance;

const layerTestProviderInstanceRegistry = Layer.merge(
  ModelManifest.layerTest,
  Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId) =>
      Effect.succeed(
        [
          providerInstance,
          alternateProviderInstance,
          claudeProviderInstance,
          antigravityProviderInstance,
        ].find((instance) => instanceId === instance.instanceId),
      ),
    listInstances: Effect.succeed([
      providerInstance,
      alternateProviderInstance,
      claudeProviderInstance,
      antigravityProviderInstance,
    ]),
    listUnavailable: Effect.succeed([]),
    streamChanges: Stream.empty,
    subscribeChanges: Effect.never,
  }),
);

const layerProjectServiceTest = RuntimeLayer.layerProjectService.pipe(
  Layer.provide(layerProjectEnrichmentNoop),
  Layer.provide(layerWorkspacePathsNoop),
  Layer.provide(layerGitVcsDriverTest),
);

const layerGitWorkflowTest = Layer.merge(
  GitWorkflow.layerGitOnly.pipe(
    Layer.provide(layerGitVcsDriverTest),
    Layer.provide(layerVcsDriverRegistryTest),
    Layer.provide(NodeServices.layer),
  ),
  layerNoTaskFolders,
);

const seedProject = (input: {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultModelSelection: ModelSelection | null;
  readonly createdAt: string;
}) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`seed:${input.projectId}`),
      aggregateKind: "project",
      aggregateId: input.projectId,
      occurredAt: input.createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: input.projectId,
        title: input.title,
        workspaceRoot: input.workspaceRoot,
        defaultModelSelection: input.defaultModelSelection,
        scripts: [],
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      },
    }),
  );

const moveProject = (projectId: ProjectId, workspaceRoot: string, updatedAt: string) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`move:${projectId}:${workspaceRoot}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: updatedAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.meta-updated",
      payload: { projectId, workspaceRoot, updatedAt },
    }),
  );

// Read-only oracle: projections still equal a replay of these unpruned test logs.
const layerProjectionReplayTest = ProjectionReplay.layer.pipe(
  Layer.provide(
    Layer.merge(
      EventStore.layerFromOrchestrationEventStore.pipe(
        Layer.provide(RuntimeLayer.layerEventInfrastructure),
      ),
      ProjectionStore.layer,
    ),
  ),
);

const layerTest = Layer.mergeAll(
  RuntimeLayer.layer,
  layerProjectionReplayTest,
  RuntimeLayer.layerEventSink,
  ProjectStore.layer,
  ProjectionStore.layer,
  EffectOutbox.layer,
  ThreadCommandExecutor.layer,
).pipe(
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(layerProjectServiceTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

const layerLegacyImportTest = Layer.merge(RuntimeLayer.layer, layerProjectionReplayTest).pipe(
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(layerProjectServiceTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

const layerTerminalManagerTest = Layer.effect(
  TerminalManager.TerminalManager,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    TerminalManager.makeWithOptions({
      logsDir: config.terminalLogsDir,
      ptyAdapter: { spawn: () => Effect.die("unused pty") },
    }),
  ),
).pipe(Layer.provide(ProcessRunner.layer));
const bootedSimulatorReady: DeviceHost.DeviceHostAgentReady = {
  nodePath: process.execPath,
  hub: { origin: "http://device.test" },
  agentDevice: null,
  helpers: { serveSimAxSettings: null, serveSimCli: null },
  run: () => Effect.die("Thread cleanup must not run host commands"),
  releaseAgentSession: () => Effect.void,
  devices: {
    list: Effect.succeed({
      devices: [
        {
          id: "phone",
          name: "iPhone",
          platform: "ios",
          version: "26",
          booted: true,
          physical: false,
        },
      ],
      detail: undefined,
    }),
    boot: () => Effect.die("The simulator is already booted"),
    attach: () => Effect.void,
    shutdown: () => Effect.die("Thread cleanup must keep the simulator booted"),
    screenshot: () => Effect.die("unused screenshot"),
  },
};
const bootedSimulatorHost = DeviceHost.DeviceHost.of({
  id: "local",
  label: "Local",
  summary: Effect.succeed({
    id: "local",
    label: "Local",
    kind: "local",
    hubInstalled: true,
    agentDeviceInstalled: true,
    platforms: [{ platform: "ios", available: true }],
  }),
  platformAvailability: (platform) => Effect.succeed({ platform, available: true }),
  ensureReady: () => Effect.succeed(bootedSimulatorReady),
  ensureAgentReady: () => Effect.succeed(bootedSimulatorReady),
  current: Effect.succeed(bootedSimulatorReady),
  stopAgent: Effect.void,
  stop: Effect.void,
});
const layerThreadLaunchBase = ThreadLaunchService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectSetupScriptRunnerNoScript,
      ManagedProjectFolders.layer,
      CommandReceiptStore.layer,
      RuntimeLayer.layerEventSink,
      IdAllocator.layer,
    ),
  ),
);

const layerBaseRuntime = Layer.mergeAll(
  RuntimeLayer.layer,
  RuntimeLayer.layerEventSink,
  RuntimeLayer.layerEventInfrastructure,
  EffectOutbox.layer,
  ProjectionStore.layer,
  ThreadCommandExecutor.layer,
);

const layerScheduledTasksForCleanup = RuntimeLayer.layerScheduledTask.pipe(
  Layer.provide(
    Layer.mergeAll(
      ManagedPolicy.layerTest(),
      ServerSecretStore.layer,
      SecretResolver.layer,
      Scheduler.layer,
      layerTerminalManagerTest,
      ProviderRegistry.layerEmpty,
    ),
  ),
);

const layerProjectDeletionTest = Layer.mergeAll(
  layerBaseRuntime,
  layerScheduledTasksForCleanup,
).pipe(
  Layer.provideMerge(
    ResourceCleanupService.layer.pipe(
      Layer.provide(layerScheduledTasksForCleanup),
      Layer.provide(PreviewManager.layer),
      Layer.provide(layerTerminalManagerTest),
    ),
  ),
  Layer.provideMerge(
    Layer.effect(
      DeviceService.DeviceService,
      DeviceService.makeWithHosts(new Map([[bootedSimulatorHost.id, bootedSimulatorHost]])),
    ),
  ),
  Layer.provideMerge(layerProjectServiceTest),
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  // Exposed so tests can reach the attachments directory that resource cleanup removes from.
  Layer.provideMerge(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provideMerge(layerPlatformTest),
);

it.layer(layerProjectDeletionTest)("project deletion during thread commands", (it) => {
  it.effect(
    "cleanupAttachments removes attachment files, extracted sidecars, and orphaned sidecars",
    () =>
      Effect.gen(function* () {
        const cleanup = yield* ResourceCleanupService.ResourceCleanupService;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const attachmentId = "thread-1-00000000-0000-4000-8000-0000000000aa-ipynb";
        const filePath = path.join(config.attachmentsDir, `${attachmentId}.ipynb`);
        yield* fileSystem.writeFileString(filePath, "{}");
        yield* fileSystem.writeFileString(`${filePath}.txt`, "extracted");
        yield* cleanup.cleanupAttachments([attachmentId]);
        assert.isFalse(yield* fileSystem.exists(filePath));
        assert.isFalse(yield* fileSystem.exists(`${filePath}.txt`));
        yield* fileSystem.writeFileString(`${filePath}.txt`, "orphaned extraction");
        yield* cleanup.cleanupAttachments([attachmentId]);
        assert.isFalse(yield* fileSystem.exists(`${filePath}.txt`));
      }),
  );

  it.effect.each(["thread"] as const)(
    "deleting a %s removes its thread-bound automations through the effect worker",
    (deletion) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        const projectId = ProjectId.make(`automation-delete-project:${deletion}`);
        const threadId = ThreadId.make(`automation-delete-thread:${deletion}`);
        const otherThreadId = ThreadId.make(`automation-surviving-thread:${deletion}`);
        const otherProjectId = ProjectId.make("automation-other-project");
        yield* projects.create({
          commandId: CommandId.make(`automation-create-project:${deletion}`),
          projectId,
          title: "Automation lifecycle",
          workspaceRoot: `/work/automation-lifecycle/${deletion}`,
        });
        for (const id of [threadId, otherThreadId]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`automation-create:${id}`),
            createdBy: "user",
            creationSource: "web",
            threadId: id,
            projectId: id === threadId ? projectId : otherProjectId,
            title: "Automation target",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
        }
        const save = (name: string, target: ThreadId | null, webhook = false) =>
          tasks.upsert({
            // As schedule_task sends it, so clearing the thread unbinds the task.
            threadMode: target === null ? "new_thread" : "continue",
            id: ScheduledTaskId.make(`automation:${deletion}:${name}`),
            title: name,
            prompt: "Check orchestration progress",
            enabled: !webhook,
            schedule: webhook ? { type: "webhook" } : { type: "interval", everyMs: 60_000 },
            projectId: target === otherThreadId ? otherProjectId : projectId,
            threadId: target,
            workspaceStrategy: { type: "root" },
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "agent",
            creationSource: "mcp",
          });
        const { task: bound } = yield* save("bound", threadId);
        const { task: webhook } = yield* save("webhook", threadId, true);
        const { task: independent } = yield* save("independent", null);
        yield* save("detached", threadId);
        const { task: detached } = yield* save("detached", null);
        yield* save("moved", threadId);
        const { task: moved } = yield* save("moved", otherThreadId);
        const { task: other } = yield* save("other", otherThreadId);
        yield* tasks.triggerWebhook({
          hookId: webhook.id,
          token: webhook.webhook!.path.split("/").at(-1)!,
          method: "POST",
          path: webhook.webhook!.path,
          query: "",
          headers: {},
          body: new Uint8Array(),
          bodyText: "",
        });
        assert.lengthOf((yield* tasks.listWebhookDeliveries({ id: webhook.id })).deliveries, 1);

        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`automation-archive:${deletion}`),
          threadId,
        });
        yield* worker.drain();
        assert.include(
          (yield* tasks.list()).tasks.map((task) => task.id),
          bound.id,
        );

        if (deletion === "thread") {
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`automation-delete:${deletion}`),
            threadId,
          });
        } else {
          yield* projects.delete({
            commandId: CommandId.make(`automation-delete:${deletion}`),
            projectId,
            force: true,
          });
        }
        yield* worker.drain();
        const remainingIds = (yield* tasks.list()).tasks.map((task) => task.id);
        assert.notInclude(remainingIds, bound.id);
        assert.notInclude(remainingIds, webhook.id);
        assert.includeMembers(remainingIds, [independent.id, detached.id, moved.id, other.id]);
        assert.lengthOf((yield* tasks.listWebhookDeliveries({ id: webhook.id })).deliveries, 0);
        const rejected = yield* tasks.runNow({ id: bound.id }).pipe(Effect.flip);
        assert.equal(rejected.message, "Schedule task not found.");
        assert.equal(
          (yield* tasks.triggerWebhook({
            hookId: webhook.id,
            token: webhook.webhook!.path.split("/").at(-1)!,
            method: "POST",
            path: webhook.webhook!.path,
            query: "",
            headers: {},
            body: new Uint8Array(),
            bodyText: "",
          }))._tag,
          "not_found",
        );
        // Retried cleanup is harmless and cannot affect unrelated tasks.
        yield* tasks.deleteForThread(threadId);
        assert.sameMembers(
          (yield* tasks.list()).tasks.map((task) => task.id),
          remainingIds,
        );
      }),
  );

  it.effect.each(["archive", "thread delete", "project delete"] as const)(
    "%s releases the thread's devices and keeps them booted",
    (lifecycle) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const devices = yield* DeviceService.DeviceService;
        yield* devices.configure({ enabled: true, agentAccessEnabled: true });
        const projectId = ProjectId.make(`device-cleanup-project:${lifecycle}`);
        const threadId = ThreadId.make(`device-cleanup-thread:${lifecycle}`);
        const otherThreadId = ThreadId.make(`device-surviving-thread:${lifecycle}`);
        yield* projects.create({
          commandId: CommandId.make(`device-cleanup-create-project:${lifecycle}`),
          projectId,
          title: "Device cleanup",
          workspaceRoot: `/work/device-cleanup/${lifecycle}`,
        });
        for (const id of [threadId, otherThreadId]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`device-cleanup-create:${id}`),
            createdBy: "user",
            creationSource: "web",
            threadId: id,
            projectId: id === threadId ? projectId : ProjectId.make("device-cleanup-other-project"),
            title: "Device user",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
          yield* devices.open({ threadId: id, deviceId: "phone", platform: "ios" });
        }
        const otherSessions = yield* devices.sessionsForThread(otherThreadId);

        const commandId = CommandId.make(`device-cleanup:${lifecycle}`);
        if (lifecycle === "project delete") {
          yield* projects.delete({ commandId, projectId, force: true });
        } else {
          yield* orchestrator.dispatch({
            type: lifecycle === "archive" ? "thread.archive" : "thread.delete",
            commandId,
            threadId,
          });
        }
        yield* worker.drain();

        assert.deepEqual(yield* devices.sessionsForThread(threadId), []);
        assert.deepEqual(yield* devices.sessionsForThread(otherThreadId), otherSessions);
        assert.isTrue((yield* devices.state).devices[0]?.booted);
      }),
  );

  it.effect.each(["no fork", "a live fork"] as const)(
    "a queued edit's cleanup keeps a file earlier history still shows, with %s",
    (fork) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const key = `queued-edit-shared-file-${fork.replaceAll(" ", "-")}`;
        const threadId = ThreadId.make(key);
        const storedFile = (name: string) =>
          ({
            type: "image",
            id: createAttachmentId(threadId)!,
            name: `${name}.png`,
            mimeType: "image/png",
            sizeBytes: 5,
          }) as const;
        const shared = storedFile("shared");
        const dropped = storedFile("dropped");
        const filePath = (file: typeof shared) =>
          path.join(config.attachmentsDir, `${file.id}.png`);
        yield* fileSystem.writeFileString(filePath(shared), "bytes");
        yield* fileSystem.writeFileString(filePath(dropped), "bytes");
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${key}:create`),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId: ProjectId.make("queued-edit-shared-file-project"),
          title: "Shared file",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        const writeRun = Effect.fn("test.writeQueuedEditRun")(function* (input: {
          readonly name: string;
          readonly ordinal: number;
          readonly status: "completed" | "queued";
          readonly attachments: ReadonlyArray<typeof shared>;
        }) {
          const now = yield* DateTime.now;
          const runId = RunId.make(`${key}:${input.name}`);
          const messageId = MessageId.make(`${key}:${input.name}`);
          const completed = input.status === "completed";
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`${key}:${input.name}:run`),
                type: "run.created",
                threadId,
                runId,
                occurredAt: now,
                payload: {
                  id: runId,
                  threadId,
                  ordinal: input.ordinal,
                  providerInstanceId: modelSelection.instanceId,
                  modelSelection,
                  providerThreadId: null,
                  userMessageId: messageId,
                  rootNodeId: null,
                  activeAttemptId: null,
                  status: input.status,
                  requestedAt: now,
                  startedAt: completed ? now : null,
                  completedAt: completed ? now : null,
                  checkpointId: null,
                  contextHandoffId: null,
                },
              },
              {
                id: EventId.make(`${key}:${input.name}:message`),
                type: "message.updated",
                threadId,
                runId,
                occurredAt: now,
                payload: {
                  id: messageId,
                  threadId,
                  runId,
                  nodeId: null,
                  role: "user",
                  text: `Send ${input.name} work`,
                  attachments: input.attachments,
                  streaming: false,
                  createdBy: "user",
                  creationSource: "web",
                  createdAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          return runId;
        });

        const sourceRunId = yield* writeRun({
          name: "source",
          ordinal: 1,
          status: "completed",
          attachments: [shared],
        });
        if (fork !== "no fork") {
          const forkThreadId = ThreadId.make(`${key}:fork`);
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make(`${key}:fork`),
            sourceThreadId: threadId,
            targetThreadId: forkThreadId,
            sourcePoint: { type: "run", runId: sourceRunId },
            createdBy: "user",
            creationSource: "web",
          });
        }
        const queuedRunId = yield* writeRun({
          name: "queued",
          ordinal: 2,
          status: "queued",
          attachments: [shared, dropped],
        });
        yield* orchestrator.dispatch({
          type: "queued-run.edit",
          commandId: CommandId.make(`${key}:edit`),
          threadId,
          runId: queuedRunId,
          text: "Send queued work without files",
          attachments: [],
        });
        yield* worker.drain();

        assert.isFalse(yield* fileSystem.exists(filePath(dropped)));
        assert.equal(yield* fileSystem.readFileString(filePath(shared)), "bytes");

        if (fork !== "no fork") {
          const laterRunId = yield* writeRun({
            name: "later",
            ordinal: 3,
            status: "completed",
            attachments: [shared],
          });
          const laterForkId = ThreadId.make(`${key}:later-fork`);
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make(`${key}:later-fork`),
            sourceThreadId: threadId,
            targetThreadId: laterForkId,
            sourcePoint: { type: "run", runId: laterRunId },
            createdBy: "user",
            creationSource: "web",
          });
          for (const id of [threadId, laterForkId]) {
            yield* orchestrator.dispatch({
              type: "thread.delete",
              commandId: CommandId.make(`${key}:delete:${id}`),
              threadId: id,
            });
            yield* worker.drain();
            assert.equal(yield* fileSystem.readFileString(filePath(shared)), "bytes");
          }
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`${key}:delete-first-fork`),
            threadId: ThreadId.make(`${key}:fork`),
          });
          yield* worker.drain();
          assert.isFalse(yield* fileSystem.exists(filePath(shared)));
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("waits for an in-flight thread update before planning deletion", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const projectId = ProjectId.make("runtime-project-delete-concurrent");
      const threadId = ThreadId.make("runtime-thread-delete-concurrent");
      const updateCommandId = CommandId.make("runtime-thread-delete-concurrent-update");
      yield* projects.create({
        commandId: CommandId.make("runtime-project-delete-concurrent-create"),
        projectId,
        title: "Concurrent deletion",
        workspaceRoot: "/work/concurrent-deletion",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-thread-delete-concurrent-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId,
        title: "Original title",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });

      const updateReady = yield* Deferred.make<void>();
      const releaseUpdate = yield* Deferred.make<void>();
      const deletionQueued = yield* Deferred.make<void>();
      const commitCommand = eventSink.commitCommand;
      const withLock = executor.withLock;
      let threadLockRequests = 0;
      const commitSpy = vi
        .spyOn(eventSink, "commitCommand")
        .mockImplementation((input) =>
          input.commandId === updateCommandId
            ? Deferred.succeed(updateReady, undefined).pipe(
                Effect.andThen(Deferred.await(releaseUpdate)),
                Effect.andThen(commitCommand(input)),
              )
            : commitCommand(input),
        );
      const observeLock: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withLock"] = (
        key,
        effect,
      ) => {
        if (key !== threadId || ++threadLockRequests !== 2) return withLock(key, effect);
        return Deferred.succeed(deletionQueued, undefined).pipe(
          Effect.andThen(withLock(key, effect)),
        );
      };
      const lockSpy = vi.spyOn(executor, "withLock").mockImplementation(observeLock);
      yield* Effect.gen(function* () {
        const updateFiber = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: updateCommandId,
            threadId,
            title: "Updated before deletion",
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(
          Deferred.await(updateReady),
          Fiber.join(updateFiber).pipe(
            Effect.andThen(Effect.die("The update completed before reaching its commit barrier.")),
          ),
        );
        const deleteFiber = yield* projects
          .delete({
            commandId: CommandId.make("runtime-project-delete-concurrent-delete"),
            projectId,
            force: true,
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(
          Deferred.await(deletionQueued),
          Fiber.join(deleteFiber).pipe(
            Effect.andThen(Effect.die("Project deletion bypassed the in-flight thread command.")),
          ),
        );
        yield* Deferred.succeed(releaseUpdate, undefined);
        yield* Fiber.join(updateFiber);
        const deletedProject = yield* Fiber.join(deleteFiber);
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.isNotNull(deletedProject.deletedAt);
        assert.isNotNull(projection.thread.deletedAt);
        assert.equal(projection.thread.title, "Updated before deletion");
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            commitSpy.mockRestore();
            lockSpy.mockRestore();
          }),
        ),
      );
    }),
  );

  it.effect("deleted sources keep the html_render pages any live fork shows", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const projectId = ProjectId.make("html-fork-project");
      const sourceThreadId = ThreadId.make("html-fork-source");
      const forkThreadId = ThreadId.make("html-fork-target");
      yield* projects.create({
        commandId: CommandId.make("html-fork-project"),
        projectId,
        title: "Page family",
        workspaceRoot: "/work/html-fork",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("html-fork-create"),
        threadId: sourceThreadId,
        projectId,
        title: "Page source",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const inherited = yield* writeHtmlRenderRun({
        threadId: sourceThreadId,
        key: "inherited",
        ordinal: 1,
      });
      const fork = (sourceThreadId: ThreadId, runId: RunId, targetThreadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.fork",
          commandId: CommandId.make(`html-fork:${targetThreadId}`),
          sourceThreadId,
          targetThreadId,
          sourcePoint: { type: "run", runId },
          createdBy: "user",
          creationSource: "web",
        });
      yield* fork(sourceThreadId, inherited.runId, forkThreadId);
      const forkPage = yield* writeHtmlRenderRun({
        threadId: forkThreadId,
        key: "fork",
        ordinal: 1,
      });
      const [first, second] = [ThreadId.make("html-fork-first"), ThreadId.make("html-fork-second")];
      yield* fork(forkThreadId, forkPage.runId, first);
      // Project deletion goes newest first, so it reaches `second` before `first`.
      yield* TestClock.adjust("1 second");
      yield* fork(forkThreadId, forkPage.runId, second);
      const firstRun = yield* writeHtmlRenderRun({ threadId: first, key: "first", ordinal: 1 });
      const later = yield* writeHtmlRenderRun({
        threadId: sourceThreadId,
        key: "later",
        ordinal: 2,
      });
      const deleteThread = (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make(`html-fork-delete:${threadId}`),
          threadId,
        });
      const pagesOnDisk = Effect.gen(function* () {
        yield* worker.drain();
        return yield* Effect.forEach([inherited, forkPage, later], (page) =>
          fileSystem.exists(page.pagePath),
        );
      });
      yield* deleteThread(forkThreadId);
      yield* deleteThread(sourceThreadId);
      assert.deepEqual(yield* pagesOnDisk, [true, true, false]);

      // `first` still shows the deleted source's inherited response, but nothing shows its later one.
      yield* fork(sourceThreadId, inherited.runId, ThreadId.make("html-fork-of-inherited"));
      const forkOfUnshown = yield* fork(
        sourceThreadId,
        later.runId,
        ThreadId.make("html-fork-of-unshown"),
      ).pipe(Effect.flip);
      assert.include(String("cause" in forkOfUnshown && forkOfUnshown.cause), "was deleted");

      // `first`'s delete pauses after reading what to free. A fork of it and the project delete,
      // which reaches `second`, must each wait on a lock it holds rather than decide on the same
      // state; `blocked` hears each request for one.
      const firstPlanned = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      const blocked = yield* Queue.unbounded<void>();
      const readAttachmentIds = projections.getThreadAttachmentIds;
      const attachmentSpy = vi
        .spyOn(projections, "getThreadAttachmentIds")
        .mockImplementation((threadId) =>
          threadId === first
            ? readAttachmentIds(threadId).pipe(
                Effect.tap(() => Deferred.succeed(firstPlanned, undefined)),
                Effect.tap(() => Deferred.await(releaseFirst)),
              )
            : readAttachmentIds(threadId),
        );
      const deletionHeld = yield* Ref.make(false);
      const requestsHeld = (held: Effect.Effect<boolean>) =>
        Effect.all([Deferred.isDone(firstPlanned), held]).pipe(
          Effect.flatMap(([planned, isHeld]) =>
            planned && isHeld ? Queue.offer(blocked, undefined) : Effect.void,
          ),
        );
      const { withLock, withDeletionLock } = executor;
      const observeLock: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withLock"] = (
        key,
        effect,
      ) => requestsHeld(Effect.succeed(key === first)).pipe(Effect.andThen(withLock(key, effect)));
      const observeDeletion: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withDeletionLock"] =
        (effect) =>
          requestsHeld(Ref.get(deletionHeld)).pipe(
            Effect.andThen(
              withDeletionLock(
                Ref.set(deletionHeld, true).pipe(
                  Effect.andThen(effect),
                  Effect.ensuring(Ref.set(deletionHeld, false)),
                ),
              ),
            ),
          );
      const lockSpy = vi.spyOn(executor, "withLock").mockImplementation(observeLock);
      const deletionSpy = vi
        .spyOn(executor, "withDeletionLock")
        .mockImplementation(observeDeletion);
      const forkOfDeleted = yield* Effect.gen(function* () {
        const firstFiber = yield* deleteThread(first).pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.await(firstPlanned);
        const forkFiber = yield* fork(first, firstRun.runId, ThreadId.make("html-fork-late")).pipe(
          Effect.match({
            onSuccess: () => "created",
            onFailure: (error) => ("cause" in error ? String(error.cause) : error._tag),
          }),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Effect.raceFirst(Queue.take(blocked), Fiber.await(forkFiber));
        const projectFiber = yield* projects
          .delete({ commandId: CommandId.make("html-fork-project-delete"), projectId, force: true })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(Queue.take(blocked), Fiber.await(projectFiber));
        yield* Deferred.succeed(releaseFirst, undefined);
        yield* Fiber.join(firstFiber);
        yield* Fiber.join(projectFiber);
        return yield* Fiber.join(forkFiber);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            lockSpy.mockRestore();
            deletionSpy.mockRestore();
            attachmentSpy.mockRestore();
          }),
        ),
      );
      assert.deepEqual(
        { afterLastForks: yield* pagesOnDisk, forkOfDeleted },
        { afterLastForks: [false, false, false], forkOfDeleted: `Thread ${first} was deleted.` },
      );
    }),
  );
});

const layerSharedApplicationDataPlaneTest = Layer.mergeAll(
  layerProjectionReplayTest,
  layerBaseRuntime,
).pipe(
  Layer.provideMerge(layerProjectServiceTest),
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

it.layer(layerTest)("OrchestrationV2LayerLive", (it) => {
  it.effect(
    "handoff producer records an exact observed review without a runnable successor (fake owners)",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const sink = yield* EventSink.EventSinkV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const threadId = ThreadId.make("producer-source");
        const successorThreadId = ThreadId.make("producer-successor");
        const projectId = ProjectId.make("producer-project");
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("producer-create"),
          threadId,
          projectId,
          createdBy: "user",
          creationSource: "web",
          title: "Producer",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: "feature",
          worktreePath: "/fake/workspace",
        });
        yield* outbox.enqueue([
          {
            id: `core-handoff:${threadId}`,
            commandId: CommandId.make("producer-park"),
            threadId,
            request: {
              type: "thread.handoff",
              sourceThreadId: threadId,
              successorThreadId,
              projectId,
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: "feature",
              worktreePath: "/fake/workspace",
              handoff: {
                goal: "Fixture",
                decisions: [],
                state: { branch: "feature", commits: [], verified: [] },
                deadEnds: [],
                next: "Review",
                pointers: [],
              },
            },
          },
        ]);
        const now = yield* DateTime.now;
        const provider = yield* decodeHandoffFixtureProvider({
          id: "producer-provider",
          driver: "codex",
          providerInstanceId: modelSelection.instanceId,
          providerSessionId: "producer-session",
          appThreadId: threadId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          pendingBackgroundTasks: [],
          createdAt: now,
          updatedAt: now,
        });
        const workspace: HandoffWorkspace = {
          root: "/fake/workspace",
          branch: "feature",
          head: "fake-head",
          status: "",
          indexDiff: "",
          worktreeDiff: "",
          untracked: "",
          submodules: "",
          checkpointRef: null,
          checkpointCommit: null,
          checkpointMatches: null,
          checkpointError: null,
        };
        let busy = false;
        let changedWorkspace = false;
        const readRecords = threads.readHandoffRecords;
        using _records = vi.spyOn(threads, "readHandoffRecords").mockImplementation((id, fields) =>
          readRecords(id, fields).pipe(
            Effect.map((records) => ({
              ...records,
              thread: {
                ...records.thread,
                worktreePath: changedWorkspace ? "/fake/other" : records.thread.worktreePath,
              },
              providerThreads: [provider],
            })),
          ),
        );
        const owners = Layer.mergeAll(
          NodeCrypto.layer,
          // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
          Layer.mock(HandoffGit.GitManager)({
            observeHandoffWorkspace: () => Effect.succeed(workspace),
          }),
          // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
          Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
            observeHandoffSession: () =>
              Effect.succeedSome({
                idleGeneration: 1,
                busyTurns: [],
                runtime: {
                  providerSessionId: "producer-session",
                  instanceId: modelSelection.instanceId,
                  driver,
                  hasPendingBackgroundWork: Effect.sync(() => busy),
                  hasPendingBackgroundWorkForThread: () => Effect.succeed(false),
                } as never,
              }),
          }),
          // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
          Layer.mock(TerminalManager.TerminalManager)({ observeHandoff: () => Effect.succeed([]) }),
        );
        const observe = queryHandoffReadiness(threadId).pipe(Effect.provide(owners));
        const request = (generation: string) =>
          requestHandoffApproval(threadId, generation).pipe(Effect.provide(owners));
        const before = yield* outbox.get(`core-handoff:${threadId}`);
        const snapshot = yield* observe;
        assert.equal(snapshot.classification, "manual_review");
        assert.equal((yield* request("stale").pipe(Effect.flip))._tag, "OrchestratorMcpFailure");
        busy = true;
        assert.equal(
          (yield* request(snapshot.generation).pipe(Effect.flip))._tag,
          "OrchestratorMcpFailure",
        );
        busy = false;
        changedWorkspace = true;
        const mismatched = yield* observe;
        assert.equal(
          (yield* request(mismatched.generation).pipe(Effect.flip))._tag,
          "OrchestratorMcpFailure",
        );
        changedWorkspace = false;
        const created = yield* request(snapshot.generation);
        assert.equal(created.status, "awaiting_review");
        assert.equal(created.generation, snapshot.generation);
        assert.equal(created.successorThreadId, successorThreadId);
        assert.isFalse(created.transferAuthorized);
        assert.equal(
          (yield* request(snapshot.generation).pipe(Effect.flip))._tag,
          "OrchestratorMcpFailure",
        );
        const response = {
          type: "runtime-request.respond" as const,
          commandId: CommandId.make("producer-accept"),
          threadId,
          requestId: created.requestId,
          decision: "accept" as const,
          handoffGeneration: created.generation,
        };
        assert.equal(
          (yield* orchestrator
            .dispatch({ ...response, commandId: CommandId.make("producer-spoof") })
            .pipe(Effect.flip))._tag,
          "OrchestratorDispatchError",
        );
        yield* withAuthenticatedHandoffResponse(
          {
            sessionId: AuthSessionId.make("producer-client"),
            subject: "paired-client",
            method: "browser-session-cookie",
            scopes: [AuthOrchestrationOperateScope],
          },
          orchestrator.dispatch(response),
        );
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runtimeRequests[0]?.decision, "accept");
        assert.isEmpty(projection.runs);
        assert.isEmpty(projection.messages);
        assert.isTrue(
          Option.isNone(
            yield* orchestrator.getThreadProjection(successorThreadId).pipe(Effect.option),
          ),
        );
        assert.deepEqual(yield* outbox.get(`core-handoff:${threadId}`), before);
        assert.lengthOf(yield* outbox.listByCommandId(response.commandId), 1);
        assert.isAbove(yield* sink.latestSequence({ threadId }), snapshot.after.sourceSequence!);
      }),
  );

  it.effect(
    "handoff review binds client authority, generation and one-time decisions without runnable effects",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        for (const mode of ["accept", "decline", "cancel", "changed"] as const) {
          const decision = mode === "changed" ? "accept" : mode;
          const threadId = ThreadId.make(`review-${mode}`);
          const successorThreadId = ThreadId.make(`${threadId}-successor`);
          const requestId = RuntimeRequestId.make(`${threadId}-request`);
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`${threadId}-create`),
            createdBy: "user",
            creationSource: "web",
            threadId,
            projectId: ProjectId.make(`${threadId}-project`),
            title: "Review",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "feature",
            worktreePath: process.cwd(),
          });
          yield* outbox.enqueue([
            {
              id: `core-handoff:${threadId}`,
              commandId: CommandId.make(`${threadId}-park`),
              threadId,
              request: {
                type: "thread.handoff",
                projectId: ProjectId.make(`${threadId}-project`),
                sourceThreadId: threadId,
                successorThreadId,
                modelSelection,
                runtimeMode: "full-access",
                interactionMode: "default",
                branch: "feature",
                worktreePath: process.cwd(),
                handoff: {
                  goal: "Inert review fixture",
                  decisions: [],
                  state: { branch: "feature", commits: [], verified: [] },
                  deadEnds: [],
                  next: "Wait",
                  pointers: [],
                },
              },
            },
          ]);
          const review = {
            type: "handoff" as const,
            requestId,
            sourceThreadId: threadId,
            successorThreadId,
            generation: "generation-one",
            declaration:
              "I reviewed native and detached work manually. This decision records review only; transfer remains parked." as const,
            blockers: [],
            unknowns: [],
            children: [],
            manualReview: ["Native and detached coverage is manual"],
            sourceSequence: yield* sink.latestSequence({ threadId }),
          };
          const record = {
            type: "handoff.approval.record" as const,
            commandId: CommandId.make(`${threadId}-record`),
            threadId,
            review,
          };
          for (const field of ["blockers", "unknowns"] as const) {
            const refused = yield* orchestrator
              .dispatch({
                ...record,
                commandId: CommandId.make(`${threadId}-${field}`),
                review: {
                  ...review,
                  [field]: ["Cannot waive known work or essential uncertainty"],
                },
              })
              .pipe(Effect.flip);
            assert.equal(refused._tag, "OrchestratorDispatchError");
          }
          yield* orchestrator.dispatch(record);
          assert.equal(
            (yield* orchestrator
              .dispatch({
                ...record,
                commandId: CommandId.make(`${threadId}-rewrite`),
                review: { ...review, generation: "replacement" },
              })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          const session = {
            sessionId: AuthSessionId.make("test-client"),
            subject: "paired-client",
            method: "browser-session-cookie" as const,
            scopes: [AuthOrchestrationOperateScope],
          };
          const response = {
            type: "runtime-request.respond" as const,
            commandId: CommandId.make(`${threadId}-respond`),
            threadId,
            requestId,
            decision,
            handoffGeneration: review.generation,
          };
          assert.equal(
            (yield* orchestrator
              .dispatch({ ...response, commandId: CommandId.make(`${threadId}-no-authority`) })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.equal(
            (yield* withAuthenticatedHandoffResponse(
              { ...session, subject: "mcp-client" },
              orchestrator.dispatch({ ...response, commandId: CommandId.make(`${threadId}-mcp`) }),
            ).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.equal(
            (yield* withAuthenticatedHandoffResponse(
              session,
              orchestrator.dispatch({
                ...response,
                handoffGeneration: "stale",
                commandId: CommandId.make(`${threadId}-stale`),
              }),
            ).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.equal(
            (yield* withAuthenticatedHandoffResponse(
              session,
              orchestrator.dispatch({
                ...response,
                decision: "acceptForSession",
                commandId: CommandId.make(`${threadId}-session`),
              }),
            ).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          if (mode === "changed") {
            yield* orchestrator.dispatch({
              type: "thread.metadata.update",
              commandId: CommandId.make(`${threadId}-change`),
              threadId,
              title: "External change",
            });
            assert.equal(
              (yield* withAuthenticatedHandoffResponse(
                session,
                orchestrator.dispatch(response),
              ).pipe(Effect.flip))._tag,
              "OrchestratorDispatchError",
            );
            yield* withAuthenticatedHandoffResponse(
              session,
              orchestrator.dispatch({
                ...response,
                decision: "cancel",
                commandId: CommandId.make(`${threadId}-cancel-stale`),
              }),
            );
            continue;
          }
          const method = ORCHESTRATION_V2_WS_METHODS.dispatchCommand;
          const group = WsRpcGroup.omit(
            ...[...WsRpcGroup.requests.keys()].filter(
              (
                tag,
              ): tag is Exclude<keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES, typeof method> =>
                tag !== method,
            ),
          );
          const client = yield* RpcTest.makeClient(group).pipe(
            Effect.provide(
              Layer.merge(
                group.toLayerHandler(method, (command) =>
                  withAuthenticatedHandoffResponse(session, orchestrator.dispatch(command)).pipe(
                    Effect.map((result) => ({ sequence: result.sequence })),
                    Effect.mapError(
                      (cause) =>
                        new OrchestrationV2DispatchCommandError({
                          commandId: command.commandId,
                          commandType: command.type,
                          message: String(cause),
                        }),
                    ),
                  ),
                ),
                RpcAuthorization.layer(session.scopes),
              ),
            ),
          );
          yield* client[method](response);
          const replay = yield* withAuthenticatedHandoffResponse(
            session,
            orchestrator.dispatch(response),
          );
          assert.isTrue(replay.replayed);
          assert.equal(
            (yield* withAuthenticatedHandoffResponse(
              session,
              orchestrator.dispatch({
                ...response,
                commandId: CommandId.make(`${threadId}-duplicate`),
              }),
            ).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(projection.runtimeRequests[0]?.decision, decision);
          assert.deepEqual(projection.runtimeRequests[0]?.responseCapability, review);
          assert.isEmpty(projection.runs);
          assert.isEmpty(projection.messages);
          assert.isTrue(
            Option.isNone(
              yield* orchestrator.getThreadProjection(successorThreadId).pipe(Effect.option),
            ),
          );
          assert.isEmpty(yield* outbox.listByCommandId(response.commandId));
          assert.isTrue(Option.isSome(yield* outbox.get(`core-handoff:${threadId}`)));
        }
      }),
  );

  const seedFailingRollbackThread = (name: string) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make(name);
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${name}-create`),
        threadId,
        projectId: ProjectId.make(`${name}-project`),
        title: "Rollback failure",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: `/tmp/t3-${name}`,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${name}-message`),
        threadId,
        messageId: MessageId.make(`${name}-message`),
        text: "Create the provider thread and checkpoint scope.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const scope = (yield* orchestrator.getThreadProjection(threadId)).checkpointScopes[0]!;
      const now = yield* DateTime.now;
      const checkpointId = CheckpointId.make(`${name}-checkpoint`);
      yield* eventSink.write({
        commandId: CommandId.make(`${name}-seed`),
        events: [
          {
            id: EventId.make(`${name}-checkpoint-event`),
            type: "checkpoint.captured",
            threadId,
            occurredAt: now,
            payload: {
              id: checkpointId,
              threadId,
              scopeId: scope.id,
              runId: null,
              nodeId: scope.nodeId,
              parentCheckpointId: null,
              ordinalWithinScope: 0,
              appRunOrdinal: null,
              ref: CheckpointRef.make(`refs/t3/${name}`),
              status: "ready",
              files: [],
              capturedAt: now,
            },
          },
        ],
      });
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "not under test",
      });
      return {
        threadId,
        rollback: (commandId: CommandId) =>
          orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId,
            threadId,
            checkpointId,
            scopeId: scope.id,
            restoreFiles: false,
          }),
      };
    });

  it.effect("projects a rollback that fails every attempt and clears it on the next one", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const { threadId, rollback } = yield* seedFailingRollbackThread("runtime-rollback-failure");

      const rollbackCommandId = CommandId.make("runtime-rollback-failure-rollback");
      yield* rollback(rollbackCommandId);
      for (let attempt = 0; attempt < 5; attempt++) {
        yield* worker.drain();
        yield* TestClock.adjust("30 seconds");
      }

      const [rollbackEffect] = yield* outbox.listByCommandId(rollbackCommandId);
      assert.equal(rollbackEffect?.status, "failed");
      const failed = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(failed.thread.rollbackFailure, {
        requestId: rollbackCommandId,
        message: ROLLBACK_FAILED_MESSAGE,
      });

      yield* rollback(CommandId.make("runtime-rollback-failure-retry"));
      const retried = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(retried.thread.rollbackFailure);
    }),
  );

  it.effect("captures and repeatedly rewinds non-Git conversations without losing run links", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-non-git-rewind-" });
      const threadId = ThreadId.make("runtime-non-git-rewind");
      const rollbackThread = vi.fn(
        ({ providerThread }: ProviderAdapter.ProviderAdapterRollbackThreadInput) =>
          Effect.succeed({
            providerThread: {
              ...providerThread,
              nativeThreadRef: {
                driver,
                nativeId: "rewound-native-thread",
                strength: "strong" as const,
              },
            },
          }),
      );
      const sessionSpy = vi.spyOn(sessions, "open").mockReturnValue(
        Effect.succeed({
          rollbackThread,
        } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => sessionSpy.mockRestore()));
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("non-git-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("non-git-project"),
        title: "Non-Git rewind",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
      });

      const completeMessage = (name: string) =>
        Effect.gen(function* () {
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(name),
            createdBy: "user",
            creationSource: "web",
            threadId,
            messageId: MessageId.make(name),
            text: name,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const projection = yield* orchestrator.getThreadProjection(threadId);
          const run = projection.runs.find((candidate) => candidate.userMessageId === name)!;
          const node = projection.nodes.find((candidate) => candidate.id === run.rootNodeId)!;
          const providerThread = projection.providerThreads.find(
            (candidate) => candidate.id === run.providerThreadId,
          )!;
          const now = yield* DateTime.now;
          const commandId = CommandId.make(`${name}-complete`);
          // The provider completion is the fixture boundary; capture and rollback use real effects.
          yield* outbox.cancelUnsettled({
            threadId,
            effectTypes: ["provider-turn.start"],
            reason: "provider completion supplied by fixture",
          });
          yield* eventSink.writeWithEffects({
            commandId,
            events: [
              {
                id: EventId.make(`${name}-run`),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...run, status: "waiting", startedAt: now },
              },
              {
                id: EventId.make(`${name}-node`),
                type: "node.updated",
                threadId,
                runId: run.id,
                nodeId: node.id,
                occurredAt: now,
                payload: { ...node, status: "completed", completedAt: now },
              },
              {
                id: EventId.make(`${name}-turn`),
                type: "provider-turn.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  id: ProviderTurnId.make(`${name}-turn`),
                  providerThreadId: providerThread.id,
                  nodeId: node.id,
                  runAttemptId: run.activeAttemptId,
                  nativeTurnRef: null,
                  ordinal: run.ordinal,
                  status: "completed",
                  startedAt: now,
                  completedAt: now,
                },
              },
            ],
            effects: [
              {
                id: `${name}-capture`,
                commandId,
                threadId,
                request: {
                  type: "checkpoint.capture",
                  runId: run.id,
                  scopeId: node.checkpointScopeId!,
                },
              },
            ],
          });
          yield* worker.drain();
          const captured = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(
            captured.runs.find((candidate) => candidate.id === run.id)?.status,
            "completed",
          );
          const checkpoint = captured.checkpoints.find((candidate) => candidate.runId === run.id)!;
          assert.equal(checkpoint.status, "missing");
          return { run, checkpoint };
        });

      const first = yield* completeMessage("non-git-first");
      const second = yield* completeMessage("non-git-second");
      const before = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(
        before.checkpoints.find((checkpoint) => checkpoint.id === first.checkpoint.id)?.runId,
        first.run.id,
        "capturing a later run must preserve the earlier checkpoint's run link",
      );
      const baseline = before.checkpoints.find(
        (checkpoint) => checkpoint.ordinalWithinScope === 0,
      )!;
      assert.equal(baseline.status, "missing");
      for (const checkpoint of [baseline, first.checkpoint]) {
        for (const restoreFiles of [undefined, true]) {
          const commandId = CommandId.make(`non-git-files-${checkpoint.id}-${restoreFiles}`);
          yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId,
              threadId,
              checkpointId: checkpoint.id,
              scopeId: checkpoint.scopeId,
              ...(restoreFiles === undefined ? {} : { restoreFiles }),
            })
            .pipe(Effect.flip);
          assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
        }
      }
      assert.equal(rollbackThread.mock.calls.length, 0);

      const rewind = (name: string) =>
        Effect.gen(function* () {
          const commandId = CommandId.make(name);
          yield* orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId,
            threadId,
            checkpointId: baseline.id,
            scopeId: baseline.scopeId,
            restoreFiles: false,
          });
          yield* worker.drain();
          assert.deepEqual(
            (yield* outbox.listByCommandId(commandId)).map((effect) => effect.status),
            ["succeeded"],
          );
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.ok(projection.runs.every((run) => run.status === "rolled_back"));
          assert.isNull(projection.providerThreads[0]!.lastRunOrdinal);
          assert.equal(
            projection.providerThreads[0]!.nativeThreadRef?.nativeId,
            "rewound-native-thread",
          );
          assert.isNull(projection.thread.rollbackFailure);
        });

      yield* rewind("non-git-rewind-first");
      assert.equal(rollbackThread.mock.calls[0]![0].target.type, "thread_start");
      assert.isFalse(rollbackThread.mock.calls[0]![0].restoreFiles);
      assert.deepEqual(
        rollbackThread.mock.calls[0]![0].providerThreadTurns.map((turn) => turn.id),
        [ProviderTurnId.make("non-git-first-turn"), ProviderTurnId.make("non-git-second-turn")],
      );
      const discardedCommandId = CommandId.make("non-git-discarded-target");
      yield* orchestrator
        .dispatch({
          type: "checkpoint.rollback",
          commandId: discardedCommandId,
          threadId,
          checkpointId: second.checkpoint.id,
          scopeId: second.checkpoint.scopeId,
          restoreFiles: false,
        })
        .pipe(Effect.flip);
      assert.deepEqual(yield* outbox.listByCommandId(discardedCommandId), []);
      assert.equal(rollbackThread.mock.calls.length, 1);

      const resent = yield* completeMessage("non-git-resent");
      assert.isAbove(resent.run.ordinal, second.run.ordinal);
      yield* rewind("non-git-rewind-again");
      assert.equal(rollbackThread.mock.calls.length, 2);
      assert.equal(rollbackThread.mock.calls[1]![0].target.type, "thread_start");
      assert.deepEqual(
        rollbackThread.mock.calls[1]![0].providerThreadTurns.map((turn) => turn.id),
        [ProviderTurnId.make("non-git-resent-turn")],
      );
    }).pipe(Effect.provide(Layer.merge(Layer.fresh(layerTest), NodeServices.layer))),
  );

  it.effect("rejects non-ready rollback targets before persisting events or effects", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-rollback-readiness");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-rollback-readiness-create"),
        threadId,
        projectId: ProjectId.make("runtime-rollback-readiness-project"),
        title: "Rollback readiness",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-rollback-readiness-message"),
        threadId,
        messageId: MessageId.make("runtime-rollback-readiness-message"),
        text: "Create the provider thread and checkpoint scope.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const scope = projection.checkpointScopes[0]!;
      const now = yield* DateTime.now;

      for (const status of ["missing", "error", "stale", "ready"] as const) {
        const checkpointId = CheckpointId.make("runtime-rollback-checkpoint");
        const commandId = CommandId.make(`runtime-rollback-${status}`);
        yield* eventSink.write({
          commandId: CommandId.make(`runtime-rollback-${status}-seed`),
          events: [
            {
              id: EventId.make(`runtime-rollback-${status}-event`),
              type: "checkpoint.captured",
              threadId,
              occurredAt: now,
              payload: {
                id: checkpointId,
                threadId,
                scopeId: scope.id,
                runId: null,
                nodeId: scope.nodeId,
                parentCheckpointId: null,
                ordinalWithinScope: 0,
                appRunOrdinal: null,
                ref: CheckpointRef.make(`refs/t3/runtime-rollback-${status}`),
                status,
                files: [],
                capturedAt: now,
              },
            },
          ],
        });
        const previousSequence = yield* orchestrator.getThreadEventSequence(threadId);
        const rollback = orchestrator.dispatch({
          type: "checkpoint.rollback",
          commandId,
          threadId,
          checkpointId,
          scopeId: scope.id,
        });

        if (status === "ready") {
          const accepted = yield* rollback;
          assert.deepEqual(
            accepted.storedEvents.map((stored) => stored.event.type),
            ["thread.metadata-updated", "checkpoint.rollback-requested"],
          );
          assert.deepEqual(
            (yield* outbox.listByCommandId(commandId)).map((effect) => effect.request.type),
            ["provider-thread.rollback"],
          );
          const path = yield* Path.Path.pipe(
            Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          );
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("runtime-rollback-ancestor-create"),
            threadId: ThreadId.make("runtime-rollback-ancestor"),
            projectId: ProjectId.make("runtime-rollback-readiness-project"),
            title: "Ancestor workspace owner",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: path.dirname(process.cwd()),
          });
          const overlapCommandId = CommandId.make("runtime-rollback-overlap");
          const overlapSequence = yield* orchestrator.getThreadEventSequence(threadId);
          const overlap = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: overlapCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
            })
            .pipe(Effect.flip);
          assert.match(String(overlap.cause), /isolated worktree/);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), overlapSequence);
          assert.deepEqual(yield* outbox.listByCommandId(overlapCommandId), []);
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("runtime-rollback-share"),
            threadId,
            worktreePath: null,
          });
          const sharedCommandId = CommandId.make("runtime-rollback-shared");
          const sequence = yield* orchestrator.getThreadEventSequence(threadId);
          const shared = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: sharedCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
            })
            .pipe(Effect.flip);
          assert.match(String(shared.cause), /isolated worktree/);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), sequence);
          assert.deepEqual(yield* outbox.listByCommandId(sharedCommandId), []);
          const conversationOnly = yield* orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId: CommandId.make("runtime-rollback-conversation"),
            threadId,
            checkpointId,
            scopeId: scope.id,
            restoreFiles: false,
          });
          assert.deepEqual(
            conversationOnly.storedEvents.map((stored) => stored.event.type),
            ["thread.metadata-updated", "checkpoint.rollback-requested"],
          );
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make("runtime-rollback-delete"),
            threadId,
          });
          const deletedCommandId = CommandId.make("runtime-rollback-deleted");
          const deletedSequence = yield* orchestrator.getThreadEventSequence(threadId);
          const deleted = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: deletedCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
              restoreFiles: false,
            })
            .pipe(Effect.flip);
          assert.instanceOf(deleted, Orchestrator.OrchestratorDispatchError);
          assert.equal(deleted.cause, `Thread ${threadId} is deleted.`);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), deletedSequence);
          assert.deepEqual(yield* outbox.listByCommandId(deletedCommandId), []);
        } else {
          const error = yield* rollback.pipe(Effect.flip);
          assert.instanceOf(error, Orchestrator.OrchestratorDispatchError);
          assert.equal(
            error.cause,
            `Checkpoint ${checkpointId} is ${status} and cannot be restored.`,
          );
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), previousSequence);
          assert.deepEqual(
            yield* eventSink.readByCommandId({ commandId }).pipe(Stream.runCollect),
            [],
          );
          assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
          if (status === "error") {
            // A failed capture still pins the conversation.
            const conversationCommandId = CommandId.make("runtime-rollback-error-conversation");
            const conversationOnly = yield* orchestrator.dispatch({
              type: "checkpoint.rollback",
              commandId: conversationCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
              restoreFiles: false,
            });
            assert.deepEqual(
              conversationOnly.storedEvents.map((stored) => stored.event.type),
              ["thread.metadata-updated", "checkpoint.rollback-requested"],
            );
            assert.deepEqual(
              (yield* outbox.listByCommandId(conversationCommandId)).map(
                (effect) => effect.request.type,
              ),
              ["provider-thread.rollback"],
            );
          }
        }
      }
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("starts an idle thread's queued run while another thread's lock is busy", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const now = yield* DateTime.now;
      const startRun = Effect.fnUntraced(function* (threadId: ThreadId) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make("runtime-run-end-isolation-project"),
          title: threadId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:first`),
          threadId,
          messageId: MessageId.make(`${threadId}:first`),
          text: "Start work.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        yield* eventSink.write({
          commandId: CommandId.make(`${threadId}:running`),
          events: [
            {
              id: EventId.make(`${threadId}:running-event`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "running", startedAt: now },
            },
          ],
        });
        return run;
      });
      const endRun = (run: OrchestrationV2Run) =>
        eventSink.write({
          commandId: CommandId.make(`${run.threadId}:completed`),
          events: [
            {
              id: EventId.make(`${run.threadId}:completed-event`),
              type: "run.updated",
              threadId: run.threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
      const busyThreadId = ThreadId.make("runtime-run-end-isolation-busy");
      const idleThreadId = ThreadId.make("runtime-run-end-isolation-idle");
      const busyRun = yield* startRun(busyThreadId);
      const idleRun = yield* startRun(idleThreadId);
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${idleThreadId}:queue`),
        threadId: idleThreadId,
        messageId: MessageId.make(`${idleThreadId}:queued`),
        text: "Run this after the current turn.",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      });
      const queuedRun = (yield* orchestrator.getThreadProjection(idleThreadId)).runs.find(
        (run) => run.status === "queued",
      );
      assert.isDefined(queuedRun);

      const order: string[] = [];
      const queuedRunStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === queuedRun.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.andThen(Effect.sync(() => order.push("idle thread's queued run started"))),
        Effect.forkScoped,
      );
      // Stands in for a long send or delegated bookkeeping holding the busy thread's lock.
      const lockHeld = yield* Deferred.make<void>();
      const releaseBusy = yield* Deferred.make<void>();
      const busyLock = yield* executor
        .withLock(
          busyThreadId,
          Deferred.succeed(lockHeld, undefined).pipe(
            Effect.andThen(Deferred.await(releaseBusy)),
            Effect.andThen(Effect.sync(() => order.push("busy thread's lock released"))),
          ),
        )
        .pipe(Effect.forkScoped);
      yield* Deferred.await(lockHeld);

      yield* endRun(busyRun);
      yield* endRun(idleRun);
      yield* Fiber.join(queuedRunStarted);
      yield* Deferred.succeed(releaseBusy, undefined);
      yield* Fiber.join(busyLock);

      assert.deepEqual(order, ["idle thread's queued run started", "busy thread's lock released"]);
    }),
  );

  it.effect("starts a queued run once its predecessor's checkpoint capture gives up", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-capture-failure-queue");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make("runtime-capture-failure-queue-project"),
        title: "Capture failure",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:first`),
        threadId,
        messageId: MessageId.make(`${threadId}:first`),
        text: "Start work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:queue`),
        threadId,
        messageId: MessageId.make(`${threadId}:queued`),
        text: "Run this after the current turn.",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      });
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(threadId);
      const run = runs.find((candidate) => candidate.status !== "queued")!;
      const queuedRun = runs.find((candidate) => candidate.status === "queued")!;
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "provider start not under test",
      });
      const queuedRunStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === queuedRun.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      // The run-end reaction must see the capture in flight before it fails.
      const captureSeenInFlight = yield* Deferred.make<void>();
      const readEffect = outbox.get;
      const getSpy = vi
        .spyOn(outbox, "get")
        .mockImplementation((effectId) =>
          readEffect(effectId).pipe(
            Effect.tap((effect) =>
              effectId === captureEffectId &&
              Option.exists(effect, ({ status }) => status === "pending" || status === "running")
                ? Deferred.succeed(captureSeenInFlight, undefined)
                : Effect.void,
            ),
          ),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => getSpy.mockRestore()));
      const now = yield* DateTime.now;
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${threadId}:completed`),
        events: [
          {
            id: EventId.make(`${threadId}:completed-event`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "completed", startedAt: now, completedAt: now },
          },
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${threadId}:capture`),
            threadId,
            request: {
              type: "checkpoint.capture",
              runId: run.id,
              scopeId: checkpointScopes[0]!.id,
            },
            // Claimed ahead of effects other tests in this layer left pending.
            availableAt: DateTime.makeUnsafe(0),
          },
        ],
      });
      yield* Deferred.await(captureSeenInFlight);
      const workerId = "runtime-capture-failure-worker";
      const claimed = yield* outbox.claimNext({ workerId });
      assert.equal(Option.getOrThrow(claimed).id, captureEffectId);
      assert.equal(
        (yield* orchestrator.getThreadProjection(threadId)).runs.find(
          (candidate) => candidate.id === queuedRun.id,
        )?.status,
        "queued",
      );

      assert.isTrue(
        yield* outbox.fail({ effectId: captureEffectId, workerId, error: "checkpoint not saved" }),
      );
      yield* Fiber.join(queuedRunStarted);
    }),
  );

  it.effect("starts the Send now message once its predecessor's checkpoint capture settles", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-capture-send-now");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make("runtime-capture-send-now-project"),
        title: "Send now during capture",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:first`),
        threadId,
        messageId: MessageId.make(`${threadId}:first`),
        text: "Start work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      for (const name of ["older", "selected"]) {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:${name}`),
          threadId,
          messageId: MessageId.make(`${threadId}:${name}`),
          text: `Queued ${name}.`,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
      }
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(threadId);
      const run = runs.find((candidate) => candidate.status !== "queued")!;
      const selectedRun = runs.find(
        (candidate) => candidate.userMessageId === MessageId.make(`${threadId}:selected`),
      )!;
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "provider start not under test",
      });
      const firstStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.threadId === threadId &&
            event.payload.id !== run.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      const captureSeenInFlight = yield* Deferred.make<void>();
      const readEffect = outbox.get;
      const getSpy = vi
        .spyOn(outbox, "get")
        .mockImplementation((effectId) =>
          readEffect(effectId).pipe(
            Effect.tap((effect) =>
              effectId === captureEffectId &&
              Option.exists(effect, ({ status }) => status === "pending" || status === "running")
                ? Deferred.succeed(captureSeenInFlight, undefined)
                : Effect.void,
            ),
          ),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => getSpy.mockRestore()));
      const now = yield* DateTime.now;
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${threadId}:stopped`),
        events: [
          {
            id: EventId.make(`${threadId}:stopped-event`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "completed", startedAt: now, completedAt: now },
          },
          ...runs
            .filter((candidate) => candidate.status === "queued")
            .map((candidate) => ({
              id: EventId.make(`${threadId}:hold:${candidate.id}`),
              type: "run.updated" as const,
              threadId,
              runId: candidate.id,
              occurredAt: now,
              payload: { ...candidate, queueHeld: true },
            })),
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${threadId}:capture`),
            threadId,
            request: {
              type: "checkpoint.capture",
              runId: run.id,
              scopeId: checkpointScopes[0]!.id,
            },
            availableAt: DateTime.makeUnsafe(0),
          },
        ],
      });
      yield* Deferred.await(captureSeenInFlight);
      yield* orchestrator.dispatch({
        type: "queued-run.start",
        commandId: CommandId.make(`${threadId}:send-now`),
        threadId,
        runId: selectedRun.id,
      });
      const workerId = "runtime-capture-send-now-worker";
      const claimed = yield* outbox.claimNext({ workerId });
      assert.equal(Option.getOrThrow(claimed).id, captureEffectId);
      assert.isTrue(
        yield* outbox.fail({ effectId: captureEffectId, workerId, error: "checkpoint not saved" }),
      );

      const [started] = yield* Fiber.join(firstStarted);
      assert.equal(
        started?.type === "run.updated" ? started.payload.id : undefined,
        selectedRun.id,
      );
    }),
  );

  // regression: one coordinator's busy lock held up every other coordinator's question wake
  it.effect("wakes an idle coordinator for its task's question while another's lock is busy", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const now = yield* DateTime.now;
      const delegate = Effect.fnUntraced(function* (parentThreadId: ThreadId) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:create`),
          threadId: parentThreadId,
          projectId: ProjectId.make("runtime-question-wake-project"),
          title: parentThreadId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:first`),
          threadId: parentThreadId,
          messageId: MessageId.make(`${parentThreadId}:first`),
          text: "Delegate the research.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          createdBy: "agent",
          creationSource: "mcp",
          commandId: CommandId.make(`${parentThreadId}:delegate`),
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId!,
          task: "Research the sources.",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "settled_only",
        });
        const childThreadId = (yield* orchestrator.getThreadProjection(parentThreadId))
          .subagents[0]!.childThreadId!;
        const childRun = (yield* orchestrator.getThreadProjection(childThreadId)).runs[0]!;
        const requestId = RuntimeRequestId.make(`${childThreadId}:question`);
        return {
          wakeMessageId: MessageId.make(
            `message:delegated-task-question:${parentThreadId}:${requestId}`,
          ),
          ask: eventSink.write({
            events: [
              {
                id: EventId.make(`${childThreadId}:question-event`),
                type: "runtime-request.updated",
                threadId: childThreadId,
                runId: childRun.id,
                occurredAt: now,
                payload: {
                  id: requestId,
                  nodeId: childRun.rootNodeId!,
                  providerTurnId: null,
                  nativeRequestRef: null,
                  kind: "user_input",
                  status: "pending",
                  responseCapability: { type: "message" },
                  createdAt: now,
                  resolvedAt: null,
                },
              },
            ],
          }),
        };
      });
      // Started as server.ts starts it, so its wakes come from its own event stream.
      yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor.pipe(
        Effect.flatMap((reactor) => reactor.start()),
        Effect.provide(DelegatedTaskQuestionReactor.layer),
      );
      const busyThreadId = ThreadId.make("runtime-question-wake-busy");
      const busy = yield* delegate(busyThreadId);
      const idle = yield* delegate(ThreadId.make("runtime-question-wake-idle"));

      const order: string[] = [];
      const idleWoken = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "message.updated" && event.payload.id === idle.wakeMessageId,
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.andThen(Effect.sync(() => order.push("idle coordinator woken"))),
        Effect.forkScoped,
      );
      // Stands in for a long send or delegated bookkeeping holding the busy coordinator's lock.
      const lockHeld = yield* Deferred.make<void>();
      const busyLock = yield* executor
        .withLock(
          busyThreadId,
          Deferred.succeed(lockHeld, undefined).pipe(
            Effect.andThen(Effect.sleep("1 minute")),
            Effect.andThen(Effect.sync(() => order.push("busy coordinator's lock released"))),
          ),
        )
        .pipe(Effect.forkScoped);
      yield* Deferred.await(lockHeld);

      yield* busy.ask;
      yield* idle.ask;
      // The wake reads the workspace from disk; behind the busy lock it would never arrive here.
      yield* Fiber.join(idleWoken);
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(busyLock);

      assert.deepEqual(order, ["idle coordinator woken", "busy coordinator's lock released"]);
    }),
  );

  const seedPendingQuestion = Effect.fnUntraced(function* (
    threadId: ThreadId,
    runId: RunId | null,
    responseCapability: OrchestrationV2RuntimeRequest["responseCapability"],
    colorOptions: ReadonlyArray<{ label: string; description: string; value: string }> = [],
  ) {
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make(`${threadId}:request`);
    const nodeId = NodeId.make(`${threadId}:node`);
    const itemId = TurnItemId.make(`${threadId}:item`);
    yield* eventSink.write({
      commandId: CommandId.make(`${threadId}:seed`),
      events: [
        {
          id: EventId.make(`${threadId}:node-event`),
          type: "node.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: nodeId,
            threadId,
            runId,
            parentNodeId: null,
            rootNodeId: nodeId,
            kind: "user_input_request",
            status: "waiting",
            countsForRun: false,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            runtimeRequestId: requestId,
            checkpointScopeId: null,
            startedAt: now,
            completedAt: null,
          },
        },
        {
          id: EventId.make(`${threadId}:request-event`),
          type: "runtime-request.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: requestId,
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input",
            status: "pending",
            responseCapability,
            createdAt: now,
            resolvedAt: null,
          },
        },
        {
          id: EventId.make(`${threadId}:item-event`),
          type: "turn-item.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: itemId,
            type: "user_input_request",
            threadId,
            runId,
            nodeId,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "waiting",
            title: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
            requestId,
            questions: [
              { id: "color", header: "Color", question: "Which color?", options: colorOptions },
              {
                id: "sizes",
                header: "Sizes",
                question: "Which sizes?",
                options: [],
                multiSelect: true,
              },
              {
                id: "note",
                header: "Note",
                question: "Anything else?",
                options: [],
                required: false,
              },
            ],
          },
        },
      ],
    });
    return { requestId, nodeId, itemId };
  });

  it.effect("answers an async question after its provider exits and commits the answer once", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("runtime-async-question");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-project"),
        title: "Async question",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId, nodeId, itemId } = yield* seedPendingQuestion(threadId, null, {
        type: "message",
      });
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const now = yield* DateTime.now;
      const beforeSnooze = yield* orchestrator.getThreadProjection(threadId);
      const snooze = {
        type: "thread.snooze" as const,
        commandId: CommandId.make("runtime-async-question-snooze"),
        threadId,
        snoozedUntil: "2099-07-25T09:00:00.000Z",
      };
      yield* orchestrator.dispatch(snooze);
      const snoozed = yield* orchestrator.getThreadProjection(threadId);
      assert.isNotNull(snoozed.thread.snoozedUntil);
      assert.deepEqual(snoozed.runtimeRequests, beforeSnooze.runtimeRequests);
      assert.deepEqual(snoozed.turnItems, beforeSnooze.turnItems);
      assert.deepEqual(snoozed.nodes, beforeSnooze.nodes);
      assert.deepEqual(snoozed.runs, beforeSnooze.runs);

      // A question arriving after an earlier snooze must be acknowledged even
      // when the user picks the same wake time again.
      const priorSnooze = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - 1_000);
      yield* eventSink.write({
        commandId: CommandId.make("runtime-async-question-earlier-snooze"),
        events: [
          {
            id: EventId.make("runtime-async-question-earlier-snooze-event"),
            type: "thread.snoozed",
            threadId,
            occurredAt: priorSnooze,
            payload: { ...snoozed.thread, snoozedAt: priorSnooze },
          },
        ],
      });
      yield* orchestrator.dispatch({
        ...snooze,
        commandId: CommandId.make("runtime-async-question-resnooze"),
      });
      assert.deepEqual((yield* orchestrator.getThreadProjection(threadId)).thread.snoozedAt, now);
      yield* orchestrator.dispatch({
        type: "thread.unsnooze",
        commandId: CommandId.make("runtime-async-question-wake"),
        threadId,
        reason: "user",
      });
      const awake = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(awake.thread.snoozedUntil);
      assert.deepEqual(awake.runtimeRequests, beforeSnooze.runtimeRequests);

      const beforeInvalid = yield* orchestrator.getThreadProjection(threadId);
      const beforeSequence = yield* eventSink.latestSequence();
      for (const [index, answers] of [
        { color: " ", sizes: ["Small"] },
        { color: "Blue", sizes: ["Small", " "] },
        { color: "Blue", sizes: ["Small"], extra: " " },
      ].entries()) {
        const commandId = CommandId.make(`runtime-async-question-invalid:${index}`);
        const invalid = yield* orchestrator
          .dispatch({
            type: "runtime-request.respond",
            commandId,
            threadId,
            requestId,
            answers,
          })
          .pipe(Effect.result);
        assert.equal(invalid._tag, "Failure", JSON.stringify(answers));
        assert.deepEqual(yield* orchestrator.getThreadProjection(threadId), beforeInvalid);
        assert.equal(yield* eventSink.latestSequence(), beforeSequence);
        assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
      }

      const command = {
        type: "runtime-request.respond" as const,
        commandId: CommandId.make("runtime-async-question-answer"),
        threadId,
        requestId,
        answers: { color: "  Blue  ", sizes: [], note: "" },
      };
      const accepted = yield* orchestrator.dispatch(command);
      const repeated = yield* orchestrator.dispatch(command);
      assert.equal(repeated.sequence, accepted.sequence);
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(answered.runtimeRequests[0]?.status, "resolved");
      assert.deepEqual(answered.runtimeRequests[0]?.answers, command.answers);
      assert.equal(answered.nodes.find((node) => node.id === nodeId)?.status, "completed");
      assert.equal(answered.turnItems.find((item) => item.id === itemId)?.status, "completed");
      const answeredItem = answered.turnItems.find((item) => item.id === itemId);
      assert.equal(answeredItem?.type, "user_input_request");
      if (answeredItem?.type === "user_input_request") {
        assert.deepEqual(answeredItem.questionAnswer, {
          requestId,
          answers: command.answers,
          attachmentsByQuestionId: {},
          questionTextById: {
            color: "Which color?",
            sizes: "Which sizes?",
            note: "Anything else?",
          },
        });
      }
      assert.equal(answered.messages.length, 1);
      assert.equal(answered.messages[0]?.text, "Which color?\nBlue\n\nWhich sizes?\nNone selected");
      assert.equal(answered.messages[0]?.role, "user");
      assert.equal(answered.runs.length, 1);
      assert.deepEqual(
        (yield* outbox.listByCommandId(command.commandId)).map((effect) => effect.request.type),
        ["provider-turn.start"],
      );

      const duplicate = yield* orchestrator
        .dispatch({
          ...command,
          commandId: CommandId.make("runtime-async-question-duplicate"),
        })
        .pipe(Effect.result);
      assert.equal(duplicate._tag, "Failure");
      assert.equal((yield* orchestrator.getThreadProjection(threadId)).messages.length, 1);
    }),
  );

  it.effect("answers a recovered question with an option whose value is empty", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-empty-value");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-empty-value-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-empty-value-project"),
        title: "Async question",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" }, [
        { label: "Default", description: "Default", value: "" },
      ]);
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-empty-value-answer"),
        threadId,
        requestId,
        answers: { color: "", sizes: [], note: "" },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(
        answered.messages[0]?.text,
        "Which color?\nDefault\n\nWhich sizes?\nNone selected",
      );
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each(["departing"] as const)(
    "does not start a turn on the source if a question is answered while %s",
    (state) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = ThreadId.make("runtime-async-question-moving");
        const projectId = ProjectId.make("runtime-async-question-moving-project");
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("async-question-moving-create"),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId,
          title: "Async question",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: process.cwd(),
        });
        const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" });
        yield* orchestrator.dispatch({
          type: "thread.handoff.update",
          commandId: CommandId.make("async-question-moving-departing"),
          threadId,
          expected: null,
          handoff: {
            handoffId: "test-move",
            environmentId: EnvironmentId.make("box"),
            label: "Box",
            ...(state === "departing" ? { state, projectId } : { state, threadId }),
          },
        });

        const error = yield* orchestrator
          .dispatch({
            type: "runtime-request.respond",
            commandId: CommandId.make("async-question-moving-answer"),
            threadId,
            requestId,
            answers: { color: "Blue", sizes: [], note: "" },
          })
          .pipe(Effect.match({ onFailure: (error) => error, onSuccess: () => ({}) }));
        const { runs, runtimeRequests } = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(runs, 0);
        assert.include(error, { _tag: "OrchestratorThreadMovedError", state, label: "Box" });
        assert.strictEqual(
          runtimeRequests.find((request) => request.id === requestId)?.status,
          "pending",
        );
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("sends an idle thread's async answer and its files to the selected provider", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-files");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-files-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-files-project"),
        title: "Async question with files",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" });
      const screenshot = {
        type: "image" as const,
        id: createAttachmentId(threadId)!,
        name: "screen.png",
        mimeType: "image/png",
        sizeBytes: 3,
      };
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: alternateInstanceId,
        instance: { driver, enabled: true },
      });
      const selection = { instanceId: alternateInstanceId, model: "gpt-5.5" };
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-files-answer"),
        modelSelection: selection,
        threadId,
        requestId,
        answers: { color: "", sizes: ["Small"], note: "" },
        attachmentsByQuestionId: { color: [screenshot] },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(answered.runs[0]?.modelSelection, selection);
      assert.equal(answered.messages.length, 1);
      assert.equal(answered.messages[0]?.text, "Which color?\n\nWhich sizes?\nSmall");
      assert.deepEqual(answered.messages[0]?.attachments, [screenshot]);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("a question card answer from the web preserves suggestions and queue holds", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-suggestion");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-suggestion-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-suggestion-project"),
        title: "Async question answered from the web",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      for (const text of ["ask", "later"]) {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${threadId}:${text}`),
          messageId: MessageId.make(`${threadId}:${text}`),
          threadId,
          createdBy: "user",
          creationSource: "web",
          text,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
      }
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const { requestId } = yield* seedPendingQuestion(threadId, runs[0]!.id, {
        type: "message",
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make(`${threadId}:stop`),
        threadId,
      });
      const stopped = yield* orchestrator.getThreadProjection(threadId);
      const held = stopped.runs.find((run) => run.status === "queued");
      assert.isTrue(held?.queueHeld);

      // An agent can start a turn without releasing the user's queue. The answer must wait its turn.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${threadId}:agent`),
        messageId: MessageId.make(`${threadId}:agent`),
        threadId,
        createdBy: "agent",
        creationSource: "server",
        text: "Agent follow-up",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-suggestion-answer"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        requestId,
        answers: { color: "Blue", sizes: [], note: "" },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      const answer = answered.messages.find(
        (message) => message.id === `async-answer:${requestId}`,
      );
      assert.isDefined(answer);
      assert.isTrue(canSuggestPrompt({ appThread: answered.thread, message: answer }));
      const answerRun = answered.runs.find((run) => run.userMessageId === answer.id);
      assert.equal(answerRun?.status, "queued");
      assert.isNotTrue(answerRun?.queueHeld);
      assert.isTrue(answered.runs.find((run) => run.id === held?.id)?.queueHeld);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("dismisses message-capable questions directly and while settling", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;

      const seedQuestion = Effect.fn("runtimeLayerTest.seedQuestion")(function* (name: string) {
        const threadId = ThreadId.make(`${name}-thread`);
        const requestId = RuntimeRequestId.make(`${name}-request`);
        const nodeId = NodeId.make(`${name}-node`);
        const itemId = TurnItemId.make(`${name}-item`);
        const now = yield* DateTime.now;
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${name}-create`),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId: ProjectId.make(`${name}-project`),
          title: "Dismissible question",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* eventSink.write({
          commandId: CommandId.make(`${name}-seed`),
          events: [
            {
              id: EventId.make(`${name}-node-event`),
              type: "node.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: nodeId,
                threadId,
                runId: null,
                parentNodeId: null,
                rootNodeId: nodeId,
                kind: "user_input_request",
                status: "waiting",
                countsForRun: false,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                runtimeRequestId: requestId,
                checkpointScopeId: null,
                startedAt: now,
                completedAt: null,
              },
            },
            {
              id: EventId.make(`${name}-request-event`),
              type: "runtime-request.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: requestId,
                nodeId,
                providerTurnId: null,
                nativeRequestRef: null,
                kind: "user_input",
                status: "pending",
                responseCapability: { type: "message" },
                createdAt: now,
                resolvedAt: null,
              },
            },
            {
              id: EventId.make(`${name}-item-event`),
              type: "turn-item.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: itemId,
                type: "user_input_request",
                threadId,
                runId: null,
                nodeId,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 0,
                status: "waiting",
                title: null,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                requestId,
                responseMode: "message",
                questions: [{ id: "choice", header: "Choice", question: "Continue?", options: [] }],
              },
            },
          ],
        });
        return { threadId, requestId, nodeId, itemId };
      });

      const dismissed = yield* seedQuestion("runtime-dismiss-question");
      yield* orchestrator.dispatch({
        type: "thread.user-input.dismiss",
        commandId: CommandId.make("runtime-dismiss-question-command"),
        threadId: dismissed.threadId,
        requestId: dismissed.requestId,
      });
      const dismissedProjection = yield* orchestrator.getThreadProjection(dismissed.threadId);
      assert.equal(dismissedProjection.runtimeRequests[0]?.status, "resolved");
      assert.equal(dismissedProjection.runtimeRequests[0]?.decision, "cancel");
      assert.equal(
        dismissedProjection.nodes.find((node) => node.id === dismissed.nodeId)?.status,
        "cancelled",
      );
      assert.equal(
        dismissedProjection.turnItems.find((item) => item.id === dismissed.itemId)?.status,
        "cancelled",
      );
      assert.lengthOf(dismissedProjection.messages, 0);

      const settled = yield* seedQuestion("runtime-settle-question");
      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("runtime-settle-question-command"),
        threadId: settled.threadId,
      });
      const settledProjection = yield* orchestrator.getThreadProjection(settled.threadId);
      assert.equal(settledProjection.thread.settledOverride, "settled");
      assert.equal(settledProjection.runtimeRequests[0]?.status, "resolved");
      assert.equal(settledProjection.runtimeRequests[0]?.decision, "cancel");
      assert.equal(
        settledProjection.nodes.find((node) => node.id === settled.nodeId)?.status,
        "cancelled",
      );
      assert.equal(
        settledProjection.turnItems.find((item) => item.id === settled.itemId)?.status,
        "cancelled",
      );
    }),
  );
});

it.layer(layerLegacyImportTest)("OrchestrationV2 legacy import", (it) => {
  it.effect("hydrates imported transcripts before commands and propagates hydration failures", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const importer = yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter;
      const maintenance = yield* ProjectionReplay.ProjectionReplay;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const metadataThreadId = ThreadId.make("runtime-layer-legacy-metadata-thread");
      const failureThreadId = ThreadId.make("runtime-layer-legacy-failure-thread");
      const projectId = ProjectId.make("runtime-layer-legacy-project");

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        ) VALUES (
          ${projectId},
          'Legacy project',
          '/tmp/runtime-layer-legacy-project',
          '{"instanceId":"codex","model":"gpt-5.4"}',
          '[]',
          '2026-01-01T00:00:00.000Z',
          '2026-01-04T00:00:00.000Z',
          NULL
        )
      `;
      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          created_at,
          updated_at,
          archived_at,
          settled_override,
          settled_at,
          deleted_at
        ) VALUES
          (
            ${metadataThreadId},
            ${projectId},
            'Legacy metadata title',
            '{"instanceId":"codex","model":"gpt-5.4"}',
            'full-access',
            'default',
            'main',
            '/tmp/runtime-layer-legacy-project',
            NULL,
            '2026-01-01T00:00:00.000Z',
            '2026-01-04T00:00:00.000Z',
            NULL,
            NULL,
            NULL,
            NULL
          ),
          (
            ${failureThreadId},
            ${projectId},
            'Legacy failure title',
            '{"instanceId":"codex","model":"gpt-5.4"}',
            'full-access',
            'default',
            'main',
            '/tmp/runtime-layer-legacy-project',
            NULL,
            '2026-01-01T00:00:00.000Z',
            '2026-01-04T00:00:00.000Z',
            NULL,
            NULL,
            NULL,
            NULL
          )
      `;
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id,
          thread_id,
          turn_id,
          role,
          text,
          attachments_json,
          is_streaming,
          created_at,
          updated_at
        ) VALUES
          (
            'message:runtime-layer-legacy:1',
            ${metadataThreadId},
            NULL,
            'user',
            'First imported question',
            '[]',
            0,
            '2026-01-01T01:00:00.000Z',
            '2026-01-01T01:00:00.000Z'
          ),
          (
            'message:runtime-layer-legacy:2',
            ${metadataThreadId},
            NULL,
            'assistant',
            'First imported answer',
            '[]',
            0,
            '2026-01-02T01:00:00.000Z',
            '2026-01-02T01:00:00.000Z'
          ),
          (
            'message:runtime-layer-legacy:3',
            ${metadataThreadId},
            NULL,
            'user',
            'Latest imported question',
            '[]',
            0,
            '2026-01-03T01:00:00.000Z',
            '2026-01-03T01:00:00.000Z'
          ),
          (
            'message:runtime-layer-legacy:failure',
            ${failureThreadId},
            NULL,
            'user',
            'Imported context must load before archive',
            '[]',
            0,
            '2026-01-03T01:00:00.000Z',
            '2026-01-03T01:00:00.000Z'
          )
      `;

      yield* importer.reconcileShells;
      assert.isTrue((yield* maintenance.verify).valid);

      yield* threadManagement.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("runtime-layer-legacy-metadata-update"),
        threadId: metadataThreadId,
        title: "Updated after import",
      });
      const updatedProjection = yield* threadManagement.getThreadProjection(metadataThreadId);
      assert.equal(updatedProjection.thread.title, "Updated after import");
      assert.deepEqual(
        updatedProjection.messages.map((message) => message.text),
        ["First imported question", "First imported answer", "Latest imported question"],
      );

      yield* sql`
        ALTER TABLE projection_thread_messages
        RENAME TO projection_thread_messages_unavailable
      `;
      const { projectionFailure, hydrationFailure } = yield* Effect.all({
        projectionFailure: threadManagement.getThreadProjection(failureThreadId).pipe(Effect.flip),
        hydrationFailure: threadManagement
          .dispatch({
            type: "thread.archive",
            commandId: CommandId.make("runtime-layer-legacy-failed-archive"),
            threadId: failureThreadId,
          })
          .pipe(Effect.flip),
      }).pipe(
        Effect.ensuring(
          sql`
            ALTER TABLE projection_thread_messages_unavailable
            RENAME TO projection_thread_messages
          `.pipe(Effect.orDie),
        ),
      );
      assert.instanceOf(projectionFailure, Orchestrator.OrchestratorProjectionError);
      assert.instanceOf(projectionFailure.cause, LegacyV1ThreadImporter.LegacyV1ThreadImportError);
      assert.instanceOf(hydrationFailure, Orchestrator.OrchestratorDispatchError);
      assert.instanceOf(hydrationFailure.cause, LegacyV1ThreadImporter.LegacyV1ThreadImportError);

      const projectionAfterFailure = yield* orchestrator.getThreadProjection(failureThreadId);
      assert.isNull(projectionAfterFailure.thread.archivedAt);

      yield* threadManagement.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("runtime-layer-legacy-retried-archive"),
        threadId: failureThreadId,
      });
      const projectionAfterRetry = yield* threadManagement.getThreadProjection(failureThreadId);
      assert.isNotNull(projectionAfterRetry.thread.archivedAt);
    }),
  );
});

const writeHtmlRenderRun = Effect.fn("test.writeHtmlRenderRun")(function* (input: {
  readonly threadId: ThreadId;
  readonly key: string;
  readonly ordinal: number;
}) {
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const runId = RunId.make(`html-fork-run:${input.key}`);
  const messageId = MessageId.make(`html-fork-message:${input.key}`);
  const attachmentId = createAttachmentId(input.threadId, "html")!;
  const fileSystem = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const pagePath = (yield* Path.Path).join(attachmentsDir, `${attachmentId}.html`);
  yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
  yield* fileSystem.writeFileString(pagePath, "<p>Page</p>");
  yield* eventSink.write({
    events: [
      {
        id: EventId.make(`html-fork-run:${input.key}`),
        type: "run.created",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: runId,
          threadId: input.threadId,
          ordinal: input.ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: messageId,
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
        id: EventId.make(`html-fork-message:${input.key}`),
        type: "message.updated",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: messageId,
          threadId: input.threadId,
          runId,
          nodeId: null,
          role: "user",
          text: "Publish a page",
          attachments: [],
          streaming: false,
          createdBy: "user",
          creationSource: "web",
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: EventId.make(`html-fork-item:${input.key}`),
        type: "turn-item.updated",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: TurnItemId.make(`html-fork-item:${input.key}`),
          type: "dynamic_tool",
          threadId: input.threadId,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          toolName: "mcp__t3-code__html_render",
          input: {},
          output: [
            {
              type: "text",
              text: JSON.stringify({ htmlRender: { attachmentId, title: "Page", height: 300 } }),
            },
          ],
        },
      },
    ],
  });
  return { runId, pagePath };
});

it.layer(Layer.fresh(layerTest))("hook continuations", (it) => {
  const cards = [
    ["declined", false],
    ["cancelled", false],
    ["pending", false],
    ["saved", true],
    ["none", true],
    ["older-declined", true],
  ] as const;
  it.effect.each(
    (["correction", "staged"] as const).flatMap((path) =>
      cards.map(([card, admits]) => [path, card, admits] as const),
    ),
  )("hook secret card: %s with %s", ([path, card, admits]) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make(`hook-card-${path}-${card}`);
      const projectId = ProjectId.make(`${threadId}-project`);
      const workspace = "/tmp/hook-workspace";
      yield* seedProject({
        projectId,
        title: "Hook secret card",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}-create`),
        threadId,
        projectId,
        title: "Hook secret card",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: path === "staged" ? workspace : null,
      });
      const runTurn = Effect.fnUntraced(function* (
        turn: "older" | "source",
        status: OrchestrationV2SecretRequestStatus | "none",
      ) {
        const key = `${threadId}-${turn}`;
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(key),
          threadId,
          messageId: MessageId.make(key),
          text: "Write the report.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
        if (status !== "none") {
          const record = (secretStatus: OrchestrationV2SecretRequestStatus) =>
            orchestrator.dispatch({
              type: "secret_request.record",
              commandId: CommandId.make(`${key}-${secretStatus}`),
              threadId,
              runId: run.id,
              nodeId: run.rootNodeId!,
              turnItemId: TurnItemId.make(`${key}-card`),
              label: "Test credential",
              reason: "Read the report.",
              secretStatus,
            });
          yield* record("pending");
          if (status !== "pending") yield* record(status);
        }
        const now = yield* DateTime.now;
        const blocked = turn === "source" && path === "correction";
        yield* eventSink.commitCommand({
          commandId: CommandId.make(`${key}-finish`),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          events: [
            {
              id: EventId.make(`${key}-run`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: blocked ? "failed" : "completed", completedAt: now },
            },
            ...(blocked
              ? [
                  {
                    id: EventId.make(`${key}-failure`),
                    type: "turn-item.updated" as const,
                    threadId,
                    runId: run.id,
                    nodeId: run.rootNodeId!,
                    providerInstanceId: run.providerInstanceId,
                    occurredAt: now,
                    payload: makeProviderFailureTurnItem({
                      driver,
                      threadId,
                      runId: run.id,
                      nodeId: run.rootNodeId,
                      providerThreadId: ProviderThreadId.make(`${key}-thread`),
                      providerTurnId: ProviderTurnId.make(`${key}-turn`),
                      itemOrdinal: 100,
                      failure: {
                        code: "hook_blocked",
                        class: "unknown",
                        message: "Add the missing heading.",
                        retryable: false,
                      },
                      occurredAt: now,
                    }),
                  },
                ]
              : []),
          ],
          effects: [],
        });
        return run;
      });
      if (card === "older-declined") yield* runTurn("older", "declined");
      const source = yield* runTurn("source", card === "older-declined" ? "none" : card);
      const before = (yield* orchestrator.getThreadProjection(threadId)).runs.length;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "agent",
        creationSource: "server",
        commandId: CommandId.make(`${threadId}-auto`),
        threadId,
        messageId: MessageId.make(`${threadId}-auto`),
        text: "Continue the report.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        hookContinuationOfRunId: source.id,
        ...(path === "staged" ? { hookStageWorkspaceRoot: workspace } : {}),
      });
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(runs, before + (admits ? 1 : 0));
      if (admits) assert.equal(runs.at(-1)?.hookContinuationOfRunId, source.id);
    }),
  );

  it.effect("admits a hook continuation once and rejects stale replay after newer work", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("runtime-layer-hook-continuation");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("hook-create"),
        threadId,
        projectId: ProjectId.make("hook-project"),
        title: "Hook",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: "/tmp/hook-workspace",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("hook-user"),
        threadId,
        messageId: MessageId.make("hook-user"),
        text: "Build it",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const original = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      const now = yield* DateTime.now;
      yield* eventSink.commitCommand({
        commandId: CommandId.make("hook-complete"),
        threadId,
        commandType: "provider-runtime.reconcile",
        acceptedAt: now,
        events: [
          {
            id: EventId.make("hook-complete-event"),
            type: "run.updated",
            threadId,
            runId: original.id,
            occurredAt: now,
            payload: { ...original, status: "completed", completedAt: now },
          },
        ],
        effects: [],
      });
      const command = {
        type: "message.dispatch" as const,
        createdBy: "agent" as const,
        creationSource: "server" as const,
        commandId: CommandId.make("hook-auto"),
        threadId,
        messageId: MessageId.make("hook-auto"),
        text: "Continue",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" as const },
        hookContinuationOfRunId: original.id,
        hookStageWorkspaceRoot: "/tmp/hook-workspace",
      };
      yield* orchestrator.dispatch(command);
      yield* orchestrator.dispatch(command);
      const admitted = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(admitted.runs, 2);
      assert.equal(admitted.runs[1]?.hookContinuationOfRunId, original.id);
      assert.equal(admitted.runs[1]?.hookStageOriginRunId, original.id);
      assert.equal(admitted.runs[1]?.hookStageWorkspaceRoot, "/tmp/hook-workspace");
      yield* orchestrator.dispatch({
        ...command,
        commandId: CommandId.make("hook-stale"),
        messageId: MessageId.make("hook-stale"),
      });
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 2);
    }),
  );

  it.effect("pauses generic hook continuation and holds staged turns at the context limit", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      for (const { name, usedTokens, matchingNativeId, staged, notice } of [
        { name: "below", usedTokens: 249_999, matchingNativeId: true, staged: true, notice: null },
        {
          name: "at-limit",
          usedTokens: 250_000,
          matchingNativeId: true,
          staged: true,
          notice: "250,000",
        },
        { name: "stale", usedTokens: 300_000, matchingNativeId: false, staged: true, notice: null },
        {
          name: "generic",
          usedTokens: 1_000,
          matchingNativeId: true,
          staged: false,
          notice: "Continue explicitly",
        },
      ]) {
        const key = `hook-context-${name}`;
        const threadId = ThreadId.make(key);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${key}-create`),
          threadId,
          projectId: ProjectId.make(`${key}-project`),
          title: "Hook context",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: "fixture",
          worktreePath: "/tmp/hook-context",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${key}-user`),
          threadId,
          messageId: MessageId.make(`${key}-user`),
          text: "Build it",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const projection = yield* orchestrator.getThreadProjection(threadId);
        const source = projection.runs[0]!;
        const attempt = projection.attempts.find((value) => value.id === source.activeAttemptId)!;
        const provider = projection.providerThreads.find(
          (value) => value.id === source.providerThreadId,
        )!;
        const nativeId = `${key}-native`;
        const turnId = ProviderTurnId.make(`${key}-turn`);
        const detachedCommand = {
          id: TurnItemId.make(`${key}-detached-command`),
          threadId,
          runId: source.id,
          nodeId: attempt.rootNodeId,
          providerThreadId: provider.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 9000,
          type: "command_execution" as const,
          title: "Fixture detached command",
          input: "Synthetic command that waits for completion",
          status: "running" as const,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
        };
        const child =
          name === "at-limit"
            ? yield* Effect.acquireRelease(
                Effect.sync(() =>
                  NodeChildProcess.spawn(
                    process.execPath,
                    [
                      "-e",
                      "process.stdin.resume(); process.stdin.once('end', () => console.log('detached result'));",
                    ],
                    { detached: true, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
                  ),
                ),
                (child) =>
                  Effect.sync(() => {
                    if (child.exitCode === null && child.signalCode === null) child.kill();
                  }),
              )
            : undefined;
        const childResult =
          child === undefined
            ? undefined
            : new Promise<{ code: number | null; output: string }>((resolve) => {
                let output = "";
                child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
                  output += chunk;
                });
                child.once("error", () => resolve({ code: null, output }));
                child.once("close", (code) => resolve({ code, output }));
              });
        yield* eventSink.commitCommand({
          commandId: CommandId.make(`${key}-complete`),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          events: [
            ...(child === undefined
              ? []
              : [
                  {
                    id: EventId.make(`${key}-detached-start`),
                    type: "turn-item.updated" as const,
                    threadId,
                    runId: source.id,
                    occurredAt: now,
                    payload: detachedCommand,
                  },
                ]),
            {
              id: EventId.make(`${key}-provider`),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: {
                ...provider,
                nativeThreadRef: { driver, nativeId, strength: "strong" },
                status: "idle",
              },
            },
            {
              id: EventId.make(`${key}-attempt`),
              type: "run-attempt.updated",
              threadId,
              runId: source.id,
              occurredAt: now,
              payload: {
                ...attempt,
                nativeThreadId: matchingNativeId ? nativeId : "previous-native",
                providerTurnId: turnId,
                status: "completed",
                completedAt: now,
              },
            },
            {
              id: EventId.make(`${key}-turn-event`),
              type: "provider-turn.updated",
              threadId,
              runId: source.id,
              occurredAt: now,
              payload: {
                id: turnId,
                providerThreadId: provider.id,
                nodeId: attempt.rootNodeId,
                runAttemptId: attempt.id,
                nativeTurnRef: null,
                ordinal: 1,
                status: "completed",
                startedAt: now,
                completedAt: now,
                tokenUsage: { usedTokens, updatedAt: DateTime.formatIso(now) },
              },
            },
            {
              id: EventId.make(`${key}-run`),
              type: "run.updated",
              threadId,
              runId: source.id,
              occurredAt: now,
              payload: { ...source, status: "completed", completedAt: now },
            },
          ],
          effects: [],
        });
        const command = {
          type: "message.dispatch" as const,
          createdBy: "agent" as const,
          creationSource: "server" as const,
          commandId: CommandId.make(`${key}-continue`),
          threadId,
          messageId: MessageId.make(`${key}-continue`),
          text: "Continue",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" as const },
          hookContinuationOfRunId: source.id,
          ...(staged ? { hookStageWorkspaceRoot: "/tmp/hook-context" } : {}),
        };
        yield* orchestrator.dispatch(command);
        yield* orchestrator.dispatch(command);
        const result = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(result.runs, notice === null ? 2 : 1, name);
        const notices = result.turnItems.filter((item) => item.type === "system_notice");
        assert.lengthOf(notices, notice === null ? 0 : 1, name);
        if (notice !== null) {
          assert.equal(notices[0]?.title, "Automatic continuation paused");
          assert.include(notices[0]?.message, notice);
        }
        if (child !== undefined && childResult !== undefined) {
          const handoff = {
            goal: "Resume after the detached fixture finishes",
            decisions: [],
            state: { branch: "fixture", commits: [], verified: [] },
            deadEnds: [],
            next: "Read the saved fixture result",
            pointers: [],
            contextLimitWork: { capRunId: source.id, results: [] },
          };
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          const held = yield* CoreHandoff.submitHandoff(threadId, handoff).pipe(Effect.flip);
          assert.include(held.message, "still active");
          assert.isNull(child.exitCode);
          assert.isTrue(Option.isNone(yield* outbox.get(CoreHandoff.handoffId(threadId))));
          child.stdin.end();
          const collected = yield* Effect.promise(() => childResult);
          assert.deepEqual(collected, { code: 0, output: "detached result\n" });
          const completedAt = yield* DateTime.now;
          yield* eventSink.commitCommand({
            commandId: CommandId.make(`${key}-collect-result`),
            threadId,
            commandType: "provider-runtime.reconcile",
            acceptedAt: completedAt,
            events: [
              {
                id: EventId.make(`${key}-detached-completed`),
                type: "turn-item.updated",
                threadId,
                runId: source.id,
                occurredAt: completedAt,
                payload: {
                  ...detachedCommand,
                  status: "completed",
                  output: collected.output,
                  exitCode: 0,
                  completedAt,
                  updatedAt: completedAt,
                },
              },
            ],
            effects: [],
          });
          const missing = yield* CoreHandoff.submitHandoff(threadId, handoff).pipe(Effect.flip);
          assert.include(missing.message, "Include the saved result");
          const result = {
            commandItemId: detachedCommand.id,
            outcome: collected.output.trim(),
            evidence: "Captured output on the source command timeline",
          };
          const accepted = yield* CoreHandoff.submitHandoff(threadId, {
            ...handoff,
            contextLimitWork: { ...handoff.contextLimitWork, results: [result] },
          });
          assert.isTrue(accepted.sourceRetained);
          assert.equal(accepted.status, "awaiting_transfer");
          const parked = Option.getOrThrow(yield* outbox.get(CoreHandoff.handoffId(threadId)));
          assert(parked.request.type === "thread.handoff");
          assert.deepEqual(parked.request.handoff.contextLimitWork?.results, [result]);
        }
      }
    }),
  );

  it.effect("admits an automatic correction after a turn-end hook blocks a report", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("runtime-layer-hook-correction");
      const projectId = ProjectId.make("runtime-layer-hook-correction-project");
      const now = yield* DateTime.now;
      yield* seedProject({
        projectId,
        title: "Hook correction",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("hook-correction-create"),
        threadId,
        projectId,
        title: "Hook correction",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("hook-correction-user"),
        threadId,
        messageId: MessageId.make("hook-correction-user"),
        text: "Write the requested report.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const source = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      const providerThreadId = ProviderThreadId.make("hook-correction-provider-thread");
      const providerTurnId = ProviderTurnId.make("hook-correction-provider-turn");
      yield* eventSink.commitCommand({
        commandId: CommandId.make("hook-correction-failed"),
        threadId,
        commandType: "provider-runtime.reconcile",
        acceptedAt: now,
        events: [
          {
            id: EventId.make("hook-correction-failed-run"),
            type: "run.updated",
            threadId,
            runId: source.id,
            occurredAt: now,
            payload: { ...source, status: "failed", completedAt: now },
          },
          {
            id: EventId.make("hook-correction-failure-item"),
            type: "turn-item.updated",
            threadId,
            runId: source.id,
            nodeId: source.rootNodeId!,
            providerInstanceId: source.providerInstanceId,
            occurredAt: now,
            payload: makeProviderFailureTurnItem({
              driver,
              threadId,
              runId: source.id,
              nodeId: source.rootNodeId,
              providerThreadId,
              providerTurnId,
              itemOrdinal: 100,
              failure: {
                code: "hook_blocked",
                class: "unknown",
                message: "Use both headings and add the missing correction.",
                retryable: false,
              },
              occurredAt: now,
            }),
          },
        ],
        effects: [],
      });
      const continuation = {
        type: "message.dispatch" as const,
        createdBy: "agent" as const,
        creationSource: "server" as const,
        commandId: CommandId.make("hook-correction-steer"),
        threadId,
        messageId: MessageId.make("hook-correction-steer"),
        text: "Correct the report: Use both headings and add the missing correction.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" as const },
        hookContinuationOfRunId: source.id,
      };

      yield* orchestrator.dispatch(continuation);

      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(projection.runs, 2);
      assert.equal(projection.runs[1]?.hookContinuationOfRunId, source.id);
    }),
  );

  it.effect("admits a hook correction while another run waits in a held queue", () =>
    Effect.gen(function* () {
      const { orchestrator, threadId, source, correction, heldNotice } =
        yield* hookBlockedSource("held-queue");
      yield* heldNotice;
      const held = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
        (run) => run.status === "queued",
      );
      assert.equal(held?.queueHeld, true);

      yield* orchestrator.dispatch(correction);

      const projection = yield* orchestrator.getThreadProjection(threadId);
      const continuation = projection.runs.find((run) => run.hookContinuationOfRunId === source.id);
      assert.isDefined(continuation);
      assert.notEqual(continuation?.queueHeld, true);
      assert.equal(
        projection.runs.find((run) => run.id === held?.id)?.queueHeld,
        true,
        "the held notice stays held behind the correction",
      );
    }),
  );
});

it.layer(layerTest)("OrchestrationV2LayerLive lifecycle", (it) => {
  it.effect("deleting a thread deletes nested and archived subagent threads", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const parentId = ThreadId.make("runtime-delete-nested-parent");
      const childId = ThreadId.make("runtime-delete-nested-child");
      const grandchildId = ThreadId.make("runtime-delete-nested-grandchild");
      const otherId = ThreadId.make("runtime-delete-nested-other");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-delete-nested-create"),
        createdBy: "user",
        creationSource: "web",
        threadId: parentId,
        projectId: ProjectId.make("runtime-delete-nested-project"),
        title: "Parent",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const parent = (yield* orchestrator.getThreadProjection(parentId)).thread;
      const subagentOf = (id: ThreadId, parentThreadId: ThreadId, archived: boolean) => ({
        id: EventId.make(`runtime-delete-nested-${id}-created`),
        type: "thread.created" as const,
        threadId: id,
        occurredAt: now,
        payload: {
          ...parent,
          id,
          creationSource: "provider" as const,
          archivedAt: archived ? now : null,
          lineage: {
            parentThreadId,
            rootThreadId: parentId,
            relationshipToParent: "subagent" as const,
          },
        },
      });
      yield* eventSink.write({
        events: [
          subagentOf(childId, parentId, true),
          subagentOf(grandchildId, childId, false),
          // A sibling's subagent in the same family stays.
          subagentOf(otherId, ThreadId.make("runtime-delete-nested-sibling"), false),
        ],
      });

      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("runtime-delete-nested-delete"),
        threadId: parentId,
      });

      assert.isNotNull((yield* orchestrator.getThreadProjection(childId)).thread.deletedAt);
      assert.isNotNull((yield* orchestrator.getThreadProjection(grandchildId)).thread.deletedAt);
      assert.isNull((yield* orchestrator.getThreadProjection(otherId)).thread.deletedAt);
    }),
  );

  it.effect("applies lifecycle commands idempotently and emits archive/removal shell deltas", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-layer-lifecycle-thread");
      const projectId = ProjectId.make("runtime-layer-lifecycle-project");
      const project = {
        projectId,
        title: "Lifecycle project",
        workspaceRoot: "/workspace/project",
        defaultModelSelection: null,
        createdAt: "2026-09-07T00:00:00.000Z",
      } as const;
      yield* seedProject(project);
      const create = {
        type: "thread.create" as const,
        createdBy: "user" as const,
        creationSource: "web" as const,
        commandId: CommandId.make("runtime-layer-lifecycle-create"),
        threadId,
        projectId,
        title: "Lifecycle thread",
        modelSelection,
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        branch: null,
        worktreePath: null,
      };

      const firstCreate = yield* orchestrator.dispatch(create);
      const retriedCreate = yield* orchestrator.dispatch(create);
      assert.equal(retriedCreate.sequence, firstCreate.sequence);
      assert.lengthOf(retriedCreate.storedEvents, 1);

      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("runtime-layer-lifecycle-metadata"),
        threadId,
        title: "Renamed lifecycle thread",
        branch: "feature/v2",
        worktreePath: "/tmp/t3-v2-worktree",
      });
      const staleWorkspaceUpdate = yield* orchestrator
        .dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("runtime-layer-lifecycle-stale-workspace"),
          threadId,
          branch: "feature/stale",
          worktreePath: "/tmp/stale-worktree",
          expectedWorktreePath: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleWorkspaceUpdate, Orchestrator.OrchestratorDispatchError);
      const projectionAfterStaleWorkspaceUpdate = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projectionAfterStaleWorkspaceUpdate.thread.branch, "feature/v2");
      assert.equal(projectionAfterStaleWorkspaceUpdate.thread.worktreePath, "/tmp/t3-v2-worktree");
      const pullRequestSnapshot = yield* orchestrator.getShellSnapshot();
      const pullRequest = {
        projectId,
        repository: "owner/repository",
        number: 24,
        url: "https://github.com/owner/repository/pull/24",
      };
      yield* moveProject(projectId, "/workspace/moved", "2026-09-07T00:01:00.000Z");
      const staleProjectWorkspace = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale-project-workspace"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/t3-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: null,
          },
          branchPullRequest: pullRequest,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleProjectWorkspace, Orchestrator.OrchestratorDispatchError);
      yield* moveProject(projectId, project.workspaceRoot, "2026-09-07T00:02:00.000Z");
      // An unrelated thread event during discovery must not drop the branch pull request.
      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("runtime-layer-lifecycle-visit-during-pr-sync"),
        threadId,
        visitedAt: "2026-09-07T00:02:30.000Z",
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.sync",
        commandId: CommandId.make("runtime-layer-lifecycle-pr-sync"),
        threadId,
        projectId,
        snapshotSequence: pullRequestSnapshot.snapshotSequence,
        expected: {
          workspaceRoot: "/workspace/project",
          branch: "feature/v2",
          worktreePath: "/tmp/t3-v2-worktree",
          linkedPullRequest: null,
          branchPullRequest: null,
        },
        branchPullRequest: pullRequest,
      });
      assert.deepEqual(
        (yield* orchestrator.getThreadProjection(threadId)).thread.branchPullRequest,
        pullRequest,
      );
      const stalePullRequestSync = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/t3-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: null,
          },
          branchPullRequest: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(stalePullRequestSync, Orchestrator.OrchestratorDispatchError);
      const staleLinkedPullRequestReplacement = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale-replacement"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/t3-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: pullRequest,
          },
          branchPullRequest: pullRequest,
          linkedPullRequest: pullRequest,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleLinkedPullRequestReplacement, Orchestrator.OrchestratorDispatchError);
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("runtime-layer-lifecycle-runtime"),
        threadId,
        runtimeMode: "approval-required",
      });
      yield* orchestrator.dispatch({
        type: "thread.interaction-mode.set",
        commandId: CommandId.make("runtime-layer-lifecycle-interaction"),
        threadId,
        interactionMode: "plan",
      });
      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: CommandId.make("runtime-layer-lifecycle-model"),
        threadId,
        modelSelection: { ...modelSelection, model: "gpt-5.5" },
      });
      yield* orchestrator.dispatch({
        type: "thread.active.reorder",
        commandId: CommandId.make("runtime-layer-lifecycle-active-order"),
        threadId,
        orderKey: "a0",
      });
      assert.equal((yield* orchestrator.getThreadProjection(threadId)).thread.activeOrderKey, "a0");

      const shellOf = (shell: Pick<OrchestrationV2ShellSnapshot, "threads">) =>
        shell.threads.find((thread) => thread.id === threadId)!;
      const untaggedShell = shellOf(yield* orchestrator.getShellSnapshot());
      assert.deepEqual(untaggedShell.activeOrderAt, yield* DateTime.now);
      yield* TestClock.adjust("1 minute");
      for (const [step, tag, tagged, expected] of [
        ["add", "demo", true, ["demo"]],
        ["retry", "demo", true, ["demo"]],
        ["add-other", "private", true, ["demo", "private"]],
        ["remove", "demo", false, ["private"]],
        ["remove-last", "private", false, []],
      ] as const) {
        yield* orchestrator.dispatch({
          type: "thread.tag.set",
          commandId: CommandId.make(`runtime-layer-lifecycle-tag-${step}`),
          threadId,
          tag,
          tagged,
        });
        assert.deepEqual(
          shellOf(yield* orchestrator.getShellSnapshot()).tags ?? [],
          expected,
          step,
        );
      }
      const taggedShell = shellOf(yield* orchestrator.getShellSnapshot());
      // Tags are not activity, so the thread keeps its place in thread lists.
      assert.equal(
        DateTime.toEpochMillis(taggedShell.updatedAt),
        DateTime.toEpochMillis(untaggedShell.updatedAt),
      );

      const group = { id: "handoff", name: "Remote work" };
      const setGroup = (commandId: string, expectedGroup: typeof group | null = null) =>
        orchestrator.dispatch({
          type: "thread.group.set",
          commandId: CommandId.make(commandId),
          threadId,
          group,
          expectedGroup,
        });
      // Clients hide groups while the Labs setting is off. One that still writes is refused.
      assert.instanceOf(
        yield* setGroup("lifecycle-group-off").pipe(Effect.flip),
        Orchestrator.OrchestratorDispatchError,
      );
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* settings.updateSettings({ threadGroupsEnabled: true });
      yield* setGroup("lifecycle-group");
      // The group the thread already has is accepted and changes nothing. Its retry replays.
      const sequence = (yield* orchestrator.getShellSnapshot()).snapshotSequence;
      assert.isUndefined((yield* setGroup("lifecycle-same-group", group)).replayed);
      assert.isTrue((yield* setGroup("lifecycle-same-group", group)).replayed);
      assert.equal((yield* orchestrator.getShellSnapshot()).snapshotSequence, sequence);
      const staleEdit = yield* orchestrator
        .dispatch({
          type: "thread.group.set",
          commandId: CommandId.make("lifecycle-stale-group"),
          threadId,
          group: { id: "other", name: "Review" },
          expectedGroup: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleEdit, Orchestrator.OrchestratorDispatchError);
      // A new icon is a change, and a client that predates icons still passes the membership check.
      const iconGroup = {
        ...group,
        icon: { kind: "lucide" as const, name: "rocket", color: "violet" as const },
      };
      yield* orchestrator.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make("lifecycle-group-icon"),
        threadId,
        group: iconGroup,
        expectedGroup: group,
      });
      assert.deepEqual(shellOf(yield* orchestrator.getShellSnapshot()).group, iconGroup);
      const longMonogram = yield* orchestrator
        .dispatch({
          type: "thread.group.set",
          commandId: CommandId.make("lifecycle-group-long-monogram"),
          threadId,
          group: { ...group, icon: { kind: "monogram", text: "ABC", color: "violet" } },
        })
        .pipe(Effect.flip);
      assert.instanceOf(longMonogram, Orchestrator.OrchestratorDispatchError);
      yield* setGroup("lifecycle-group-no-icon", group);
      const groupedShell = shellOf(yield* orchestrator.getShellSnapshot());
      assert.deepEqual(groupedShell.group, group);
      assert.equal(
        DateTime.toEpochMillis(groupedShell.updatedAt),
        DateTime.toEpochMillis(taggedShell.updatedAt),
      );
      // A new thread starts in the group its create names, and ungrouped while the setting is off.
      const createdGroup = (id: string) =>
        orchestrator
          .dispatch({
            ...create,
            commandId: CommandId.make(`${id}-create`),
            threadId: ThreadId.make(id),
            group,
          })
          .pipe(
            Effect.andThen(orchestrator.getThreadProjection(ThreadId.make(id))),
            Effect.map((projection) => projection.thread.group ?? null),
          );
      assert.deepEqual(yield* createdGroup("lifecycle-grouped-create"), group);
      // A thread that joins a group whose threads all sleep sleeps until the latest wake.
      const sleepers = { id: "sleepers", name: "Sleeping" };
      for (const day of ["20", "25", "22"]) {
        const id = ThreadId.make(`lifecycle-sleeper-${day}`);
        yield* orchestrator.dispatch({
          ...create,
          commandId: CommandId.make(`${id}-c`),
          threadId: id,
          group: sleepers,
        });
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`${id}-s`),
          threadId: id,
          snoozedUntil: `2099-07-${day}T09:00:00.000Z`,
        });
      }
      // A subagent saved while subagents still inherited their parent's group never wakes it.
      const sleeperParent = (yield* orchestrator.getThreadProjection(
        ThreadId.make("lifecycle-sleeper-20"),
      )).thread;
      const subagentId = ThreadId.make("lifecycle-sleeper-subagent");
      const subagentRunId = RunId.make("lifecycle-sleeper-subagent-run");
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("lifecycle-sleeper-subagent-created"),
            type: "thread.created",
            threadId: subagentId,
            occurredAt: yield* DateTime.now,
            payload: {
              ...sleeperParent,
              id: subagentId,
              snoozedUntil: null,
              snoozedAt: null,
              lineage: {
                parentThreadId: sleeperParent.id,
                rootThreadId: sleeperParent.id,
                relationshipToParent: "subagent",
              },
            },
          },
          {
            id: EventId.make("lifecycle-sleeper-subagent-run"),
            type: "run.created",
            threadId: subagentId,
            runId: subagentRunId,
            occurredAt: yield* DateTime.now,
            payload: {
              id: subagentRunId,
              threadId: subagentId,
              ordinal: 1,
              providerInstanceId: modelSelection.instanceId,
              modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make("lifecycle-sleeper-subagent-message"),
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              requestedAt: yield* DateTime.now,
              startedAt: yield* DateTime.now,
              completedAt: yield* DateTime.now,
              checkpointId: null,
              contextHandoffId: null,
            },
          },
        ],
      });
      // Nor does a fork of it join that stale group.
      const subagentForkId = ThreadId.make("lifecycle-sleeper-subagent-fork");
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("lifecycle-sleeper-subagent-fork"),
        sourceThreadId: subagentId,
        targetThreadId: subagentForkId,
        sourcePoint: { type: "run", runId: subagentRunId },
        createdBy: "user",
        creationSource: "web",
      });
      assert.isNull((yield* orchestrator.getThreadProjection(subagentForkId)).thread.group ?? null);
      const joinerId = ThreadId.make("lifecycle-joiner");
      yield* orchestrator.dispatch({
        ...create,
        commandId: CommandId.make("lifecycle-joiner-c"),
        threadId: joinerId,
      });
      yield* orchestrator.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make("lifecycle-joiner-g"),
        threadId: joinerId,
        group: sleepers,
      });
      const joiner = (yield* orchestrator.getThreadProjection(joinerId)).thread;
      assert.equal(DateTime.formatIso(joiner.snoozedUntil!), "2099-07-25T09:00:00.000Z");
      yield* settings.updateSettings({ threadGroupsEnabled: false });
      assert.isNull(yield* createdGroup("lifecycle-ungrouped-create"));

      const preAutoProjection = yield* orchestrator.getThreadProjection(threadId);
      const staleAutoSettle = yield* orchestrator
        .dispatch({
          type: "thread.auto-settle",
          commandId: CommandId.make("runtime-layer-lifecycle-auto-settle-stale"),
          threadId,
          snapshotAt: DateTime.makeUnsafe(
            DateTime.toEpochMillis(preAutoProjection.thread.updatedAt) - 1,
          ),
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleAutoSettle, Orchestrator.OrchestratorDispatchError);
      yield* orchestrator.dispatch({
        type: "thread.auto-settle",
        commandId: CommandId.make("runtime-layer-lifecycle-auto-settle"),
        threadId,
        snapshotAt: preAutoProjection.thread.updatedAt,
      });
      const autoSettledProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(autoSettledProjection.thread.settledOverride, "settled");
      assert.isNull(autoSettledProjection.thread.activeOrderKey);
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("runtime-layer-lifecycle-auto-unsettle"),
        threadId,
        reason: "user",
      });
      const postUnsettleProjection = yield* orchestrator.getThreadProjection(threadId);
      const overriddenAutoSettle = yield* orchestrator
        .dispatch({
          type: "thread.auto-settle",
          commandId: CommandId.make("runtime-layer-lifecycle-auto-settle-overridden"),
          threadId,
          snapshotAt: postUnsettleProjection.thread.updatedAt,
        })
        .pipe(Effect.flip);
      assert.instanceOf(overriddenAutoSettle, Orchestrator.OrchestratorDispatchError);

      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("snooze-reopened-group-member"),
        threadId,
        snoozedUntil: "2099-07-25T09:00:00.000Z",
      });
      const [thread] = yield* (yield* ProjectionStore.ProjectionStoreV2).getSettlementCandidates(
        threadId,
      );
      assert.isDefined(thread);
      const mergedAt = yield* DateTime.now;
      const settledAt = resolveAutoSettlementAt({
        thread,
        pullRequest: { state: "merged", mergedAt: DateTime.formatIso(mergedAt) },
        nowMs: DateTime.toEpochMillis(mergedAt),
        autoSettleOnMerge: true,
        autoSettleAfterDays: null,
      });
      assert.isNotNull(settledAt);
      yield* orchestrator.dispatch({
        type: "thread.auto-settle",
        commandId: CommandId.make("runtime-layer-lifecycle-settle"),
        threadId,
        snapshotAt: thread.updatedAt,
        settledAt,
      });
      const settledProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(settledProjection.thread.settledOverride, "settled");
      assert.isNull(settledProjection.thread.snoozedUntil);
      assert.isNotNull(settledProjection.thread.settledAt);

      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("runtime-layer-lifecycle-unsettle"),
        threadId,
        reason: "user",
      });
      const activeProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(activeProjection.thread.settledOverride, "active");
      assert.isNull(activeProjection.thread.settledAt);
      assert.isNotNull(activeProjection.thread.unsettledAt);
      const activeShell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      );
      assert.deepEqual(activeShell?.unsettledAt, activeProjection.thread.unsettledAt);

      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("runtime-layer-lifecycle-resettle"),
        threadId,
      });
      yield* orchestrator.dispatch({
        type: "thread.pin",
        commandId: CommandId.make("runtime-layer-lifecycle-pin-settled"),
        threadId,
      });
      const pinnedProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(pinnedProjection.thread.settledOverride, "active");
      assert.isNotNull(pinnedProjection.thread.unsettledAt);

      const archive = yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("runtime-layer-lifecycle-archive"),
        threadId,
      });
      const archivedShell = yield* orchestrator.getShellSnapshot();
      assert.notInclude(
        archivedShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.include(
        archivedShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      const activeOnlyShell = yield* orchestrator.getShellSnapshot({ location: "active" });
      assert.notInclude(
        activeOnlyShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.lengthOf(activeOnlyShell.archivedThreads, 0);
      const archiveOnlyShell = yield* orchestrator.getShellSnapshot({ location: "archive" });
      assert.lengthOf(archiveOnlyShell.threads, 0);
      assert.include(
        archiveOnlyShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      assert.deepEqual(
        shellStreamItemFromThreadShell({
          stored: archive.storedEvents[0]!,
          shell: yield* orchestrator.getThreadShell(threadId),
        }),
        {
          kind: "thread.removed",
          sequence: archive.sequence,
          location: "active",
          threadId,
        },
      );

      const remove = yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("runtime-layer-lifecycle-delete"),
        threadId,
      });
      const deletedShell = yield* orchestrator.getShellSnapshot();
      assert.notInclude(
        deletedShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.notInclude(
        deletedShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      assert.deepEqual(
        shellStreamItemFromThreadShell({
          stored: remove.storedEvents[0]!,
          shell: yield* orchestrator.getThreadShell(threadId),
        }),
        {
          kind: "thread.removed",
          sequence: remove.sequence,
          location: "active",
          threadId,
          deleted: true,
        },
      );

      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.thread.title, "Renamed lifecycle thread");
      assert.equal(projection.thread.branch, "feature/v2");
      assert.equal(projection.thread.worktreePath, "/tmp/t3-v2-worktree");
      assert.equal(projection.thread.runtimeMode, "approval-required");
      assert.equal(projection.thread.interactionMode, "plan");
      assert.equal(projection.thread.modelSelection.model, "gpt-5.5");
      assert.isNotNull(projection.thread.archivedAt);
      assert.isNotNull(projection.thread.deletedAt);
    }),
  );

  it.effect.each([
    ["completed", "shell", false],
    ["cancelled", "shell", false],
    ["completed", "watchdog-monitor", false],
    ["failed", "awaited-monitor", false],
    ["completed", "awaited-monitor", true],
  ] as const)(
    "admits a restart continuation of a %s run that lost a %s: %s",
    ([status, kind, admitted]) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`runtime-layer-restart-${status}-${kind}-source`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`restart-${status}-${kind}-create`),
          threadId,
          projectId: ProjectId.make("restart-project"),
          title: "Restart",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: "/tmp/runtime-layer-restart-failed",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`restart-${status}-${kind}-user-message`),
          threadId,
          messageId: MessageId.make(`restart-${status}-${kind}-user-message`),
          text: "Original work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const original = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        const now = yield* DateTime.now;
        yield* eventSink.commitCommand({
          commandId: CommandId.make(`restart-${status}-${kind}-reconcile`),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          events: [
            {
              id: EventId.make(`restart-${status}-${kind}-run`),
              type: "run.updated",
              threadId,
              runId: original.id,
              occurredAt: now,
              payload: { ...original, status, completedAt: now },
            },
            {
              id: EventId.make(`restart-${status}-${kind}-work`),
              type: "run.background-work-cancelled",
              threadId,
              runId: original.id,
              occurredAt: now,
              payload: {
                runId: original.id,
                restartCancelledBackgroundWork: [
                  kind === "shell"
                    ? { kind, label: "sleep 25" }
                    : {
                        kind: "monitor",
                        label: "sleep 25",
                        ...(kind === "awaited-monitor" ? { awaited: true as const } : {}),
                      },
                ],
              },
            },
          ],
          effects: [],
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "server",
          commandId: CommandId.make(`restart-${status}-${kind}-continuation`),
          threadId,
          messageId: MessageId.make(`restart-${status}-${kind}-continuation`),
          text: "Note: the T3 server restarted.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          restartContinuationOfRunId: original.id,
        });
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runs[0]?.status, status);
        assert.deepEqual(
          projection.runs.slice(1).map((run) => run.restartContinuationOfRunId),
          admitted ? [original.id] : [],
        );
      }),
  );

  it.effect.each(["settle", "archive"] as const)(
    "applies an agent's %s of its own thread once the turn completes",
    (action) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadManagement = yield* ThreadManagementService.ThreadManagementService;
        const projectId = ProjectId.make(`runtime-layer-${action}-after-run-project`);
        const threadId = ThreadId.make(`runtime-layer-${action}-after-run-thread`);

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-create`),
          threadId,
          projectId,
          title: "Organize after run",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: "/tmp/runtime-layer-after-run",
        });
        const sideChatId = ThreadId.make(`runtime-layer-${action}-after-run-side-chat`);
        yield* orchestrator.dispatch({
          type: "thread.fork",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-side-chat`),
          sourceThreadId: threadId,
          targetThreadId: sideChatId,
          sourcePoint: { type: "latest_stable" },
          sideChat: true,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-message`),
          threadId,
          messageId: MessageId.make(`runtime-layer-${action}-after-run-message`),
          text: `Fix it and then ${action} this thread.`,
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0];
        if (run === undefined) return yield* Effect.die(new Error("Run missing."));

        const applied = yield* orchestrator
          .streamStoredEventsFrom({
            threadId,
            afterSequence: 0,
            eventType: action === "archive" ? "thread.archived" : "thread.settled",
          })
          .pipe(Stream.runHead, Effect.forkChild);
        const result = yield* threadManagement.closeThread({
          action,
          threadId,
          commandId: CommandId.make(`runtime-layer-${action}-after-run-request`),
          byOwnAgent: true,
        });
        assert.deepEqual(
          result,
          action === "archive" ? { archivesWhenTurnEnds: true } : { settlesWhenTurnEnds: true },
        );
        const during = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.isNull(during.settledOverride);
        assert.isNull(during.archivedAt);
        const now = yield* DateTime.now;
        yield* eventSink.write({
          commandId: CommandId.make(`runtime-layer-${action}-after-run-completed`),
          events: [
            {
              id: EventId.make(`runtime-layer-${action}-after-run-completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
        yield* Fiber.join(applied);

        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runs[0]?.status, "completed");
        const sideChat = (yield* orchestrator.getThreadProjection(sideChatId)).thread;
        if (action === "archive") {
          assert.isNotNull(projection.thread.archivedAt);
          assert.isNotNull(sideChat.archivedAt);
        } else {
          assert.equal(projection.thread.settledOverride, "settled");
          assert.isNull(sideChat.archivedAt);
        }
      }),
  );

  it.effect(
    "applies an agent's settle of its own thread after a queued message was cancelled",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadManagement = yield* ThreadManagementService.ThreadManagementService;
        const threadId = ThreadId.make("runtime-layer-settle-after-queue-cancel");
        const thread = yield* queueTestThread(threadId);
        yield* thread.send("finish", "user", true);
        yield* thread.send("dropped", "user", false);
        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`${threadId}:cancel`),
          threadId,
          runId: (yield* thread.runFor("dropped")).id,
        });
        const { projectId } = (yield* orchestrator.getThreadProjection(threadId)).thread;
        // closeThread runs this in the background; joining it here ends the test on a dropped request.
        const close = yield* threadManagement
          .closeAfterRun({
            action: "settle",
            projectId,
            threadId,
            runId: (yield* thread.runFor("finish")).id,
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* thread.end("finish", "completed");
        yield* Fiber.join(close);

        const settled = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.equal(settled.settledOverride, "settled");
      }),
  );

  it.effect("archives an agent's own thread when Stop ends its last subagent", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("archive-after-stop");
      const run = makeRun(threadId, RunId.make("archive-after-stop"), now, { status: "running" });
      const item = makeTurnItem(threadId, TurnItemId.make("archive-after-stop"), now, {
        type: "subagent",
        runId: run.id,
        status: "running",
        subagentId: NodeId.make("archive-after-stop"),
        origin: "provider_native",
        driver,
        providerInstanceId: run.providerInstanceId,
        childThreadId: null,
        prompt: "Review the change.",
        result: null,
      });
      yield* eventSink.write({
        events: [
          threadCreatedEvent("archive-thread", makeThread(threadId, now)),
          runEvent("archive-run", "run.created", run),
          turnItemUpdatedEvent("archive-subagent", item),
        ],
      });

      const attempted = yield* Deferred.make<void>();
      const close = orchestrator.closeThreadIfUnchanged;
      using _close = vi
        .spyOn(orchestrator, "closeThreadIfUnchanged")
        .mockImplementationOnce((input) =>
          close(input).pipe(Effect.ensuring(Deferred.succeed(attempted, undefined))),
        );
      const result = yield* threadManagement.closeThread({
        action: "archive",
        threadId,
        commandId: CommandId.make("archive-after-stop"),
        byOwnAgent: true,
      });
      assert.deepEqual(result, { archivesWhenTurnEnds: true });
      yield* eventSink.write({
        events: [
          runEvent("archive-completed", "run.updated", {
            ...run,
            status: "completed",
            completedAt: now,
          }),
        ],
      });
      yield* Deferred.await(attempted);
      assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);

      yield* eventSink.write({
        events: [
          turnItemUpdatedEvent(
            "archive-stop-request",
            makeTurnItem(threadId, TurnItemId.make("archive-stop-request"), now, {
              type: "run_interrupt_request",
              runId: run.id,
              message: "Stopped by user",
            }),
          ),
          turnItemUpdatedEvent("archive-stop", {
            ...item,
            status: "interrupted",
            completedAt: now,
          }),
        ],
      });
      yield* orchestrator
        .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "thread.archived" })
        .pipe(Stream.runHead);
      assert.isNotNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);
    }),
  );

  it.effect.each([
    "queued follow-up",
    "unread message",
    "undelivered subagent result",
    "background work",
  ] as const)("holds an agent's archive of its own thread for a %s", (work) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const key = `runtime-layer-archive-holds-${work.replaceAll(" ", "-")}`;
      const threadId = ThreadId.make(key);
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-create`),
        threadId,
        projectId: ProjectId.make(`${key}-project`),
        title: "Archive holds",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: "/tmp/runtime-layer-archive-holds",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-message`),
        threadId,
        messageId: MessageId.make(`${key}-message`),
        text: "Archive this thread.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      const requestedAt = yield* DateTime.now;
      const requestedSequence = yield* orchestrator.getThreadEventSequence(threadId);
      const writeState = (step: string, busy: boolean) =>
        eventSink.write({
          events: [
            {
              id: EventId.make(`${key}-item-${step}`),
              type: "turn-item.updated",
              threadId,
              runId: run.id,
              occurredAt: requestedAt,
              payload: {
                ...(work === "unread message"
                  ? {
                      type: "user_message" as const,
                      createdBy: "user" as const,
                      creationSource: "web" as const,
                      messageId: MessageId.make(`${key}-steer`),
                      inputIntent: "steer" as const,
                      text: "One more thing.",
                      attachments: [],
                      status: busy ? ("pending" as const) : ("completed" as const),
                    }
                  : {
                      type: "dynamic_tool" as const,
                      toolName: "Workflow",
                      input: {},
                      status:
                        busy && work === "background work"
                          ? ("running" as const)
                          : ("completed" as const),
                    }),
                id: TurnItemId.make(`${key}-item`),
                threadId,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerThreadId: run.providerThreadId,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                title: null,
                startedAt: requestedAt,
                completedAt: null,
                updatedAt: requestedAt,
              },
            },
            {
              id: EventId.make(`${key}-run-${step}`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: requestedAt,
              payload: {
                ...run,
                status: busy && work === "queued follow-up" ? "queued" : "completed",
                ...(work === "undelivered subagent result"
                  ? {
                      delegatedCompletion: {
                        disposition: "open" as const,
                        nextGeneration: 2,
                        delivery: busy
                          ? {
                              generation: 1,
                              messageId: MessageId.make(`${key}-wake`),
                              taskIds: [NodeId.make(`${key}-task`)],
                            }
                          : null,
                      },
                    }
                  : {}),
                completedAt: requestedAt,
              },
            },
          ],
        });
      const archive = (step: string) =>
        orchestrator.closeThreadIfUnchanged({
          action: "archive",
          commandId: CommandId.make(`${key}-archive-${step}`),
          threadId,
          expectedLatestRunId: run.id,
          requestedAt,
          requestedSequence,
        });

      yield* writeState("busy", true);
      assert.instanceOf(
        yield* archive("busy").pipe(Effect.flip),
        Orchestrator.OrchestratorDispatchError,
      );
      yield* writeState("done", false);
      assert.equal(yield* archive("done"), "applied");
    }),
  );

  it.effect.each([
    { name: "blank", text: "blank", settled: false },
    { name: "chip", text: "chip", settled: false },
    { name: "settled", text: "blank", settled: true },
  ] as const)(
    "titles a voice-only thread again once its first turn completes ($name)",
    ({ name, text, settled }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const effectOutbox = yield* EffectOutbox.EffectOutboxV2;
        const threadId = ThreadId.make(`runtime-layer-voice-title-${name}`);
        const recording = {
          type: "file" as const,
          id: createAttachmentId(threadId)!,
          name: "recording-1734300000000.wav",
          mimeType: "audio/wav",
          sizeBytes: 32_044,
        };
        const chip = {
          kind: "file" as const,
          contextId: ComposerContextId.make(`file_${recording.id}`),
          label: "Voice",
        };

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-voice-title-${name}-create`),
          threadId,
          projectId: ProjectId.make(`runtime-layer-voice-title-${name}-project`),
          title: "New thread",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: "/tmp/runtime-layer-voice-title",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-voice-title-${name}-message`),
          threadId,
          messageId: MessageId.make(`runtime-layer-voice-title-${name}-message`),
          titleSeed: "Voice",
          ...(text === "blank"
            ? { text: "" }
            : {
                text: formatComposerContextReference(chip),
                context: {
                  version: 1,
                  records: [
                    {
                      ...chip,
                      version: 1,
                      attachmentId: recording.id,
                      name: recording.name,
                      mimeType: recording.mimeType,
                      sizeBytes: recording.sizeBytes,
                    },
                  ],
                },
              }),
          attachments: [recording],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0];
        if (run === undefined) return yield* Effect.die(new Error("Run missing."));
        const requestId = `command:voice-thread-title:${run.id}`;
        if (settled) {
          // The first try failed or kept the placeholder before the reply arrived.
          yield* orchestrator.dispatch({
            type: "thread.title.regeneration.complete",
            commandId: CommandId.make(`runtime-layer-voice-title-${name}-title-complete`),
            threadId,
            requestId: CommandId.make(`runtime-layer-voice-title-${name}-message`),
          });
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.isNull(projection.thread.titleRegeneration);
        }

        const retitled = yield* orchestrator
          .streamStoredEventsFrom({
            threadId,
            afterSequence: 0,
            eventType: "thread.metadata-updated",
          })
          .pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "thread.metadata-updated" &&
                stored.event.payload.titleRegeneration?.requestId === requestId,
            ),
            Stream.runHead,
            Effect.forkChild,
          );
        const now = yield* DateTime.now;
        yield* eventSink.write({
          commandId: CommandId.make(`runtime-layer-voice-title-${name}-completed`),
          events: [
            {
              id: EventId.make(`runtime-layer-voice-title-${name}-completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
        yield* Fiber.join(retitled);

        const effect = yield* effectOutbox.get(`effect:${requestId}:thread-title.generate`);
        assert.deepEqual(Option.getOrUndefined(effect)?.request, {
          type: "thread-title.generate",
          kind: { type: "regenerate" },
        });
      }),
  );

  // An unsettle on an already active thread keeps its unsettledAt, so only its event shows it.
  it.effect("archive keeps preparing and queued runs cancelled through disposal and replay", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const maintenance = yield* ProjectionReplay.ProjectionReplay;
      const threadId = ThreadId.make("runtime-layer-archive-preparing-thread");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("archive-preparing-create"),
        threadId,
        projectId: ProjectId.make("archive-preparing-project"),
        title: "Archive preparing work",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const prepare = {
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("archive-preparing-message"),
        threadId,
        messageId: MessageId.make("archive-preparing-message"),
        text: "Prepare my workspace.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "defer_start" },
      } as const;
      yield* orchestrator.dispatch(prepare);
      yield* orchestrator.dispatch({
        ...prepare,
        commandId: CommandId.make("archive-queued-message"),
        messageId: MessageId.make("archive-queued-message"),
        dispatchMode: { type: "queue_after_active" },
      });
      const before = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(before.runs, 2);
      assert.isEmpty(before.subagents);
      const run = before.runs[0]!;
      assert.equal(run.status, "preparing");
      assert.equal(before.runs[1]?.status, "queued");
      const preparation = before.turnItems.find((item) => item.type === "command_execution")!;
      assert.equal(preparation.status, "running");
      assert.isEmpty((yield* orchestrator.getThreadShell(threadId))!.pendingBackgroundTasks);

      // Disposing a cohort writes its owner again after archive cancels it.
      const now = yield* DateTime.now;
      yield* (yield* EventSink.EventSinkV2).write({
        events: before.runs.map((owner) => ({
          id: EventId.make(`archive-cohort:${owner.id}`),
          type: "run.updated",
          threadId,
          runId: owner.id,
          occurredAt: now,
          payload: {
            ...owner,
            delegatedCompletion: { disposition: "open", nextGeneration: 1, delivery: null },
          },
        })),
      });
      const archive = {
        type: "thread.archive" as const,
        commandId: CommandId.make("archive-preparing-archive"),
        threadId,
      };
      const archivedResult = yield* orchestrator.dispatch(archive);
      assert.equal((yield* orchestrator.dispatch(archive)).sequence, archivedResult.sequence);

      const assertCancelled = Effect.gen(function* () {
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(projection.runs, 2);
        for (const cancelled of projection.runs) {
          assert.equal(cancelled.status, "cancelled");
          assert.equal(cancelled.delegatedCompletion?.disposition, "disposed");
          assert.isNull(cancelled.queuePosition);
          assert.isNotNull(cancelled.completedAt);
          const attempt = projection.attempts.find((row) => row.id === cancelled.activeAttemptId);
          assert.equal(attempt?.status, "cancelled");
          assert.isNotNull(attempt?.completedAt);
          const node = projection.nodes.find((row) => row.id === cancelled.rootNodeId);
          assert.equal(node?.status, "cancelled");
          assert.isNotNull(node?.completedAt);
        }
        const item = projection.turnItems.find((candidate) => candidate.id === preparation.id)!;
        assert.equal(item.status, "cancelled");
        assert.equal(item.title, "Workspace preparation cancelled");
        assert.deepEqual(item.completedAt, projection.runs[0]!.completedAt);
        assert.deepEqual(item.updatedAt, projection.runs[0]!.completedAt);
        assert.isEmpty((yield* orchestrator.getThreadShell(threadId))!.pendingBackgroundTasks);
        assert.equal(yield* orchestrator.resumeQueuedRuns, 0);
      });
      assert.isNotNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);
      yield* assertCancelled;
      assert.isTrue((yield* maintenance.rebuild).valid);
      yield* assertCancelled;

      // Late preparation callbacks must not revive archived runs, even after reopen.
      yield* orchestrator.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("archive-preparing-unarchive"),
        threadId,
      });
      for (const callback of [
        { type: "prepared-run.progress", phase: "setup" },
        { type: "prepared-run.release" },
        {
          type: "prepared-run.fail",
          failure: {
            class: "validation_error",
            message: "Late preparation failure",
            code: null,
            retryable: false,
          },
        },
      ] as const) {
        const error = yield* orchestrator
          .dispatch({
            ...callback,
            commandId: CommandId.make(`archive-preparing-late:${callback.type}`),
            threadId,
            runId: run.id,
          })
          .pipe(Effect.flip);
        assert.equal(error._tag, "OrchestratorDispatchError");
      }
      yield* assertCancelled;
      assert.isTrue((yield* maintenance.rebuild).valid);
      yield* assertCancelled;
    }),
  );

  // A thread fed by agent messages, with helpers to end its runs as a provider would.
  const queueTestThread = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make(`${threadId}:project`),
        title: "Dispatcher",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: process.cwd(),
      });
      const send = (key: string, createdBy: "user" | "agent", start: boolean) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          createdBy,
          creationSource: createdBy === "user" ? "web" : "server",
          commandId: CommandId.make(`${threadId}:message:${key}`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:${key}`),
          text: key,
          attachments: [],
          modelSelection,
          dispatchMode: { type: start ? "start_immediately" : "queue_after_active" },
        });
      const runFor = (key: string) =>
        Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) => {
          const run = runs.find(
            (candidate) => candidate.userMessageId === MessageId.make(`${threadId}:message:${key}`),
          );
          assert.isDefined(run);
          return run;
        });
      const startedRunIds = yield* Queue.unbounded<RunId>();
      // Run updates in commit order; the run-update listener handles them in this order too.
      const runUpdates: Array<OrchestrationV2Run> = [];
      yield* eventSink
        .stream({ threadId, afterSequence: yield* orchestrator.getThreadEventSequence(threadId) })
        .pipe(
          Stream.runForEach((stored) => {
            if (stored.event.type !== "run.updated") return Effect.void;
            runUpdates.push(stored.event.payload);
            return stored.event.payload.status === "starting"
              ? Queue.offer(startedRunIds, stored.event.payload.id)
              : Effect.void;
          }),
          Effect.forkScoped,
        );
      yield* Effect.yieldNow;
      const releasedAfter = (key: string, completedKey: string) =>
        Effect.gen(function* () {
          const [run, completed] = [yield* runFor(key), yield* runFor(completedKey)];
          const released = runUpdates.findIndex(
            (update) => update.id === run.id && update.queueHeld === false,
          );
          const completion = runUpdates.findIndex(
            (update) => update.id === completed.id && update.status === "completed",
          );
          assert.isAbove(released, completion, `${key} was released before ${completedKey} ended`);
        });
      const end = (
        key: string,
        status: "completed" | "failed",
        revision = "",
        patch: Partial<OrchestrationV2Run> = {},
      ) =>
        Effect.gen(function* () {
          const run = yield* runFor(key);
          assert.isNotNull(run.rootNodeId);
          const now = yield* DateTime.now;
          yield* eventSink.write({
            events: [
              ...(status === "failed"
                ? [
                    {
                      id: EventId.make(`${threadId}:${key}:error`),
                      type: "turn-item.updated" as const,
                      threadId,
                      runId: run.id,
                      nodeId: run.rootNodeId,
                      providerInstanceId: run.providerInstanceId,
                      occurredAt: now,
                      payload: {
                        id: TurnItemId.make(`${threadId}:${key}:error`),
                        type: "error" as const,
                        threadId,
                        runId: run.id,
                        nodeId: run.rootNodeId,
                        providerThreadId: run.providerThreadId,
                        providerTurnId: null,
                        nativeItemRef: null,
                        parentItemId: null,
                        ordinal: 2,
                        status: "failed" as const,
                        title: "Provider failure",
                        startedAt: now,
                        completedAt: now,
                        updatedAt: now,
                        failure: {
                          class: "provider_error" as const,
                          message: "Provider failed.",
                          code: "provider_failed",
                          retryable: null,
                        },
                      },
                    },
                  ]
                : []),
              {
                id: EventId.make(`${threadId}:${key}:${status}${revision}`),
                type: "run.updated",
                threadId,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerInstanceId: run.providerInstanceId,
                occurredAt: now,
                payload: { ...run, status, startedAt: now, completedAt: now, ...patch },
              },
            ],
          });
        });

      // The run-update listener places failure holds after the terminal event commits.
      const awaitHeld = (key: string) =>
        Effect.gen(function* () {
          const run = yield* runFor(key);
          yield* eventSink.stream({ threadId, afterSequence: 0, eventType: "run.updated" }).pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "run.updated" &&
                stored.event.payload.id === run.id &&
                stored.event.payload.queueHeld === true,
            ),
            Stream.runHead,
          );
        });
      return { send, runFor, end, startedRunIds, releasedAfter, awaitHeld };
    });

  it.effect.each(["completed", "cancelled"] as const)(
    "checks Stop before a context rollover starts another run (request: %s)",
    (status) => {
      const reactions = Quiescence.makeController();
      return Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`rollover-stop-${status}`);
        const { now, availability } = yield* configureGuardedHandoffOwners(
          threadId,
          process.cwd(),
          modelSelection,
        );
        availability.completeAppOwnedCoverage = true;
        const thread = yield* queueTestThread(threadId);
        yield* thread.send("work", "user", true);
        const before = yield* orchestrator.getThreadProjection(threadId);
        const run = before.runs[0]!;
        const provider = {
          ...before.providerThreads[0]!,
          status: "idle" as const,
          nativeThreadRef: { driver, nativeId: threadId, strength: "strong" as const },
        };
        const common = { threadId, runId: run.id, occurredAt: now };
        const item = {
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId,
          providerThreadId: provider.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
        };
        yield* sink.write({
          events: [
            {
              ...common,
              id: EventId.make(`${threadId}:provider`),
              type: "provider-thread.updated",
              payload: provider,
            },
            {
              ...common,
              id: EventId.make(`${threadId}:attempt`),
              type: "run-attempt.updated",
              payload: { ...before.attempts[0]!, status: "completed", completedAt: now },
            },
            ...before.nodes.map((node) => ({
              ...common,
              id: EventId.make(`end-${node.id}`),
              type: "node.updated" as const,
              payload: { ...node, status: "completed" as const, completedAt: now },
            })),
            {
              ...common,
              id: EventId.make(`${threadId}:cap`),
              type: "turn-item.updated",
              payload: {
                ...item,
                id: contextRolloverNoticeId(provider, 250_000)!,
                ordinal: 2,
                type: "system_notice",
                title: "Context cap",
                message: "250,000",
                level: "warning",
                status: "completed",
              },
            },
            {
              ...common,
              id: EventId.make(`${threadId}:stop`),
              type: "turn-item.updated",
              payload: {
                ...item,
                id: TurnItemId.make(`${threadId}:stop`),
                ordinal: 3,
                type: "run_interrupt_request",
                title: "Interrupt requested",
                message: "Stop",
                status,
              },
            },
          ],
        });
        yield* thread.end("work", "completed");
        yield* TestClock.adjust(0);
        yield* reactions.awaitIdle;
        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(after.runs, status === "cancelled" ? 2 : 1);
        assert.equal(
          after.turnItems.some((entry) => entry.id === contextRolloverFollowupId(provider)),
          status === "cancelled",
        );
      }).pipe(
        Effect.provide(Layer.fresh(layerTransferTest)),
        Effect.provideService(Quiescence.Quiescence, reactions.tracker),
        Effect.scoped,
      );
    },
  );

  it.effect("keeps held agent messages while the thread's worktree setup is unresolved", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const dispatcherId = ThreadId.make("runtime-layer-held-queue-worktree");
      const dispatcher = yield* queueTestThread(dispatcherId);
      const witness = yield* queueTestThread(ThreadId.make("runtime-layer-held-queue-witness"));
      yield* dispatcher.send("setup", "agent", true);
      yield* dispatcher.send("/compact", "agent", false);
      yield* dispatcher.end("setup", "failed", "", {
        workspacePreparation: { type: "worktree", baseRef: "main" },
        startedAt: null,
      });
      yield* dispatcher.awaitHeld("/compact");
      assert.isTrue((yield* dispatcher.runFor("/compact")).queueHeld);
      yield* dispatcher.send("tick", "agent", true);
      assert.equal((yield* dispatcher.runFor("tick")).status, "starting");
      yield* witness.send("active", "agent", true);
      yield* witness.send("queued", "agent", false);
      // The failed setup never produced the thread's worktree.
      const { thread } = yield* orchestrator.getThreadProjection(dispatcherId);
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`${dispatcherId}:worktree-missing`),
            type: "thread.metadata-updated",
            threadId: dispatcherId,
            occurredAt: yield* DateTime.now,
            payload: { ...thread, worktreePath: null },
          },
        ],
      });
      yield* dispatcher.end("tick", "completed");
      // One listener handles every thread's completions in order, so the witness starting
      // means the tick's completion was handled too.
      yield* witness.end("active", "completed");
      assert.equal(yield* Queue.take(witness.startedRunIds), (yield* witness.runFor("queued")).id);
      assert.isTrue((yield* dispatcher.runFor("/compact")).queueHeld);
      const resume = yield* orchestrator
        .dispatch({
          type: "queue.resume",
          commandId: CommandId.make(`${dispatcherId}:resume`),
          threadId: dispatcherId,
        })
        .pipe(Effect.flip);
      assert.include(String(resume.cause), "Retry worktree setup");
      const sendNow = yield* orchestrator
        .dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make(`${dispatcherId}:send-now`),
          threadId: dispatcherId,
          queuedRunId: (yield* dispatcher.runFor("/compact")).id,
          targetRunId: (yield* dispatcher.runFor("tick")).id,
        })
        .pipe(Effect.flip);
      assert.include(String(sendNow.cause), "Retry worktree setup");
      assert.isTrue((yield* dispatcher.runFor("/compact")).queueHeld);
    }),
  );

  it.effect("a restart during worktree setup holds the next scheduled message until Retry", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const threadId = ThreadId.make("restart-worktree");
      const scheduledTaskId = ScheduledTaskId.make("recurring");
      const projectId = ProjectId.make("restart-worktree-project");
      yield* seedProject({
        projectId,
        title: "Task project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("first-slot"),
        threadId,
        projectId,
        title: "Scheduled work",
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        initialMessage: {
          messageId: MessageId.make("first-slot"),
          scheduledTaskId,
          text: "Run the checks",
          attachments: [],
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        },
      });
      yield* recovery.recover;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("next-slot"),
        threadId,
        messageId: MessageId.make("next-slot"),
        scheduledTaskId,
        text: "Run the checks",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
        deliveryIntent: "auto",
      });
      const { thread, runs, visibleTurnItems } = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(thread.worktreePath);
      assert.isTrue(
        visibleTurnItems.some(
          ({ item }) => item.type === "run_interrupt_result" && item.runId === runs[0]?.id,
        ),
        "clients show Retry on this row",
      );
      assert.equal(runs[1]?.status, "queued");
      assert.isTrue(runs[1]?.queueHeld);
      yield* orchestrator.dispatch({
        type: "prepared-run.retry",
        commandId: CommandId.make("retry-setup"),
        threadId,
        runId: runs[0]!.id,
      });
      const retried = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(retried.runs[0]?.status, "preparing");
      assert.include(retried.runs[1], { status: "queued", queueHeld: false });
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each([
    { workspace: "root", trigger: "startup", createdBy: "user" },
    { workspace: "root", trigger: "shutdown", createdBy: "user" },
    { workspace: "existing_worktree", trigger: "startup", createdBy: "user" },
    { workspace: "existing_worktree", trigger: "shutdown", createdBy: "user" },
    { workspace: "unbound_worktree", trigger: "startup", createdBy: "user" },
    { workspace: "root", trigger: "startup", createdBy: "agent" },
  ] as const)(
    "[#65347] a $trigger during $workspace preparation keeps the first $createdBy message sendable",
    ({ workspace, trigger, createdBy }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const threadId = ThreadId.make(`restart-preparing-${workspace}-${trigger}`);
        const projectId = ProjectId.make(`${threadId}:project`);
        yield* seedProject({
          projectId,
          title: "Project",
          workspaceRoot: process.cwd(),
          defaultModelSelection: modelSelection,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId,
          title: "First message",
          createdBy,
          creationSource: createdBy === "agent" ? "mcp" : "web",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: workspace === "existing_worktree" ? process.cwd() : null,
          initialMessage: {
            messageId: MessageId.make(`${threadId}:first`),
            text: "Reply with ONE",
            attachments: [],
            workspaceStrategy:
              workspace === "root"
                ? { type: "root" }
                : { type: "existing_worktree", worktreePath: process.cwd() },
          },
        });
        const before = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(before.runs[0]?.status, "preparing");
        yield* recovery.reconcile(trigger);
        const after = yield* orchestrator.getThreadProjection(threadId);
        const run = after.runs[0]!;
        assert.include(run, { status: "queued", queueHeld: true });
        assert.equal(after.thread.worktreePath, workspace === "root" ? null : process.cwd());
        assert.equal(after.nodes.find((node) => node.id === run.rootNodeId)?.status, "pending");
        assert.isFalse(
          after.turnItems.some(
            (item) => item.type === "command_execution" && item.status === "running",
          ),
        );
        yield* orchestrator.dispatch({
          type: "queued-run.start",
          commandId: CommandId.make(`${threadId}:send-now`),
          threadId,
          runId: run.id,
        });
        const sent = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(sent.runs.length, 1);
        assert.include(sent.runs[0], { id: run.id, status: "starting" });
        assert.equal(sent.checkpointScopes[0]?.cwd, process.cwd());
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each(["workflow", "delegated", "scheduled"] as const)(
    "a restart during preparation still ends the first message of a %s thread",
    (kind) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const threadId = ThreadId.make(`restart-preparing-${kind}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make(`${threadId}:project`),
          title: "First message",
          createdBy: "agent",
          creationSource: "mcp",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          ...(kind === "workflow"
            ? {
                workflowRun: {
                  environmentId: EnvironmentId.make("env"),
                  runId: "run",
                  workflow: "review",
                  step: "triage",
                },
              }
            : {}),
          ...(kind === "delegated"
            ? {
                linkOrigin: { sessionId: "link", label: "Laptop" },
                delegatedFrom: {
                  environmentId: EnvironmentId.make("env"),
                  threadId: ThreadId.make("parent"),
                  title: "Parent",
                },
              }
            : {}),
          initialMessage: {
            messageId: MessageId.make(`${threadId}:first`),
            ...(kind === "scheduled" ? { scheduledTaskId: ScheduledTaskId.make("nightly") } : {}),
            text: "Reply with ONE",
            attachments: [],
            workspaceStrategy: { type: "root" },
          },
        });
        yield* recovery.recover;
        const { runs } = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(runs[0]?.status, "cancelled");
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("[#60350] a planned restart sends the first message once, up to three attempts", () =>
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("restart-first-send");
      const thread = yield* queueTestThread(threadId);
      yield* thread.send("first", "user", true);
      const first = yield* thread.runFor("first");
      const restart = Effect.gen(function* () {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        yield* TestClock.adjust("1 second");
        yield* recovery.recover;
      });
      const claim = outbox.claimNext({ workerId: "restart-worker", lane: "turns" });
      for (let attempt = 0; attempt < 3; attempt++) {
        yield* restart;
        assert.deepEqual(yield* thread.runFor("first"), first);
        const start = Option.getOrThrow(yield* claim);
        assert.deepEqual(start.request, { type: "provider-turn.start", runId: first.id });
        // Another shutdown cuts the worker before it reaches the provider.
      }
      yield* restart;
      assert.include(yield* thread.runFor("first"), { status: "queued", queueHeld: true });
      assert.isTrue(Option.isNone(yield* claim));
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each([
    "crash",
    "crash-after-restart",
    "stale-quit",
    "disabled",
    "stop",
    "started",
    "follow-up",
  ] as const)("keeps an unsent user message held on restart after %s", (scenario) =>
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make(`restart-hold-${scenario}`);
      const thread = yield* queueTestThread(threadId);
      if (scenario === "follow-up") {
        yield* thread.send("earlier", "user", true);
        yield* thread.end("earlier", "completed");
      }
      yield* thread.send("prompt", "user", true);
      const run = yield* thread.runFor("prompt");
      const now = yield* DateTime.now;
      if (scenario === "started" || scenario === "stop") {
        const event = {
          id: EventId.make(`${threadId}:cut`),
          threadId,
          runId: run.id,
          occurredAt: now,
        };
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            scenario === "started"
              ? {
                  ...event,
                  type: "run.updated",
                  payload: { ...run, status: "running", startedAt: now },
                }
              : {
                  ...event,
                  type: "turn-item.updated",
                  payload: {
                    id: TurnItemId.make(`${threadId}:stop`),
                    type: "run_interrupt_request",
                    threadId,
                    runId: run.id,
                    nodeId: run.rootNodeId,
                    providerThreadId: run.providerThreadId,
                    providerTurnId: null,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal: 2,
                    status: "completed",
                    title: "Interrupt requested",
                    message: "Stop",
                    startedAt: now,
                    completedAt: now,
                    updatedAt: now,
                  },
                },
          ],
        });
      }
      if (scenario === "crash-after-restart") {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        yield* TestClock.adjust("1 second");
        yield* recovery.recover;
        const claimed = Option.getOrThrow(
          yield* outbox.claimNext({ workerId: "worker", lane: "turns" }),
        );
        assert.equal(claimed.threadId, threadId);
        yield* TestClock.adjust("1 second");
      } else if (scenario !== "crash") {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        if (scenario === "stale-quit") yield* TestClock.adjust("6 minutes");
      }
      if (scenario === "disabled") {
        yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
          projectSettingsOverrides: {
            [`${threadId}:project`]: { continueThreadsAfterServerUpdate: false },
          },
        });
      }
      yield* recovery.recover;
      assert.include(yield* thread.runFor("prompt"), { status: "queued", queueHeld: true });
      const resends = yield* outbox.listByCommandId(
        CommandId.make(`command:restart-resend:${run.id}`),
      );
      assert.deepEqual(
        resends.filter((effect) => effect.status === "pending"),
        [],
      );
    }),
  );

  it.effect.each(["startup"] as const)(
    "sends a delegated task's prompt again after a %s cut it before the provider accepted it",
    (trigger) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const parentThreadId = ThreadId.make(`delegate-resend-${trigger}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:create`),
          threadId: parentThreadId,
          projectId: ProjectId.make(`${parentThreadId}:project`),
          title: "Delegating parent",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:message`),
          threadId: parentThreadId,
          messageId: MessageId.make(`${parentThreadId}:message`),
          text: "Delegate a review",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make(`${parentThreadId}:delegate`),
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId!,
          task: "Review the diff",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        const threadId = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!
          .childThreadId!;
        const before = yield* orchestrator.getThreadProjection(threadId);
        const run = before.runs[0]!;
        const attempt = before.attempts.find((row) => row.id === run.activeAttemptId)!;
        const rootNode = before.nodes.find((row) => row.id === run.rootNodeId)!;
        // What a provider turn start commits before the provider accepts the prompt.
        const startedAt = yield* DateTime.now;
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make(`${threadId}:running:run`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: startedAt,
              payload: { ...run, status: "running", startedAt },
            },
            {
              id: EventId.make(`${threadId}:running:attempt`),
              type: "run-attempt.updated",
              threadId,
              runId: run.id,
              nodeId: rootNode.id,
              occurredAt: startedAt,
              payload: { ...attempt, status: "running", startedAt },
            },
            {
              id: EventId.make(`${threadId}:running:node`),
              type: "node.updated",
              threadId,
              runId: run.id,
              nodeId: rootNode.id,
              occurredAt: startedAt,
              payload: { ...rootNode, status: "running", startedAt },
            },
          ],
        });
        const expectResent = Effect.gen(function* () {
          const child = yield* orchestrator.getThreadProjection(threadId);
          assert.deepEqual(
            child.runs.map((row) => [row.id, row.status, row.startedAt]),
            [[run.id, "starting", null]],
          );
          assert.deepEqual(child.messages, before.messages);
          const starts = yield* outbox.listByCommandId(
            CommandId.make(`command:restart-resend:${run.id}`),
          );
          assert.deepEqual(
            starts.filter((effect) => effect.status === "pending").map((effect) => effect.request),
            [{ type: "provider-turn.start", runId: run.id }],
          );
        });
        yield* recovery.reconcile(trigger);
        yield* expectResent;
        // The server stops again before the worker sent the prompt.
        yield* TestClock.adjust("1 second");
        yield* recovery.reconcile("startup");
        yield* orchestrator.recoverDelegatedTasks;
        yield* expectResent;
        assert.deepInclude((yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0], {
          status: "running",
          result: null,
        });
      }),
  );
});

const layerWorkflowAgentThreadsDependencies = Layer.mergeAll(
  layerThreadLaunchBase,
  ThreadIssueService.layer,
  PeerMcpClient.layer.pipe(Layer.provideMerge(PeerLinks.layer)),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ProviderRegistry.layerEmpty,
      layerTerminalManagerTest,
      TextGeneration.layer.pipe(Layer.provide(ProviderInstallationGate.layer)),
      ServerSecretStore.layer,
      layerServerEnvironmentTest,
      layerCheckpointStoreTest,
      layerGitWorkflowTest,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      ServerSettings.layerTest(),
      layerTestProviderInstanceRegistry,
      layerPlatformTest,
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeCrypto.layer, NodeServices.layer, layerServerConfig)),
);

const layerWorkflowAgentThreads = WorkflowAgentThreads.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerWorkflowAgentThreadsDependencies,
      Layer.succeed(WorkflowForge, unavailableForge),
    ),
  ),
);

it.layer(layerSharedApplicationDataPlaneTest)("workflow agent steps", (it) => {
  it.effect.each([
    { name: "new", outcome: "starting", cancelled: false, recorded: true },
    { name: "continued", outcome: "starting", cancelled: false, recorded: true },
    { name: "unrecorded", outcome: "starting", cancelled: false, recorded: false },
    { name: "cancelled", outcome: "cancelled", cancelled: true, recorded: true },
    { name: "cancelled-unrecorded", outcome: "cancelled", cancelled: true, recorded: false },
  ] as const)(
    "leaves a workflow step's unstarted prompt $outcome after a restart: $name",
    ({ name: kind, outcome, cancelled, recorded }) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const agents = yield* WorkflowAgents;
        const store = yield* WorkflowStore.WorkflowStore;
        const runId = `workflow-resend-${kind}`;
        const projectId = ProjectId.make(`workflow-resend-${kind}`);
        const continuedThreadId = ThreadId.make(`workflow-resend-${kind}`);
        yield* projects.create({
          commandId: CommandId.make(`${projectId}:project`),
          projectId,
          title: "Workflow resend",
          workspaceRoot: `/tmp/${projectId}`,
        });
        if (kind !== "new") {
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${continuedThreadId}:thread`),
            threadId: continuedThreadId,
            projectId,
            title: "Workflow resend",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
        }
        const step = {
          key: `${runId}/step/0`,
          origin: { runId, workflow: "resend", step: "step" },
          title: "Step",
          prompt: "Do the step.",
          outputSchema: undefined,
          model: modelSelection,
          project: kind === "new" ? projectId : undefined,
          environment: undefined,
          thread: kind !== "new" ? continuedThreadId : undefined,
        };
        yield* store.runStarted({
          runId,
          workflow: "resend",
          version: 1,
          engineTag: "resend@1",
          idempotencyKey: kind,
          input: {},
        });
        yield* store.stepStarted(runId, "step", "agent", agentMessageId(step.key));
        const turn = yield* agents.start(step);
        if (recorded) yield* store.stepThread(runId, "step", turn.threadId, null, turn.turnId);
        if (cancelled) yield* store.runEnded(runId, "cancelled", null, null);
        const threadId = ThreadId.make(turn.threadId);
        yield* eventSink.stream({ threadId, afterSequence: 0 }).pipe(
          Stream.filter(
            ({ event }) =>
              (event.type === "run.created" || event.type === "run.updated") &&
              event.payload.id === turn.turnId &&
              event.payload.status === "starting",
          ),
          Stream.runHead,
        );

        yield* recovery.recover;

        assert.deepEqual(
          (yield* orchestrator.getThreadProjection(threadId)).runs.map((run) => [
            run.id,
            run.status,
          ]),
          [[turn.turnId, outcome]],
        );
        const resends = yield* outbox.listByCommandId(
          CommandId.make(`command:restart-resend:${turn.turnId}`),
        );
        assert.deepEqual(
          resends.map((effect) => [effect.status, effect.request]),
          cancelled
            ? []
            : [["pending", { type: "provider-turn.start", runId: RunId.make(turn.turnId) }]],
        );
        // A cancel after the restart can only stop the turn its step knows.
        if (!cancelled) {
          assert.deepEqual(yield* store.runningThreads(runId), [
            { name: "step", turn: { threadId, turnId: turn.turnId } },
          ]);
        }
        assert.deepEqual(yield* agents.start(step), turn);
      }).pipe(
        Effect.provide(
          Layer.merge(
            layerWorkflowAgentThreads,
            WorkflowStore.layer.pipe(Layer.provide(MilestoneHub.layer)),
          ),
        ),
      ),
  );

  it.effect("starts a step without a model on a visible one when the default is hidden", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make("workflow-hidden-default");
      yield* projects.create({
        commandId: CommandId.make(`${projectId}:project`),
        projectId,
        title: "Workflow hidden default",
        workspaceRoot: `/tmp/${projectId}`,
      });
      const { instanceId } = modelSelection;
      const provider: ServerProvider = {
        instanceId,
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: ["hidden", "shown"].map((slug) => ({
          slug,
          name: slug,
          isCustom: false,
          capabilities: null,
        })),
        slashCommands: [],
        skills: [],
      };
      const turn = yield* Effect.gen(function* () {
        const agents = yield* WorkflowAgents;
        return yield* agents.start({
          key: "workflow-hidden-default/step/0",
          origin: { runId: "workflow-hidden-default", workflow: "hidden", step: "step" },
          title: "Step",
          prompt: "Do the step.",
          outputSchema: undefined,
          model: undefined,
          project: projectId,
          environment: undefined,
          thread: undefined,
        });
      }).pipe(
        Effect.provide(
          WorkflowAgentThreads.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                layerWorkflowAgentThreadsDependencies,
                Layer.succeed(WorkflowForge, unavailableForge),
                Layer.effect(
                  ProviderRegistry.ProviderRegistry,
                  Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
                    ...registry,
                    getProviders: Effect.succeed([provider]),
                  })),
                ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
                ServerSettings.layerTest({
                  defaultModelSelection: { instanceId, model: "hidden" },
                  providerModelPreferences: {
                    [instanceId]: { hiddenModels: ["hidden"], modelOrder: [] },
                  },
                }),
              ),
            ),
          ),
        ),
      );
      const { thread } = yield* orchestrator.getThreadProjection(ThreadId.make(turn.threadId));
      assert.deepEqual(thread.modelSelection, { instanceId, model: "shown" });
    }),
  );

  it.effect("collects a step's reply without reading the rest of its thread", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("workflow-reply");
      const threadId = ThreadId.make("workflow-reply");
      yield* projects.create({
        commandId: CommandId.make(`${threadId}:project`),
        projectId,
        title: "Workflow reply",
        workspaceRoot: "/tmp/workflow-reply",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:thread`),
        threadId,
        projectId,
        title: "Workflow reply",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const now = yield* DateTime.now;
      const providerThreadId = ProviderThreadId.make(`${threadId}:provider-thread`);
      const earlier = RunId.make(`${threadId}:run:1`);
      const step = RunId.make(`${threadId}:run:2`);
      const attemptId = RunAttemptId.make(`${step}:attempt`);
      const nodeId = NodeId.make(`${step}:node`);
      const messageId = MessageId.make(`${step}:reply`);
      const run: OrchestrationV2Run = {
        id: step,
        threadId,
        ordinal: 2,
        providerInstanceId: modelSelection.instanceId,
        modelSelection,
        providerThreadId,
        userMessageId: MessageId.make(`${step}:prompt`),
        rootNodeId: nodeId,
        activeAttemptId: attemptId,
        status: "completed",
        requestedAt: now,
        startedAt: now,
        completedAt: now,
        checkpointId: null,
        contextHandoffId: null,
      };
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`${step}:run`),
            type: "run.updated",
            threadId,
            runId: step,
            occurredAt: now,
            payload: run,
          },
          {
            id: EventId.make(`${step}:message`),
            type: "message.updated",
            threadId,
            runId: step,
            occurredAt: now,
            payload: {
              id: messageId,
              threadId,
              runId: step,
              nodeId,
              role: "assistant",
              text: "This step's reply.",
              attachments: [],
              streaming: false,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: now,
              updatedAt: now,
            },
          },
          {
            id: EventId.make(`${step}:item`),
            type: "turn-item.updated",
            threadId,
            runId: step,
            occurredAt: now,
            payload: {
              id: TurnItemId.make(`${step}:item`),
              threadId,
              runId: step,
              nodeId,
              providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 200,
              status: "completed",
              title: null,
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "assistant_message",
              messageId,
              text: "This step's reply.",
              streaming: false,
            },
          },
          {
            id: EventId.make(`${step}:provider-turn`),
            type: "provider-turn.updated",
            threadId,
            runId: step,
            occurredAt: now,
            payload: {
              id: ProviderTurnId.make(`${step}:provider-turn`),
              providerThreadId,
              nodeId,
              runAttemptId: attemptId,
              nativeTurnRef: null,
              ordinal: 2,
              status: "completed",
              startedAt: now,
              completedAt: now,
              model: "gpt-5.4-mini",
            },
          },
        ],
      });
      // Earlier history the reply never needs, unreadable so that reading it fails the step.
      const at = DateTime.formatIso(now);
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('obsolete-reply', ${threadId}, ${earlier}, NULL, 'assistant', 0, ${at}, ${at}, '{"obsolete":true}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id,
          type, status, ordinal, updated_at, payload_json)
        VALUES ('obsolete-item', ${threadId}, ${earlier}, NULL, NULL, NULL,
          'assistant_message', 'completed', 101, ${at}, '{"obsolete":true}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
        (provider_turn_id, thread_id, provider_thread_id, node_id, run_attempt_id, ordinal, status, payload_json)
        VALUES ('obsolete-turn', ${threadId}, ${providerThreadId}, 'obsolete-node', ${`${earlier}:attempt`}, 3,
          'completed', '{"obsolete":true}')`;

      const result = yield* Effect.gen(function* () {
        const agents = yield* WorkflowAgents;
        return yield* agents.result({ threadId, turnId: step });
      }).pipe(Effect.provide(layerWorkflowAgentThreads));
      assert.deepEqual(result, {
        ending: "completed",
        detail: "",
        reply:
          "Requested model gpt-5.4; the provider reported running gpt-5.4-mini.\n\nThis step's reply.",
      });
    }),
  );

  it.effect("starts a step's turn without waiting on its issue tracker, and gives up on it", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make("workflow-issue");
      const threadId = ThreadId.make("workflow-issue");
      yield* projects.create({
        commandId: CommandId.make(`${threadId}:project`),
        projectId,
        title: "Workflow issue",
        workspaceRoot: "/tmp/workflow-issue",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:thread`),
        threadId,
        projectId,
        title: "Workflow issue",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const reading = yield* Deferred.make<void>();
      const gaveUp = yield* Deferred.make<void>();
      const hungTracker = Layer.succeed(WorkflowForge, {
        ...unavailableForge,
        issues: {
          ...unavailableForge.issues,
          read: () =>
            Deferred.succeed(reading, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(gaveUp, undefined)),
            ),
        },
      });
      yield* Effect.gen(function* () {
        const agents = yield* WorkflowAgents;
        const turn = yield* agents.start({
          key: "run/fix/0",
          origin: { runId: "run", workflow: "triage", step: "fix" },
          title: "triage: fix",
          prompt: "Fix it.",
          outputSchema: undefined,
          model: undefined,
          project: undefined,
          environment: undefined,
          thread: threadId,
          issue: { project: projectId, url: "https://github.com/acme/app/issues/7" },
        });
        assert.equal(turn.threadId, threadId);
        yield* Deferred.await(reading);
        yield* TestClock.adjust("30 seconds");
        yield* Deferred.await(gaveUp);
      }).pipe(
        Effect.provide(
          WorkflowAgentThreads.layer.pipe(
            Layer.provide(Layer.mergeAll(layerWorkflowAgentThreadsDependencies, hungTracker)),
          ),
        ),
      );
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("pending provider interruption", (it) => {
  it.effect("a first prompt stopped before provider start keeps a thread-start checkpoint", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const effectWorker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const projectId = ProjectId.make("runtime-layer-unsent-edit-project");
      const threadId = ThreadId.make("runtime-layer-unsent-edit-thread");

      yield* projects.create({
        commandId: CommandId.make("runtime-layer-unsent-edit-project-create"),
        projectId,
        title: "Unsent edit project",
        workspaceRoot: "/tmp/runtime-layer-unsent-edit-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-unsent-edit-create"),
        threadId,
        projectId,
        title: "Unsent edit",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-unsent-edit-message"),
        threadId,
        messageId: MessageId.make("runtime-layer-unsent-edit-message"),
        text: "Stopped while the provider was starting.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      assert.equal(run.status, "starting");

      yield* threadManagement.interruptThread({
        projectId,
        commandId: CommandId.make("runtime-layer-unsent-edit-interrupt"),
        threadId,
        runId: run.id,
      });
      yield* effectWorker.drain();

      // The web offers "Edit from here" on the first prompt only when this baseline exists.
      const { checkpoints } = yield* orchestrator.getThreadProjection(threadId);
      const baseline = checkpoints.find(
        (checkpoint) => checkpoint.ordinalWithinScope === 0 && checkpoint.appRunOrdinal === null,
      );
      assert.isDefined(baseline);

      // The provider never started, so it has no conversation to rewind.
      const rollbackThread = vi.fn(() => Effect.die("no provider conversation to roll back"));
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sessionSpy = vi.spyOn(sessions, "open").mockReturnValue(
        Effect.succeed({
          rollbackThread,
        } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => sessionSpy.mockRestore()));
      const rewindCommandId = CommandId.make("runtime-layer-unsent-edit-rewind");
      yield* orchestrator.dispatch({
        type: "checkpoint.rollback",
        commandId: rewindCommandId,
        threadId,
        checkpointId: baseline.id,
        scopeId: baseline.scopeId,
        restoreFiles: false,
      });
      yield* effectWorker.drain();
      const rewound = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(rewound.thread.rollbackFailure);
      assert.equal(rewound.runs[0]?.status, "rolled_back");
      assert.equal(rollbackThread.mock.calls.length, 0);
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("run output after a stop", (it) => {
  it.effect("takes a result a completed turn still owes from the turn after it", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const projectId = ProjectId.make("runtime-layer-owed-output-project");
      const threadId = ThreadId.make("runtime-layer-owed-output-thread");
      yield* projects.create({
        commandId: CommandId.make("runtime-layer-owed-output-project-create"),
        projectId,
        title: "Owed output project",
        workspaceRoot: "/tmp/runtime-layer-owed-output-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-owed-output-create"),
        threadId,
        projectId,
        title: "Owed output",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const send = (
        key: string,
        outputSchema?: { readonly type: "object" },
        freshContext?: boolean,
      ) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-owed-output-${key}`),
          threadId,
          messageId: MessageId.make(`runtime-layer-owed-output-${key}`),
          text: key,
          attachments: [],
          modelSelection,
          ...(outputSchema === undefined ? {} : { outputSchema }),
          ...(freshContext === undefined ? {} : { freshContext }),
          dispatchMode: { type: "start_immediately" },
        });
      const runOf = Effect.fn(function* (key: string) {
        const runs = (yield* orchestrator.getThreadProjection(threadId)).runs;
        return runs.find(
          (run) => run.userMessageId === MessageId.make(`runtime-layer-owed-output-${key}`),
        )!;
      });
      // The agent ends its turn, to wait for something or because it is done.
      const complete = Effect.fn(function* (key: string) {
        const run = yield* runOf(key);
        yield* eventSink.write({
          events: [
            {
              id: EventId.make(`${threadId}-${key}-completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: run.requestedAt,
              payload: { ...run, status: "completed", completedAt: run.requestedAt },
            },
          ],
        });
      });
      const submit = (key: string, json = '{"head":"abc"}') =>
        threadManagement.submitRunOutput({
          threadId,
          commandId: CommandId.make(`runtime-layer-owed-output-submit-${key}`),
          json,
        });
      const refused = Effect.fn(function* (key: string) {
        const rejected = yield* submit(key).pipe(Effect.flip);
        assert.include(rejected.message, "not asked for a result");
      });
      yield* send("asked", { type: "object" });
      const asked = yield* runOf("asked");
      yield* complete("asked");
      yield* send("woken");

      const accepted = yield* submit("asked");
      assert.equal(accepted.runId, asked.id);
      const after = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(after.runs.find((run) => run.id === asked.id)?.output?.value, {
        head: "abc",
      });

      // Its reply was lost, and the retry comes once the next step's turn asked for a result.
      yield* complete("woken");
      yield* send("next", { type: "object" });
      assert.equal((yield* submit("asked")).runId, asked.id);
      assert.isUndefined((yield* runOf("next")).output);

      // A correction gave the result `next` owed, so a later plain turn owes nothing.
      yield* complete("next");
      yield* send("correction", { type: "object" });
      yield* submit("correction");
      yield* complete("correction");
      yield* send("plain");
      yield* refused("plain");

      // A turn in a fresh conversation cannot answer for one the agent no longer sees.
      yield* complete("plain");
      yield* send("before-fresh", { type: "object" });
      yield* complete("before-fresh");
      yield* send("fresh", undefined, true);
      yield* refused("fresh");
    }),
  );
});

const SCRATCH_ROOT = "/tmp/runtime-layer-promotion-scratch";
const SCRATCH_PROJECT_ID = ProjectId.make("runtime-layer-promotion-scratch");
const layerScratchPromotionTest = ThreadWorkspaceService.layer.pipe(
  Layer.provide(
    Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
      scratchRoot: Effect.succeedSome(SCRATCH_ROOT),
      settledScratchRoot: Effect.succeedSome(SCRATCH_ROOT),
      relocateScratchProject: Effect.void,
      ensureScratchProject: Effect.succeed({ projectId: SCRATCH_PROJECT_ID }),
      isScratchProject: (projectId) => Effect.succeed(projectId === SCRATCH_PROJECT_ID),
      folderForThread: () => Effect.succeedNone,
      namedProjectsRoot: "/projects",
      createNamedProject: () => Effect.die("unused createNamedProject"),
    }),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provideMerge(layerProjectDeletionTest),
);

it.layer(layerScratchPromotionTest)("turning a No project thread into a project", (it) => {
  const setup = Effect.fn(function* (name: string) {
    const projects = yield* ProjectService.ProjectService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const folder = `${SCRATCH_ROOT}/2026-01-01-${name}`;
    if (Option.isNone(yield* projects.getById(SCRATCH_PROJECT_ID))) {
      yield* projects.create({
        commandId: CommandId.make("promotion-scratch-create"),
        projectId: SCRATCH_PROJECT_ID,
        title: "No project",
        workspaceRoot: SCRATCH_ROOT,
      });
    }
    const createThread = (suffix: string, worktreePath: string) =>
      orchestrator
        .dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`promotion-${name}-${suffix}-create`),
          threadId: ThreadId.make(`promotion-${name}-${suffix}`),
          projectId: SCRATCH_PROJECT_ID,
          title: `${name} ${suffix}`,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath,
        })
        .pipe(Effect.as(ThreadId.make(`promotion-${name}-${suffix}`)));
    return { folder, createThread };
  });
  const shellOf = (threadId: ThreadId) =>
    Orchestrator.OrchestratorV2.pipe(
      Effect.flatMap((orchestrator) => orchestrator.getThreadShell(threadId)),
    );

  it.effect("moves every thread in the folder and its bound tasks into one project", () =>
    Effect.gen(function* () {
      const promotion = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const { folder, createThread } = yield* setup("moves");
      const threadId = yield* createThread("main", folder);
      const siblingId = yield* createThread("sibling", folder);
      const otherId = yield* createThread("other", `${SCRATCH_ROOT}/2026-01-01-elsewhere`);
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("promotion-moves-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId: siblingId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("promotion-moves-sibling-archive"),
        threadId: siblingId,
      });

      const { projectId } = yield* promotion.promote({ threadId });

      const project = yield* projects.getById(projectId);
      assert.equal(Option.getOrUndefined(project)?.workspaceRoot, folder);
      assert.equal(Option.getOrUndefined(project)?.title, "moves main");
      for (const id of [threadId, siblingId]) {
        const shell = yield* shellOf(id);
        assert.equal(shell?.projectId, projectId);
        assert.isNull(shell?.worktreePath);
      }
      assert.equal((yield* shellOf(otherId))?.projectId, SCRATCH_PROJECT_ID);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.projectId, projectId);
      assert.deepEqual(yield* promotion.promote({ threadId }), { projectId });
    }),
  );

  it.effect("moves a thread and its schedule and starts the next run in the destination", () =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const fileSystem = yield* FileSystem.FileSystem;
      const destination = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-move-" });
      const newProjectId = ProjectId.make("move-thread-destination");
      yield* projects.create({
        commandId: CommandId.make("move-thread-project"),
        projectId: newProjectId,
        title: "Destination",
        workspaceRoot: destination,
      });
      const { folder, createThread } = yield* setup("workspace-move");
      const threadId = yield* createThread("main", folder);
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("move-thread-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
      });
      const target = { type: "project", projectId: newProjectId } as const;
      const sideId = ThreadId.make("workspace-move-side");
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("workspace-move-side"),
        sourceThreadId: threadId,
        targetThreadId: sideId,
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        createdBy: "user",
        creationSource: "web",
      });
      const refused = yield* workspace
        .moveWorkspace({ threadId: sideId, target })
        .pipe(Effect.flip);
      assert.match(refused.message, /Side chats cannot change projects/);
      const direct = yield* orchestrator
        .dispatch({
          type: "thread.workspace.move",
          commandId: CommandId.make("workspace-move-side-direct"),
          threadId: sideId,
          projectId: newProjectId,
          worktreePath: null,
          expectedProjectId: SCRATCH_PROJECT_ID,
          expectedWorktreePath: folder,
        })
        .pipe(Effect.flip);
      assert.instanceOf(direct, Orchestrator.OrchestratorDispatchError);
      assert.equal(direct.cause, refused.message);
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const release = yield* tracker.holdWorkspace(threadId);
      const blocked = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.flip);
      assert.match(blocked.message, /Finish or stop/);
      assert.equal((yield* shellOf(threadId))?.projectId, SCRATCH_PROJECT_ID);
      yield* tracker.failWorkspace(threadId, "Worktree creation failed.");
      yield* release;
      const moved = yield* workspace.moveWorkspace({ threadId, target });
      assert.equal((yield* shellOf(sideId))?.projectId, SCRATCH_PROJECT_ID);
      assert.deepEqual(moved, { projectId: newProjectId, cwd: destination });
      const shell = yield* shellOf(threadId);
      assert.equal(shell?.id, threadId);
      assert.equal(shell?.projectId, newProjectId);
      assert.isNull(shell?.worktreePath);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.threadId, threadId);
      assert.equal(saved?.projectId, newProjectId);

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("move-thread-send"),
        threadId,
        messageId: MessageId.make("move-thread-send"),
        text: "Continue in the destination.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.checkpointScopes.at(-1)?.cwd, destination);

      const error = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.flip);
      assert.match(error.message, /Finish or stop/);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["completed", "interrupted"] as const)("repairs after %s capture", (status) =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const missing = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-repair-missing-" });
      const replacement = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repair-replacement-",
      });
      const prefix = `repair-${status}`;
      const projectId = ProjectId.make(`${prefix}-project`);
      yield* projects.create({
        commandId: CommandId.make(`${prefix}-project-create`),
        projectId,
        title: "Repair",
        workspaceRoot: missing,
      });
      const createThread = (suffix: string) =>
        orchestrator
          .dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${prefix}-${suffix}-create`),
            threadId: ThreadId.make(`${prefix}-${suffix}`),
            projectId,
            title: suffix,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          })
          .pipe(Effect.as(ThreadId.make(`${prefix}-${suffix}`)));
      const failed = yield* createThread("failed");
      const idle = yield* createThread("idle");
      const providerSessionId = ProviderSessionId.make(`${prefix}-session`);
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${prefix}-send`),
        threadId: idle,
        messageId: MessageId.make(`${prefix}-send`),
        text: "Finish this turn.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      if (status === "completed") {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${prefix}-queue`),
          threadId: idle,
          messageId: MessageId.make(`${prefix}-queue`),
          text: "Cancel this follow-up before it starts.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
      }
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(idle);
      const run = runs[0]!;
      const scopeId = checkpointScopes[0]!.id;
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      const now = yield* DateTime.now;
      yield* outbox.cancelUnsettled({
        threadId: idle,
        effectTypes: ["provider-turn.start"],
        reason: "provider completion supplied by fixture",
      });
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${prefix}-session-seed`),
        events: [
          {
            id: EventId.make(`${prefix}-run-ended`),
            type: "run.updated",
            threadId: idle,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status, startedAt: now, completedAt: now },
          },
          {
            id: EventId.make(`${prefix}-session-attached`),
            type: "provider-session.attached",
            threadId: idle,
            driver,
            occurredAt: now,
            payload: {
              id: providerSessionId,
              driver,
              providerInstanceId: modelSelection.instanceId,
              status: "ready",
              cwd: missing,
              model: modelSelection.model,
              capabilities: CodexProviderCapabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
          },
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${prefix}-capture`),
            threadId: idle,
            request: { type: "checkpoint.capture", runId: run.id, scopeId },
          },
        ],
      });
      if (status === "completed") {
        const queued = runs.find((candidate) => candidate.status === "queued")!;
        assert.isAbove(queued.ordinal, run.ordinal);
        assert.isNull(queued.startedAt);
        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`${prefix}-cancel`),
          threadId: idle,
          runId: queued.id,
        });
      }
      yield* fileSystem.remove(missing, { recursive: true });

      const target = { type: "project-directory", path: replacement } as const;
      const root = projects.getById(projectId).pipe(Effect.map(Option.getOrThrow));
      const session = orchestrator
        .getThreadProjection(idle)
        .pipe(
          Effect.map(({ providerSessions }) =>
            providerSessions.find(({ id }) => id === providerSessionId),
          ),
        );
      const assertBlocked = Effect.fn(function* (threadId: ThreadId) {
        const result = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.result);
        assert.equal((yield* root).workspaceRoot, missing);
        const error = Option.getOrThrow(Result.getFailure(result));
        assert.match(error.message, /saving a checkpoint/);
      });
      yield* assertBlocked(failed);
      yield* assertBlocked(idle);
      assert.equal((yield* session)?.status, "ready");

      if (status === "interrupted") {
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`${prefix}-archive`),
          threadId: idle,
        });
        yield* assertBlocked(failed);
      }
      assert.deepEqual(
        yield* outbox.cancelUnsettled({
          threadId: idle,
          effectTypes: ["checkpoint.capture"],
          reason: "checkpoint capture settled by fixture",
        }),
        [captureEffectId],
      );

      assert.deepEqual(yield* workspace.moveWorkspace({ threadId: failed, target }), {
        projectId,
        cwd: replacement,
      });
      assert.equal((yield* root).workspaceRoot, replacement);
      assert.isUndefined(yield* session);
    }).pipe(Effect.scoped),
  );
});

it.layer(Layer.fresh(layerSharedApplicationDataPlaneTest))("PR link events", (it) => {
  it.effect("persists only the changed PR link and replays it without losing other links", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const maintenance = yield* ProjectionReplay.ProjectionReplay;
      const sql = yield* SqlClient.SqlClient;
      const threadId = ThreadId.make("compact-pr-sync");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("compact-pr-create"),
        threadId,
        projectId: ProjectId.make("compact-pr-project"),
        title: "PR sync",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const key = { host: "github.com", repository: "pingdotgg/t3code" };
      const repositoryWebUrl = "https://github.com/pingdotgg/t3code/pull/2";
      for (const number of [1, 2]) {
        yield* orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make(`compact-pr-link-${number}`),
          threadId,
          ...key,
          number,
          url: `https://github.com/pingdotgg/t3code/pull/${number}`,
          source: "manual",
          ...(number === 2 ? { repositoryWebUrl } : {}),
        });
      }
      const watchedLink = {
        url: "https://github.com/pingdotgg/t3code/pull/3",
        repositoryWebUrl: "https://github.com/pingdotgg/t3code/pull/3",
        source: "manual" as const,
      };
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("compact-pr-watch-new"),
        threadId,
        ...key,
        number: 3,
        watching: true,
        link: watchedLink,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("compact-pr-watch-existing"),
        threadId,
        ...key,
        number: 2,
        watching: true,
      });
      const before = yield* orchestrator.getThreadShell(threadId);
      yield* orchestrator.dispatch({
        type: "thread.pull-request-link.sync",
        commandId: CommandId.make("compact-pr-sync"),
        threadId,
        ...key,
        number: 2,
        snapshot: {
          state: "open",
          title: "Updated PR",
          headBranch: "feature/pr",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: "2026-10-13T12:00:00.000Z",
        },
        stack: {
          kind: "native",
          id: "updated",
          number: 2,
          url: "https://github.com/pingdotgg/t3code/pull/2",
          base: "main",
          layers: [],
        },
      });
      const rows = yield* sql<{ event_type: string; payload_json: string }>`
        SELECT event_type, payload_json FROM orchestration_events
        WHERE command_id = ${"compact-pr-sync"}
      `;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.event_type, "thread.pull-request-link-updated");
      const payload = JSON.parse(rows[0]!.payload_json);
      assert.equal(payload.number, 2);
      assert.isUndefined(payload.pullRequests);
      const after = yield* orchestrator.getThreadShell(threadId);
      assert.equal(after?.pullRequests?.length, 3);
      assert.deepEqual(after?.pullRequests?.[0], before?.pullRequests?.[0]);
      assert.deepEqual(after?.pullRequests?.[2], before?.pullRequests?.[2]);
      assert.equal(after?.pullRequests?.[1]?.stack?.id, "updated");
      assert.propertyVal(after?.pullRequests?.[1], "repositoryWebUrl", repositoryWebUrl);
      assert.deepInclude(after?.pullRequests?.[2], watchedLink);
      assert.isTrue((yield* maintenance.rebuild).valid);
      assert.deepEqual(
        (yield* orchestrator.getThreadShell(threadId))?.pullRequests,
        after?.pullRequests,
      );

      // Unlinking any PR leaves a lean tombstone (no snapshot or stack) so discovery does not
      // bring it back.
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("compact-pr-unlink-1"),
        threadId,
        ...key,
        number: 1,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("compact-pr-unlink-2"),
        threadId,
        ...key,
        number: 2,
      });
      const afterUnlink = yield* orchestrator.getThreadShell(threadId);
      const unlinked1 = afterUnlink?.pullRequests?.find((link) => link.number === 1);
      const unlinked2 = afterUnlink?.pullRequests?.find((link) => link.number === 2);
      assert.equal(unlinked1?.source, "stack-dismissed");
      assert.equal(unlinked1?.snapshot, null);
      assert.equal(unlinked1?.stack, null);
      assert.equal(unlinked2?.source, "stack-dismissed");
      assert.equal(unlinked2?.snapshot, null);
      assert.equal(unlinked2?.stack, null);
      assert.isUndefined(unlinked2?.watch);
      assert.isDefined(unlinked2?.endedWatch);
      assert.isTrue((yield* maintenance.rebuild).valid);
    }),
  );

  it.effect("links a dismissed stack layer anew when the user restores it", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("restore-pr-link");
      const key = { host: "github.com", repository: "pingdotgg/t3code", number: 7 };
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("restore-pr-create"),
        threadId,
        projectId: ProjectId.make("restore-pr-project"),
        title: "Restore PR link",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const link = (commandId: string, source: "stack" | "manual") =>
        orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make(commandId),
          threadId,
          ...key,
          url: "https://github.com/pingdotgg/t3code/pull/7",
          source,
        });
      const linkOf = Effect.map(orchestrator.getThreadShell(threadId), (shell) =>
        shell?.pullRequests?.find((entry) => entry.number === key.number),
      );
      yield* link("restore-pr-stack", "stack");
      const stacked = yield* linkOf;
      yield* TestClock.adjust("1 hour");
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("restore-pr-unlink"),
        threadId,
        ...key,
      });
      assert.equal((yield* linkOf)?.source, "stack-dismissed");
      yield* link("restore-pr-manual", "manual");
      const restored = yield* linkOf;
      assert.equal(restored?.source, "manual");
      assert.isAbove(Date.parse(restored!.linkedAt), Date.parse(stacked!.linkedAt));
    }),
  );

  it.effect("records stoppedAt only on PR watches active when thread.stop runs", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("stop-pr-watch");
      const key = { host: "github.com", repository: "pingdotgg/t3code" };
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("stop-pr-create"),
        threadId,
        projectId: ProjectId.make("stop-pr-project"),
        title: "Stop PR watch",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      for (const number of [1, 2]) {
        yield* orchestrator.dispatch({
          type: "thread.pull-request.watch",
          commandId: CommandId.make(`stop-pr-watch-${number}`),
          threadId,
          ...key,
          number,
          watching: true,
          link: { url: `https://github.com/pingdotgg/t3code/pull/${number}`, source: "agent" },
        });
      }
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-unwatch-1"),
        threadId,
        ...key,
        number: 1,
        watching: false,
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("stop-pr-stop"),
        threadId,
      });
      const stopped = yield* orchestrator.getThreadShell(threadId);
      const pr1 = stopped?.pullRequests?.find((link) => link.number === 1);
      const pr2 = stopped?.pullRequests?.find((link) => link.number === 2);
      assert.isUndefined(pr1?.watch);
      assert.isUndefined(pr1?.endedWatch?.stoppedAt);
      assert.isUndefined(pr2?.watch);
      assert.isDefined(pr2?.endedWatch?.stoppedAt);

      // Re-watching and explicitly unwatching clears the Stop stamp.
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-rewatch-2"),
        threadId,
        ...key,
        number: 2,
        watching: true,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-unwatch-2"),
        threadId,
        ...key,
        number: 2,
        watching: false,
      });
      const unwatched = yield* orchestrator.getThreadShell(threadId);
      assert.isUndefined(
        unwatched?.pullRequests?.find((link) => link.number === 2)?.endedWatch?.stoppedAt,
      );
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("shared application data plane", (it) => {
  it.effect("orders retained project transactions and V2 thread transactions in one source", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("runtime-layer-shared-project");
      const threadId = ThreadId.make("runtime-layer-shared-thread");
      const projectInput = {
        commandId: CommandId.make("runtime-layer-shared-project-create"),
        projectId,
        title: "Shared application source",
        workspaceRoot: "/tmp/runtime-layer-shared-project",
      };

      const created = yield* projects.create(projectInput);
      const retried = yield* projects.create(projectInput);
      assert.deepEqual(retried, created);

      const delivered = yield* Queue.unbounded<ApplicationStoredEvent>();
      yield* applicationEvents.streamApplicationEvents().pipe(
        Stream.take(2),
        Stream.runForEach((event) => Queue.offer(delivered, event)),
        Effect.forkScoped,
      );

      const projectEvent = yield* Queue.take(delivered);
      assert.isTrue("aggregateKind" in projectEvent && projectEvent.aggregateId === projectId);

      const threadResult = yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-shared-thread-create"),
        threadId,
        projectId,
        title: "Shared thread",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      const threadEvent = yield* Queue.take(delivered);

      assert.equal(threadEvent.sequence, threadResult.sequence);
      assert.isAbove(threadEvent.sequence, projectEvent.sequence);
      assert.isTrue("aggregateKind" in projectEvent);
      assert.isTrue("event" in threadEvent);
      assert.equal((yield* projects.getById(projectId))._tag, "Some");

      const retainedReceipts = yield* sql<{
        readonly aggregate_kind: string;
        readonly aggregate_id: string;
      }>`
        SELECT aggregate_kind, aggregate_id
        FROM orchestration_command_receipts
        ORDER BY result_sequence ASC
      `;
      assert.deepEqual(retainedReceipts, [
        { aggregate_kind: "project", aggregate_id: projectId },
        { aggregate_kind: "thread", aggregate_id: threadId },
      ]);

      const retiredWrites = yield* sql<{ readonly count: number }>`
        SELECT
          (SELECT COUNT(*) FROM orchestration_v2_events) +
          (SELECT COUNT(*) FROM orchestration_v2_command_receipts) AS count
      `;
      assert.equal(retiredWrites[0]?.count, 0);
    }),
  );
});

it.layer(layerTest)("usage-limit recovery", (it) => {
  it.effect.each([
    "resume",
    "archive",
    "stop",
    "manual-snooze",
    "auto-settle",
    "auto-settle-disabled",
  ] as const)("guards a scheduled usage-limit continuation against %s", (scenario) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const events = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make(`recovery:${scenario}`);
      const projectId = ProjectId.make(`recovery:project:${scenario}`);
      yield* seedProject({
        projectId,
        title: "Recovery project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`recovery:create:${scenario}`),
        threadId,
        projectId,
        title: "Limited thread",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`recovery:message:${scenario}`),
        threadId,
        messageId: MessageId.make(`recovery:message:${scenario}`),
        text: "Work on this.",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const run = projection.runs[0]!;
      const now = yield* DateTime.now;
      const resetAt = DateTime.formatIso(DateTime.add(now, { minutes: 1 }));
      yield* events.write({
        commandId: CommandId.make(`recovery:failure:${scenario}`),
        events: [
          {
            id: EventId.make(`recovery:run:${scenario}`),
            type: "run.updated",
            threadId,
            occurredAt: now,
            payload: { ...run, status: "failed", completedAt: now },
          },
          {
            id: EventId.make(`recovery:error:${scenario}`),
            type: "turn-item.updated",
            threadId,
            occurredAt: now,
            payload: {
              id: TurnItemId.make(`recovery:error:${scenario}`),
              type: "error",
              threadId,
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
                message: "Plan limit reached.",
                code: "usageLimitExceeded",
                retryable: null,
                resetAt,
              },
            },
          },
        ],
      });
      const delegated = scenario === "auto-settle" || scenario === "auto-settle-disabled";
      if (delegated) {
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ autoResumeLimitedThreads: scenario === "auto-settle" });
        yield* Effect.addFinalizer(() =>
          settings.updateSettings({ autoResumeLimitedThreads: false }).pipe(Effect.ignore),
        );
        const parentThreadId = ThreadId.make(`recovery:parent:${scenario}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`recovery:create-parent:${scenario}`),
          threadId: parentThreadId,
          projectId,
          title: "Delegating parent",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        yield* events.write({
          events: [
            {
              id: EventId.make(`recovery:lineage:${scenario}`),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: {
                ...projection.thread,
                lineage: {
                  parentThreadId,
                  rootThreadId: parentThreadId,
                  relationshipToParent: "subagent",
                },
              },
            },
          ],
        });
        const result = yield* orchestrator
          .dispatch({
            type: "thread.auto-settle",
            commandId: CommandId.make(`recovery:settle-before-arm:${scenario}`),
            threadId,
            snapshotAt: now,
          })
          .pipe(Effect.exit);
        assert.equal(result._tag, scenario === "auto-settle" ? "Failure" : "Success");
        const current = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.equal(current.settledOverride, scenario === "auto-settle" ? null : "settled");
        if (scenario === "auto-settle-disabled") return;
      }
      const shell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      )!;
      const arm = limitRecoveryCommand(shell, true, DateTime.toEpochMillis(now), false);
      assert(arm?.type === "thread.metadata.update" && arm.limitRecovery != null);
      const automaticArm = {
        commandId: arm.commandId,
        threadId,
        limitRecovery: arm.limitRecovery,
      };
      yield* orchestrator.autoArmLimitRecovery(automaticArm);
      let armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      )!;
      if (delegated) {
        assert.equal(DateTime.toEpochMillis(armedShell.updatedAt), DateTime.toEpochMillis(now));
        const error = yield* orchestrator
          .dispatch({
            type: "thread.auto-settle",
            commandId: CommandId.make(`recovery:settle-after-arm:${scenario}`),
            threadId,
            snapshotAt: now,
          })
          .pipe(Effect.flip);
        assert(error._tag === "OrchestratorDispatchError");
        assert.equal(error.cause, "The delegated thread is waiting for usage-limit recovery.");
        assert.isTrue(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.autoResume,
        );
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:clear:${scenario}`),
          threadId,
          limitRecovery: null,
        });
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        const restored = (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery;
        assert.deepInclude(restored, { runId: run.id, autoResume: true });
        assert.notEqual(restored?.requestId, arm.commandId);
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        assert.equal(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.requestId,
          restored?.requestId,
        );
        armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
      }
      if (scenario === "manual-snooze") {
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`recovery:manual-snooze:${scenario}`),
          threadId,
          snoozedUntil: resetAt,
        });
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:manual-cancel:${scenario}`),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: false, snooze: false },
        });
        assert.equal(
          DateTime.toEpochMillis(
            (yield* orchestrator.getThreadProjection(threadId)).thread.snoozedUntil!,
          ),
          Date.parse(resetAt),
        );
      }
      yield* TestClock.adjust("1 minute");
      const resume = limitRecoveryCommand(
        armedShell,
        true,
        DateTime.toEpochMillis(yield* DateTime.now),
      );
      assert.isNotNull(resume);
      if (scenario === "archive") {
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`recovery:archive:${scenario}`),
          threadId,
        });
      }
      if (scenario === "stop") {
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(`recovery:stop:${scenario}`),
          threadId,
        });
      }
      const before = yield* orchestrator.getThreadProjection(threadId);
      yield* orchestrator.dispatch(resume!);
      yield* orchestrator.dispatch(resume!);
      const after = yield* orchestrator.getThreadProjection(threadId);
      const resumes = scenario === "resume" || scenario === "auto-settle";
      assert.lengthOf(after.runs, before.runs.length + (resumes ? 1 : 0));
      if (resumes) {
        assert.equal(after.runs.at(-1)?.status, "starting");
      }
    }),
  );

  it.effect.each([
    { name: "no-reset", key: "none", reset: "none", autoResume: true, manualSnooze: false },
    {
      name: "expired-reset",
      key: "expired",
      reset: "expired",
      autoResume: true,
      manualSnooze: false,
    },
    // Global auto-resume off: the per-thread resume of the first limit carries over.
    {
      name: "no-reset under a per-thread resume",
      key: "thread",
      reset: "none",
      autoResume: false,
      manualSnooze: false,
    },
    // Snooze-on-limit on, and the user snoozes longer after the sweep picked the thread.
    {
      name: "expired-reset past a later manual snooze",
      key: "snoozed",
      reset: "expired",
      autoResume: true,
      manualSnooze: true,
    },
  ] as const)("retries a usage-limit continuation the provider refuses with $name", (row) =>
    Effect.gen(function* () {
      const scenario = row.key;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const events = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make(`refused-resume:${scenario}`);
      const projectId = ProjectId.make(`refused-resume:project:${scenario}`);
      yield* seedProject({
        projectId,
        title: "Refused resume project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`refused-resume:create:${scenario}`),
        threadId,
        projectId,
        title: "Limited thread",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`refused-resume:message:${scenario}`),
        threadId,
        messageId: MessageId.make(`refused-resume:message:${scenario}`),
        text: "Work on this.",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      const failRun = (run: OrchestrationV2Run, resetAt: string | null) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make(`refused-resume:run:${run.id}`),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...run, status: "failed", startedAt: now, completedAt: now },
              },
              {
                id: EventId.make(`refused-resume:error:${run.id}`),
                type: "turn-item.updated",
                threadId,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`refused-resume:error:${run.id}`),
                  type: "error",
                  threadId,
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
                    message: "Plan limit reached.",
                    code: "usageLimitExceeded",
                    retryable: null,
                    resetAt,
                  },
                },
              },
            ],
          });
        });
      const candidate = (autoResume: boolean) =>
        Effect.gen(function* () {
          return (yield* projections.getLimitRecoveryCandidates({
            now: yield* DateTime.now,
            autoResume,
            snooze: row.manualSnooze,
          })).find((thread) => thread.id === threadId);
        });
      // One recovery worker sweep at the current test time; `beforeAct` commits after selection.
      const sweep = (
        beforeAct: Effect.Effect<void, Orchestrator.OrchestratorV2Error> = Effect.void,
      ) =>
        Effect.gen(function* () {
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          const thread = yield* candidate(row.autoResume);
          const command =
            thread === undefined
              ? null
              : limitRecoveryCommand(thread, row.autoResume, now, row.manualSnooze);
          yield* beforeAct;
          if (command?.type === "thread.metadata.update" && command.limitRecovery != null) {
            yield* orchestrator.autoArmLimitRecovery({
              commandId: command.commandId,
              threadId,
              limitRecovery: command.limitRecovery,
            });
          } else if (command !== null) {
            yield* orchestrator.dispatch(command);
          }
        });
      const continuationOf = (runId: RunId) =>
        orchestrator
          .getThreadProjection(threadId)
          .pipe(
            Effect.map((projection) =>
              projection.runs.find((run) => run.usageLimitContinuationOfRunId === runId),
            ),
          );
      const advanceTo = (atMs: number) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(`${atMs - DateTime.toEpochMillis(yield* DateTime.now)} millis`);
        });
      // Nothing continues `runId` one tick before `atMs`; a sweep at `atMs` does.
      const continuesAt = (runId: RunId, atMs: number) =>
        Effect.gen(function* () {
          yield* advanceTo(atMs - 1);
          yield* sweep();
          assert.isUndefined(yield* continuationOf(runId), "retried before its deadline");
          yield* advanceTo(atMs);
          yield* sweep();
          const continuation = yield* continuationOf(runId);
          assert.isDefined(continuation, "not retried at its deadline");
          return continuation!;
        });

      const source = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      const resetAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes: 1 }));
      yield* failRun(source, resetAt);
      if (!row.autoResume) {
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`refused-resume:resume-at-reset:${scenario}`),
          threadId,
          limitRecovery: { runId: source.id, resetAt, autoResume: true },
        });
      }
      yield* sweep();
      let refused = yield* continuesAt(source.id, Date.parse(resetAt));

      // Three refusals in a row retry after 2, 5 and 15 minutes; the fourth gives up.
      for (const minutes of [2, 5, 15, null]) {
        yield* TestClock.adjust("6 seconds");
        // Codex reports no reset; a probe can report the window that just expired.
        yield* failRun(refused, row.reset === "none" ? null : resetAt);
        let retryAt = DateTime.toEpochMillis(yield* DateTime.now) + (minutes ?? 0) * 60_000;
        if (row.manualSnooze && minutes === 2) {
          const snoozedUntil = retryAt + 60 * 60_000;
          yield* sweep(
            orchestrator
              .dispatch({
                type: "thread.snooze",
                commandId: CommandId.make(`refused-resume:manual-snooze:${scenario}`),
                threadId,
                snoozedUntil: DateTime.formatIso(DateTime.makeUnsafe(snoozedUntil)),
              })
              .pipe(Effect.asVoid),
          );
          const { thread } = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(thread.limitRecovery?.runId, refused.id);
          assert.equal(DateTime.toEpochMillis(thread.snoozedUntil!), snoozedUntil);
          yield* advanceTo(retryAt);
          yield* sweep();
          assert.isUndefined(yield* continuationOf(refused.id), "retried during a manual snooze");
          retryAt = snoozedUntil;
        } else {
          yield* sweep();
        }
        if (minutes === null) {
          assert.notStrictEqual(
            (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.runId,
            refused.id,
          );
          yield* TestClock.adjust("20 minutes");
          assert.isUndefined(yield* candidate(true), "a gave-up thread stays a candidate");
          assert.isUndefined(yield* candidate(false), "a gave-up thread stays a candidate");
          yield* sweep();
          assert.isUndefined(yield* continuationOf(refused.id));
        } else {
          refused = yield* continuesAt(refused.id, retryAt);
        }
      }
    }),
  );
});

const queueResumeDisabledInstanceProjectId = ProjectId.make(
  "project:queue-resume-disabled-instance",
);

const layerQueueResumeDisabledInstanceTest = Layer.mergeAll(
  RuntimeLayer.layer,
  RuntimeLayer.layerEventSink,
  ProjectStore.layer,
  ProjectionStore.layer,
  EffectOutbox.layer,
  ThreadCommandExecutor.layer,
).pipe(
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(layerProjectServiceTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provide(
    ServerSettings.layerTest({
      providerInstances: {
        [alternateInstanceId]: { driver: "codex", enabled: true },
      },
      projectSettingsOverrides: {
        [queueResumeDisabledInstanceProjectId]: {
          providerInstances: { [alternateInstanceId]: { enabled: false } },
        },
      },
    }),
  ),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

it.layer(layerQueueResumeDisabledInstanceTest)(
  "queue.resume on a project-disabled instance",
  (it) => {
    it.effect(
      "holds a queued run instead of starting it on an instance the project turned off",
      () =>
        Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const events = yield* EventSink.EventSinkV2;
          const threadId = ThreadId.make("queue-resume-disabled-instance-thread");
          const queuedModelSelection = {
            instanceId: alternateInstanceId,
            model: "gpt-5.5",
          } satisfies ModelSelection;

          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:create`),
            threadId,
            projectId: queueResumeDisabledInstanceProjectId,
            title: "Queue resume disabled instance",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:message:active`),
            threadId,
            messageId: MessageId.make(`${threadId}:message:active`),
            text: "Active",
            attachments: [],
            dispatchMode: { type: "defer_start" },
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:message:queued`),
            threadId,
            messageId: MessageId.make(`${threadId}:message:queued`),
            text: "Queued",
            attachments: [],
            modelSelection: queuedModelSelection,
            dispatchMode: { type: "queue_after_active" },
          });

          const before = yield* orchestrator.getThreadProjection(threadId);
          const activeRun = before.runs.find((run) => run.status !== "queued")!;
          const queuedRun = before.runs.find((run) => run.status === "queued")!;
          const now = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make(`${threadId}:active-completed`),
                type: "run.updated",
                threadId,
                runId: activeRun.id,
                occurredAt: now,
                payload: { ...activeRun, status: "completed", completedAt: now },
              },
            ],
          });

          yield* orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make(`${threadId}:resume`),
            threadId,
          });

          const resumed = yield* orchestrator.getThreadProjection(threadId);
          const resumedQueuedRun = resumed.runs.find((run) => run.id === queuedRun.id);
          assert.equal(
            resumedQueuedRun?.status,
            "queued",
            "a disabled instance must not start the queued run",
          );
          assert.isTrue(
            resumedQueuedRun?.queueHeld,
            "a refused resume re-holds the queue instead of leaving it looking resumable",
          );
        }),
    );

    it.effect("rejects Send now on a queued run whose instance the project turned off", () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const events = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make("queued-run-start-disabled-instance-thread");

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: queueResumeDisabledInstanceProjectId,
          title: "Send now disabled instance",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message:active`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:active`),
          text: "Active",
          attachments: [],
          dispatchMode: { type: "defer_start" },
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message:queued`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:queued`),
          text: "Queued",
          attachments: [],
          modelSelection: { instanceId: alternateInstanceId, model: "gpt-5.5" },
          dispatchMode: { type: "queue_after_active" },
        });

        const before = yield* orchestrator.getThreadProjection(threadId);
        const activeRun = before.runs.find((run) => run.status !== "queued")!;
        const queuedRun = before.runs.find((run) => run.status === "queued")!;
        const now = yield* DateTime.now;
        yield* events.write({
          events: [
            {
              id: EventId.make(`${threadId}:active-interrupted`),
              type: "run.updated",
              threadId,
              runId: activeRun.id,
              occurredAt: now,
              payload: { ...activeRun, status: "interrupted", completedAt: now },
            },
          ],
        });

        const rejected = yield* orchestrator
          .dispatch({
            type: "queued-run.start",
            commandId: CommandId.make(`${threadId}:send-now`),
            threadId,
            runId: queuedRun.id,
          })
          .pipe(Effect.flip);
        assert.include(String(rejected.cause), alternateInstanceId);

        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(after.runs.find((run) => run.id === queuedRun.id)?.status, "queued");
      }),
    );
  },
);

const layerTransferOwners = Layer.mergeAll(
  // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
  Layer.mock(HandoffGit.GitManager)({
    observeHandoffWorkspace: () => Effect.die("Configure fake Git owner"),
  }),
  // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
  Layer.mock(CheckpointStore.CheckpointStore)({ isGitRepository: () => Effect.succeed(false) }),
);
const makeTransferTestLayer = (
  sqlite: typeof SqlitePersistence.layerMemory | ReturnType<typeof SqlitePersistence.layerFromPath>,
  continueThreadsAfterServerUpdate = false,
  terminalLayer: Layer.Layer<
    TerminalManager.TerminalManager,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | ServerConfig.ServerConfig
    | SqlClient.SqlClient
    | ChildProcessSpawner.ChildProcessSpawner
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
  > = Layer.mock(TerminalManager.TerminalManager)({
    observeHandoff: () => Effect.succeed([]),
  }),
) =>
  Layer.mergeAll(
    RuntimeLayer.layer,
    RuntimeLayer.layerEventSink,
    RuntimeLayer.layerEventInfrastructure,
    ProjectStore.layer,
    ProjectionStore.layer,
    EffectOutbox.layer,
    ThreadCommandExecutor.layer,
    ActivityLedger.layer,
    EventStore.layerFromOrchestrationEventStore.pipe(
      Layer.provide(RuntimeLayer.layerEventInfrastructure),
    ),
    CommandReceiptStore.layerFromApplicationReceipts.pipe(
      Layer.provide(RuntimeLayer.layerEventInfrastructure),
    ),
  ).pipe(
    Layer.provideMerge(Layer.merge(layerTransferOwners, terminalLayer)),
    Layer.provide(
      Layer.succeed(ProviderStart.ProviderTurnStartModels, {
        getProviders: Effect.succeed([
          {
            instanceId: modelSelection.instanceId,
            models: [
              {
                slug: modelSelection.model,
                name: "Inert fixture",
                capabilities: {
                  optionDescriptors: [
                    {
                      id: "reasoningEffort",
                      type: "select",
                      label: "Effort",
                      role: "reasoning",
                      options: [{ id: "high", label: "High" }],
                    },
                  ],
                },
              },
            ],
          },
        ] as never),
      }),
    ),
    Layer.provide(McpSessionRegistryTestkit.layer),
    Layer.provide(McpProviderSessions.layer),
    Layer.provide(layerGitWorkflowTest),
    Layer.provide(layerProjectServiceTest),
    Layer.provide(sqlite),
    Layer.provide(layerServerConfig),
    Layer.provide(ServerSettings.layerTest({ continueThreadsAfterServerUpdate })),
    Layer.provide(layerTestProviderInstanceRegistry),
    Layer.provideMerge(layerPlatformTest),
  );

const layerTransferTest = makeTransferTestLayer(SqlitePersistence.layerMemory);

const configureGuardedHandoffOwners = Effect.fn("test.configureGuardedHandoffOwners")(function* (
  key: string,
  cwd: string,
  selection: ModelSelection,
) {
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const git = yield* HandoffGit.GitManager;
  const now = yield* DateTime.now;
  const workspace: { -readonly [K in keyof HandoffWorkspace]: HandoffWorkspace[K] } = {
    root: cwd,
    branch: "feature",
    head: "fake-head",
    status: "",
    indexDiff: "",
    worktreeDiff: "",
    untracked: "",
    submodules: "",
    checkpointRef: null,
    checkpointCommit: null,
    checkpointMatches: null,
    checkpointError: null,
  };
  const availability = {
    cold: false,
    completeAppOwnedCoverage: false,
    loseAppOwnedCoverageOnOpen: false,
    reportsPendingWork: false,
  };
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi
        .spyOn(git, "observeHandoffWorkspace")
        .mockImplementation(() =>
          Effect.suspend(() =>
            availability.cold
              ? Effect.die("Physical owner unavailable before the start worker")
              : Effect.succeed(workspace),
          ),
        ),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const observe = sessions.observeHandoffSession;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(sessions, "observeHandoffSession").mockImplementation((id) =>
        observe(id).pipe(
          Effect.map((live) =>
            Option.isSome(live)
              ? live
              : Option.some({
                  idleGeneration: 1,
                  busyTurns: [],
                  runtime: {
                    providerSessionId: id,
                    instanceId: selection.instanceId,
                    driver,
                    hasPendingBackgroundWork: Effect.sync(() => availability.reportsPendingWork),
                    hasPendingBackgroundWorkForThread: () =>
                      Effect.sync(() => availability.reportsPendingWork),
                    ...(availability.completeAppOwnedCoverage
                      ? {
                          handoffReadinessCoverage: {
                            scope: "all-app-owned-work",
                            nativeSubagents: true,
                            detachedTasks: true,
                          },
                        }
                      : {}),
                  } as never,
                }),
          ),
        ),
      ),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const starts: ProviderAdapter.ProviderAdapterTurnInput[] = [];
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(orchestrationAdapter, "openSession").mockImplementation((input) =>
        Effect.succeed({
          instanceId: selection.instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: selection.instanceId,
            status: "ready",
            cwd,
            model: selection.model,
            capabilities: CodexProviderCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.never,
          hasPendingBackgroundWork: Effect.sync(() => availability.reportsPendingWork),
          hasPendingBackgroundWorkForThread: () =>
            Effect.sync(() => availability.reportsPendingWork),
          ...(availability.completeAppOwnedCoverage && !availability.loseAppOwnedCoverageOnOpen
            ? {
                handoffReadinessCoverage: {
                  scope: "all-app-owned-work",
                  nativeSubagents: true,
                  detachedTasks: true,
                },
              }
            : {}),
          ensureThread: (ensure: ProviderAdapter.ProviderAdapterEnsureThreadInput) =>
            Effect.succeed({
              ...ensure.existingProviderThread!,
              providerSessionId: input.providerSessionId,
              nativeThreadRef: {
                driver,
                nativeId: `inert-successor-${ensure.threadId}`,
                strength: "strong" as const,
              },
            }),
          resumeThread: (
            resume: Parameters<ProviderAdapter.ProviderAdapterSessionRuntime["resumeThread"]>[0],
          ) => Effect.succeed(resume.providerThread),
          startTurn: (turn: ProviderAdapter.ProviderAdapterTurnInput) =>
            Effect.sync(() => {
              starts.push(turn);
            }),
          resumeTurn: () => Effect.void,
          compactThread: () => Effect.void,
          steerTurn: () => Effect.void,
          interruptTurn: () => Effect.void,
          unloadThread: () => Effect.void,
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused inert snapshot"),
          rollbackThread: () => Effect.die("unused inert rollback"),
          forkThread: () => Effect.die("unused inert fork"),
        } satisfies ProviderAdapter.ProviderAdapterSessionRuntime),
      ),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  return { sessions, git, now, workspace, starts, availability };
});

const decodeProducerFixtureRun = Schema.decodeEffect(OrchestrationV2RunSchema);

const setupGuardedHandoff = Effect.fn("test.setupGuardedHandoff")(function* (
  key: string,
  autoAccept = true,
  withChild = false,
  retainedCwd?: string,
  beforeReview?: (
    sourceId: ThreadId,
    childId: ThreadId,
    cwd: string,
  ) => Effect.Effect<void, TerminalError>,
  persistReadySessions = false,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sink = yield* EventSink.EventSinkV2;
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  const ledger = yield* ActivityLedger.ActivityLedger;
  const fs = yield* FileSystem.FileSystem;
  const cwd =
    retainedCwd ?? (yield* fs.makeTempDirectoryScoped({ prefix: "guarded-handoff-fixture-" }));
  const sourceId = ThreadId.make(`guarded-${key}-source`);
  const projectId = ProjectId.make(`guarded-${key}-project`);
  const selection = { ...modelSelection, options: [{ id: "reasoningEffort", value: "high" }] };
  const { sessions, git, now, workspace, starts, availability } =
    yield* configureGuardedHandoffOwners(key, cwd, selection);
  yield* seedProject({
    projectId,
    title: "Guarded fixture",
    workspaceRoot: cwd,
    defaultModelSelection: selection,
    createdAt: DateTime.formatIso(now),
  });
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`guarded-${key}-create`),
    threadId: sourceId,
    projectId,
    createdBy: "user",
    creationSource: "web",
    title: "Guarded fixture",
    modelSelection: selection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feature",
    worktreePath: cwd,
  });
  if (key === "positive-fork") {
    const parentId = ThreadId.make("ui-fork-parent");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("ui-fork-parent-create"),
      threadId: parentId,
      projectId,
      title: "Fork parent",
      modelSelection: selection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "feature",
      worktreePath: cwd,
      createdBy: "user",
      creationSource: "web",
    });
    const thread = (yield* orchestrator.getThreadProjection(sourceId)).thread;
    yield* sink.write({
      events: [
        {
          id: EventId.make("fork-lineage"),
          type: "thread.metadata-updated",
          threadId: sourceId,
          occurredAt: now,
          payload: {
            ...thread,
            lineage: {
              parentThreadId: parentId,
              rootThreadId: parentId,
              relationshipToParent: "fork",
            },
          },
        },
      ],
    });
  }
  const sourceProvider = yield* decodeHandoffFixtureProvider({
    id: `guarded-${key}-provider`,
    driver: "codex",
    providerInstanceId: selection.instanceId,
    providerSessionId: IdAllocator.derive.providerSession({
      providerInstanceId: selection.instanceId,
    }),
    appThreadId: sourceId,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: null,
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    createdAt: now,
    updatedAt: now,
  });
  yield* sink.write({
    events: [
      {
        id: EventId.make(`guarded-${key}-provider-event`),
        type: "provider-thread.updated",
        threadId: sourceId,
        occurredAt: now,
        payload: sourceProvider,
      },
    ],
  });
  const submitted = yield* CoreHandoff.submitHandoff(sourceId, {
    goal: "Guarded fixture",
    decisions: [],
    state: { branch: "feature", commits: [], verified: [] },
    deadEnds: [],
    next: "Remain inert",
    pointers: [],
  });
  const childId = ThreadId.make(`guarded-${key}-child`);
  if (withChild) {
    const sourceThread = (yield* orchestrator.getThreadProjection(sourceId)).thread;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`${key}-child`),
          type: "thread.created",
          threadId: childId,
          occurredAt: now,
          payload: {
            ...sourceThread,
            id: childId,
            title: "Settled child fixture",
            lineage: {
              parentThreadId: sourceId,
              rootThreadId: sourceId,
              relationshipToParent: "subagent",
            },
          },
        },
        {
          id: EventId.make(`${key}-child-provider`),
          type: "provider-thread.updated",
          threadId: childId,
          occurredAt: now,
          payload: {
            ...sourceProvider,
            id: ProviderThreadId.make(`${key}-child-provider`),
            appThreadId: childId,
            providerSessionId: ProviderSessionId.make(`${key}-child-session`),
          },
        },
        {
          id: EventId.make(`${key}-child-owner`),
          type: "subagent.updated",
          threadId: sourceId,
          occurredAt: now,
          payload: {
            id: NodeId.make(`${key}-task`),
            threadId: sourceId,
            runId: null,
            parentNodeId: NodeId.make(`${key}-parent`),
            origin: "app_owned",
            createdBy: "agent",
            driver,
            providerInstanceId: selection.instanceId,
            providerThreadId: sourceProvider.id,
            childThreadId: childId,
            nativeTaskRef: null,
            prompt: "Settled fake child",
            title: "Settled fake child",
            model: null,
            status: "completed",
            result: "Settled",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          },
        },
      ],
    });
  }
  if (persistReadySessions) {
    yield* sink.write({
      events: [sourceId, ...(withChild ? [childId] : [])].map((id) => ({
        id: EventId.make(`guarded-${id}-ready-session`),
        type: "provider-session.attached" as const,
        threadId: id,
        occurredAt: now,
        payload: {
          id:
            id === sourceId
              ? sourceProvider.providerSessionId!
              : ProviderSessionId.make(`${key}-child-session`),
          driver,
          providerInstanceId: selection.instanceId,
          status: "ready" as const,
          cwd,
          model: selection.model,
          capabilities: CodexProviderCapabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
      })),
    });
  }
  if (beforeReview !== undefined) yield* beforeReview(sourceId, childId, cwd);
  const snapshot = yield* queryHandoffReadiness(sourceId);
  assert.equal(snapshot.classification, "manual_review");
  const review = yield* requestHandoffApproval(sourceId, snapshot.generation);
  const session = {
    sessionId: AuthSessionId.make("guarded-client"),
    subject: "paired-client",
    method: "browser-session-cookie" as const,
    scopes: [AuthOrchestrationOperateScope],
  };
  const accept = withAuthenticatedHandoffResponse(
    session,
    orchestrator.dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(`guarded-${key}-accept`),
      threadId: sourceId,
      requestId: review.requestId,
      decision: "accept",
      handoffGeneration: review.generation,
    }),
  );
  if (autoAccept) yield* accept;
  const admission = yield* TransferAdmission.HandoffTransferAdmission;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const parked = Option.getOrThrow(yield* outbox.get(`core-handoff:${sourceId}`));
  if (parked.request.type !== "thread.handoff") return yield* Effect.die("Wrong fixture request");
  const prepare = {
    type: "handoff.transfer.prepare" as const,
    commandId: CommandId.make(`handoff-transfer:${review.requestId}:prepare`),
    threadId: sourceId,
    requestId: review.requestId,
    generation: review.generation,
  };
  const reverse = {
    type: "handoff.transfer.reverse" as const,
    commandId: CommandId.make(`handoff-transfer:${review.requestId}:reverse`),
    threadId: sourceId,
    requestId: review.requestId,
    generation: review.generation,
  };
  return {
    orchestrator,
    threads,
    sink,
    worker,
    sessions,
    git,
    ledger,
    cwd,
    now,
    sourceId,
    childId,
    projectId,
    selection,
    workspace,
    starts,
    availability,
    submitted,
    snapshot,
    review,
    session,
    accept,
    admission,
    outbox,
    request: parked.request,
    prepare,
    reverse,
  };
});

const encodeGuardedDetail = Schema.encodeSync(ThreadProjectionSchema);
const decodeGuardedDetail = Schema.decodeSync(ThreadProjectionSchema);
const readGuardedDetail = (projection: ThreadProjectionSchema) =>
  decodeGuardedDetail(encodeGuardedDetail(projectThreadProjectionForWire(projection)));

const guardedHandoffClient = Effect.fn("test.guardedHandoffClient")(function* (
  session: AuthenticatedSession,
) {
  const context =
    yield* Effect.context<
      Effect.Services<ReturnType<typeof ThreadMessageIntake.dispatchCommand>>
    >();
  const method = ORCHESTRATION_V2_WS_METHODS.dispatchCommand;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES, typeof method> =>
        tag !== method,
    ),
  );
  const client = yield* RpcTest.makeClient(group).pipe(
    Effect.provide(
      Layer.merge(
        group.toLayerHandler(method, (command) =>
          withAuthenticatedHandoffResponse(
            session,
            ThreadMessageIntake.dispatchCommand(command, { managesProviders: true }),
          ).pipe(
            Effect.provide(context),
            Effect.map(({ sequence }) => ({ sequence })),
            Effect.mapError(
              (cause) =>
                new OrchestrationV2DispatchCommandError({
                  commandId: command.commandId,
                  commandType: command.type,
                  message:
                    userFacingDispatchErrorMessage(cause) ??
                    "Failed to dispatch orchestration V2 command",
                }),
            ),
          ),
        ),
        RpcAuthorization.layer(session.scopes),
      ),
    ),
  );
  return client[method];
});

it.layer(Layer.empty)(
  "guarded handoff SQLite with fake physical owners and inert provider",
  (it) => {
    it.effect.each(["decision", "prepare", "ledger", "ack"] as const)(
      "guarded handoff file SQLite reopens after %s loss with one durable owner",
      (phase) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const directory = yield* fs.makeTempDirectoryScoped({ prefix: "handoff-reopen-" });
          const cwd = path.join(directory, "workspace");
          yield* fs.makeDirectory(cwd);
          const filename = path.join(directory, "state.sqlite");
          const saved = yield* Effect.scoped(
            Effect.gen(function* () {
              const f = yield* setupGuardedHandoff(`reopen-${phase}`, true, false, cwd);
              if (phase === "prepare") yield* f.orchestrator.dispatch(f.prepare);
              if (phase === "ledger") {
                const append = f.ledger.append;
                using _failure = vi
                  .spyOn(f.ledger, "append")
                  .mockImplementation(() =>
                    Effect.fail(new ActivityLedgerError({ message: "Injected ledger loss" })),
                  );
                yield* CoreHandoff.deliverHandoff(f.request).pipe(Effect.flip);
                assert.isTrue(append !== undefined);
              }
              if (phase === "ack") {
                yield* CoreHandoff.deliverHandoff(f.request).pipe(
                  Effect.andThen(Effect.fail("lost acknowledgement")),
                  Effect.exit,
                );
              }
              const claim = yield* f.outbox.claimNext({ workerId: "lost-process" });
              assert.isTrue(Option.isSome(claim));
              assert.isEmpty(f.starts);
              return {
                sourceId: f.sourceId,
                projectId: f.projectId,
                successorId: f.submitted.successorThreadId,
                selection: f.selection,
                request: f.request,
              };
            }).pipe(
              Effect.provide(makeTransferTestLayer(SqlitePersistence.layerFromPath(filename))),
            ),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { starts } = yield* configureGuardedHandoffOwners(
                `reopen-${phase}`,
                cwd,
                saved.selection,
              );
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const outbox = yield* EffectOutbox.EffectOutboxV2;
              const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
              const ledger = yield* ActivityLedger.ActivityLedger;
              yield* outbox.reconcileAfterProcessLoss;
              yield* Effect.all(
                [
                  CoreHandoff.deliverHandoff(saved.request),
                  CoreHandoff.deliverHandoff(saved.request),
                ],
                { concurrency: "unbounded" },
              );
              const secondWorker = yield* EffectWorker.OrchestrationEffectWorkerV2.pipe(
                Effect.provide(EffectWorker.layerWithOptions({ workerId: "second-reopen-worker" })),
              );
              yield* Effect.all([worker.drain(), secondWorker.drain()], {
                concurrency: "unbounded",
              });
              const source = (yield* orchestrator.getThreadProjection(saved.sourceId)).thread;
              const successor = yield* orchestrator.getThreadProjection(saved.successorId);
              const providerEffect = yield* outbox.get(
                `effect:handoff-transfer:${source.handoffTransfer?.requestId}:release:provider-turn.start:${source.handoffTransfer?.runId}`,
              );
              assert.equal(
                source.handoffTransfer?.state,
                "started",
                `${successor.runs[0]?.status}: ${Option.isSome(providerEffect) ? (providerEffect.value.lastError ?? providerEffect.value.status) : "no-effect"}`,
              );
              assert.equal(source.settledOverride, "settled");
              assert.lengthOf(successor.messages, 1);
              assert.lengthOf(successor.runs, 1);
              assert.lengthOf(starts, 1);
              const sink = yield* EventSink.EventSinkV2;
              const preparedEvents = yield* sink
                .readByCommandId({
                  commandId: CommandId.make(
                    `handoff-transfer:${source.handoffTransfer!.requestId}:prepare`,
                  ),
                })
                .pipe(Stream.runCollect);
              assert.lengthOf(
                preparedEvents.filter((row) => row.event.type === "thread.created"),
                1,
              );
              assert.lengthOf(
                preparedEvents.filter((row) => row.event.type === "run.created"),
                1,
              );
              assert.lengthOf(
                preparedEvents.filter(
                  (row) =>
                    row.event.type === "message.updated" && row.event.payload.role === "user",
                ),
                1,
              );
              assert.equal(successor.thread.worktreePath, cwd);
              assert.equal(successor.thread.branch, "feature");
              assert.deepEqual(starts[0]?.modelSelection, saved.selection);
              assert.lengthOf(
                yield* ledger.list({ projectId: saved.projectId, kinds: ["handoff"], limit: 10 }),
                1,
              );
            }).pipe(
              Effect.provide(makeTransferTestLayer(SqlitePersistence.layerFromPath(filename))),
            ),
          );
        }).pipe(Effect.provide(layerPlatformTest), Effect.scoped),
    );

    it.effect.each([
      ...[false, true].flatMap((enabled) =>
        (["pending", "before-claim", "after-claim"] as const).map((phase) => ({
          enabled,
          phase,
          drift: "none" as const,
        })),
      ),
      ...(["source", "child", "shared-after-recovery", "foreign-on-loss"] as const).map(
        (drift) => ({
          enabled: false,
          phase: "pending" as const,
          drift,
        }),
      ),
    ])(
      "guarded handoff startup reconciles $phase with continuation=$enabled and drift=$drift",
      ({ enabled, phase, drift }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "handoff-runtime-reopen-" });
          const cwd = path.join(dir, "workspace");
          yield* fs.makeDirectory(cwd);
          const testLayer = () =>
            makeTransferTestLayer(
              SqlitePersistence.layerFromPath(path.join(dir, "state.sqlite")),
              enabled,
            );
          const key = `actual-startup-${phase}-${enabled}-${drift}`;
          const saved = yield* Effect.scoped(
            Effect.gen(function* () {
              const f = yield* setupGuardedHandoff(key, true, true, cwd, undefined, true);
              yield* CoreHandoff.deliverHandoff(f.request);
              for (const workerId of ["lost-startup-source", "lost-startup-review"]) {
                const row = Option.getOrThrow(yield* f.outbox.claimNext({ workerId }));
                assert.equal(row.request.type, "thread.handoff");
                assert.isTrue(yield* f.outbox.succeed({ effectId: row.id, workerId }));
              }
              const pair = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
                .handoffTransfer!;
              const releaseId = `effect:handoff-transfer:${pair.requestId}:release:provider-turn.start:${pair.runId}`;
              if (phase !== "pending") {
                const row = Option.getOrThrow(
                  yield* f.outbox.claimNext({ workerId: "lost-provider" }),
                );
                assert.equal(row.id, releaseId);
                const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
                if (phase === "before-claim") {
                  const paused = yield* Deferred.make<void>();
                  using _pause = vi
                    .spyOn(f.admission, "start")
                    .mockImplementation(() =>
                      Deferred.succeed(paused, undefined).pipe(Effect.andThen(Effect.never)),
                    );
                  const running = yield* executor
                    .execute(row)
                    .pipe(Effect.forkChild({ startImmediately: true }));
                  yield* Effect.raceFirst(
                    Deferred.await(paused),
                    Fiber.join(running).pipe(
                      Effect.andThen(Effect.fail("provider never reached admission")),
                    ),
                  );
                  yield* Fiber.interrupt(running);
                } else yield* executor.execute(row);
                const successor = yield* f.orchestrator.getThreadProjection(pair.successorThreadId);
                assert.equal(successor.runs[0]?.status, "running");
                assert.isEmpty(successor.providerTurns);
                assert.lengthOf(f.starts, phase === "after-claim" ? 1 : 0);
                assert.equal(
                  (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer
                    ?.state,
                  phase === "after-claim" ? "started" : "released",
                );
              }
              for (const ownerId of [f.sourceId, f.childId]) {
                const { providerSessions } = yield* f.orchestrator.getThreadProjection(ownerId);
                assert.deepEqual(
                  providerSessions.map((session) => session.status),
                  ["ready"],
                );
              }
              if (drift === "source" || drift === "child") {
                const threadId = drift === "source" ? f.sourceId : f.childId;
                const { providerSessions } = yield* f.orchestrator.getThreadProjection(threadId);
                yield* f.sink.write({
                  events: [
                    {
                      id: EventId.make(`${key}-unrelated`),
                      type: "provider-session.updated",
                      threadId,
                      occurredAt: f.now,
                      payload: providerSessions[0]!,
                    },
                  ],
                });
              }
              return { pair, releaseId, selection: f.selection, childId: f.childId };
            }).pipe(Effect.provide(testLayer())),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { starts, availability, git } = yield* configureGuardedHandoffOwners(
                key,
                cwd,
                saved.selection,
              );
              const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
              const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const outbox = yield* EffectOutbox.EffectOutboxV2;
              const { pair, releaseId } = saved;
              // Startup should reserve bounded recovery even while the physical owner is cold.
              const physicalRead = vi.mocked(git.observeHandoffWorkspace);
              availability.cold = true;
              yield* recovery.recover;
              availability.cold = false;
              assert.equal(physicalRead.mock.calls.length, 0);
              for (const ownerId of [pair.sourceThreadId, saved.childId]) {
                const { providerSessions } = yield* orchestrator.getThreadProjection(ownerId);
                assert.deepEqual(
                  providerSessions.map((session) => session.status),
                  ["stopped"],
                );
              }
              const recovered = (yield* orchestrator.getThreadProjection(pair.sourceThreadId))
                .thread.handoffTransfer;
              const startBeforeDrain = (yield* orchestrator.getThreadProjection(
                pair.successorThreadId,
              )).runs[0];
              const lost = Option.getOrThrow(yield* outbox.get(releaseId));
              assert.equal(lost.status, "cancelled");
              assert.isEmpty(
                yield* outbox.listByCommandId(
                  CommandId.make(`command:restart-resend:${pair.runId}`),
                ),
              );
              assert.isTrue(
                Option.isNone(yield* outbox.get(`effect:restart-continuation:${pair.runId}`)),
              );
              if (drift === "source" || drift === "child") {
                assert.equal(recovered?.state, "released");
                assert.isUndefined(recovered?.recoveryCount);
                yield* worker.drain();
                assert.isEmpty(starts);
                return;
              }
              if (phase === "after-claim") {
                assert.equal(recovered?.state, "started");
                assert.isUndefined(recovered?.recoveryCount);
                assert.equal(startBeforeDrain?.status, "cancelled");
                const admission = yield* TransferAdmission.HandoffTransferAdmission;
                assert.equal(
                  (yield* admission.start(pair.successorThreadId, pair.runId).pipe(Effect.flip))
                    .stage,
                  "initial-start-already-claimed",
                );
              } else {
                assert.equal(lost.lastError, EffectOutbox.HANDOFF_PROCESS_LOSS_REASON);
                assert.equal(recovered?.state, "released");
                assert.equal(recovered?.recoveryCount, 1);
                assert.equal(startBeforeDrain?.status, "starting");
                const replacement = Option.getOrThrow(
                  yield* outbox.get(
                    `effect:handoff-transfer:${pair.requestId}:recover:1:provider-turn.start:${pair.runId}`,
                  ),
                );
                assert.equal(replacement.status, "pending");
              }
              if (drift === "shared-after-recovery" || drift === "foreign-on-loss") {
                const sink = yield* EventSink.EventSinkV2;
                const { providerSessions } = yield* orchestrator.getThreadProjection(
                  pair.sourceThreadId,
                );
                yield* sink.write({
                  events: [
                    {
                      id: EventId.make(`${key}-unrelated-shared-session`),
                      type: "provider-session.updated",
                      threadId: pair.successorThreadId,
                      occurredAt: yield* DateTime.now,
                      payload: providerSessions[0]!,
                    },
                  ],
                });
                if (drift === "foreign-on-loss") {
                  yield* recovery.recover;
                  const replacementId = TransferAdmission.handoffStartEffectId({
                    ...pair,
                    recoveryCount: 1,
                  });
                  const lostReplacement = Option.getOrThrow(yield* outbox.get(replacementId));
                  assert.equal(lostReplacement.lastError, EffectOutbox.HANDOFF_PROCESS_LOSS_REASON);
                }
                yield* worker.drain();
                assert.isEmpty(starts);
                const guarded = (yield* orchestrator.getThreadProjection(pair.sourceThreadId))
                  .thread.handoffTransfer;
                assert.equal(guarded?.state, "released");
                assert.equal(guarded?.recoveryCount, 1);
                assert.isUndefined(guarded?.parkedRecovery);
                return;
              }
              yield* worker.drain();
              const successor = yield* orchestrator.getThreadProjection(pair.successorThreadId);
              assert.lengthOf(successor.messages, 1);
              assert.deepEqual(
                successor.runs.map((run) => run.id),
                [pair.runId],
              );
              assert.lengthOf(starts, phase === "after-claim" ? 0 : 1);
              assert.lengthOf(physicalRead.mock.calls, phase === "after-claim" ? 0 : 2);
              assert.equal(
                (yield* orchestrator.getThreadProjection(pair.sourceThreadId)).thread
                  .handoffTransfer?.state,
                "started",
              );
            }).pipe(Effect.provide(testLayer())),
          );
        }).pipe(Effect.provide(layerPlatformTest), Effect.scoped),
    );

    it.effect.each(["reverse", "stop"] as const)(
      "guarded handoff parks after the first replacement bootstraps, then handles %s",
      (resolution) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "handoff-replacement-loss-" });
          const cwd = path.join(dir, "workspace");
          yield* fs.makeDirectory(cwd);
          const testLayer = () =>
            makeTransferTestLayer(
              SqlitePersistence.layerFromPath(path.join(dir, "state.sqlite")),
              true,
            );
          const key = "replacement-loss";
          const saved = yield* Effect.scoped(
            Effect.gen(function* () {
              const f = yield* setupGuardedHandoff(key, true, true, cwd, undefined, true);
              yield* CoreHandoff.deliverHandoff(f.request);
              for (const workerId of ["lost-replacement-source", "lost-replacement-review"]) {
                const row = Option.getOrThrow(yield* f.outbox.claimNext({ workerId }));
                assert.equal(row.request.type, "thread.handoff");
                assert.isTrue(yield* f.outbox.succeed({ effectId: row.id, workerId }));
              }
              const pair = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
                .handoffTransfer!;
              const source = yield* f.orchestrator.getThreadProjection(f.sourceId);
              return {
                pair,
                selection: f.selection,
                session: f.session,
                sharedSessionId: source.providerSessions[0]!.id,
              };
            }).pipe(Effect.provide(testLayer())),
          );
          const bootstrap = yield* Effect.scoped(
            Effect.gen(function* () {
              const { starts } = yield* configureGuardedHandoffOwners(key, cwd, saved.selection);
              const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
              yield* recovery.recover;
              const { pair } = saved;
              const outbox = yield* EffectOutbox.EffectOutboxV2;
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const admission = yield* TransferAdmission.HandoffTransferAdmission;
              const sink = yield* EventSink.EventSinkV2;
              const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
              const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
              const replacement = (yield* orchestrator.getThreadProjection(pair.sourceThreadId))
                .thread.handoffTransfer!;
              assert.equal(replacement.recoveryCount, 1);
              const row = Option.getOrThrow(
                yield* outbox.claimNext({ workerId: "lost-replacement" }),
              );
              assert.equal(row.id, TransferAdmission.handoffStartEffectId(replacement));
              const paused = yield* Deferred.make<void>();
              using _pause = vi
                .spyOn(admission, "start")
                .mockImplementation(() =>
                  Deferred.succeed(paused, undefined).pipe(Effect.andThen(Effect.never)),
                );
              const running = yield* executor
                .execute(row)
                .pipe(Effect.forkChild({ startImmediately: true }));
              yield* Effect.raceFirst(
                Deferred.await(paused),
                Fiber.join(running).pipe(
                  Effect.andThen(Effect.fail("replacement never reached admission")),
                ),
              );
              const rows = yield* sink
                .readByCommandId({
                  commandId: TransferAdmission.handoffProviderOpenCommand(replacement),
                })
                .pipe(Stream.runCollect);
              const ready = rows.find(
                ({ event }) =>
                  event.type === "provider-session.updated" &&
                  event.threadId === pair.successorThreadId &&
                  event.payload.id === saved.sharedSessionId &&
                  event.payload.status === "ready",
              );
              assert.isDefined(ready);
              assert.isFalse(
                Option.exists(
                  yield* receipts.getByCommandId(
                    CommandId.make(`handoff-transfer:${pair.requestId}:start`),
                  ),
                  (receipt) => receipt.status === "accepted",
                ),
              );
              assert.isEmpty(starts);
              yield* Fiber.interrupt(running);
              return { effectId: row.id, eventId: ready!.event.id };
            }).pipe(Effect.provide(testLayer())),
          );
          // Lose startup after it records the recovery rejection, before it can publish parking.
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* configureGuardedHandoffOwners(key, cwd, saved.selection);
              const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
              const threads = yield* ThreadManagementService.ThreadManagementService;
              const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
              const parkId = TransferAdmission.handoffParkRecoveryCommand({
                ...saved.pair,
                recoveryCount: 1,
              });
              const dispatch = threads.dispatch;
              using _loseBeforePark = vi
                .spyOn(threads, "dispatch")
                .mockImplementation((command) =>
                  command.commandId === parkId ? Effect.interrupt : dispatch(command),
                );
              const startup = yield* recovery.recover.pipe(Effect.forkChild());
              assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(startup)));
              const failedRecovery = Option.getOrThrow(
                yield* receipts.getByCommandId(
                  TransferAdmission.handoffRecoveryCommand(saved.pair, 2),
                ),
              );
              assert.equal(failedRecovery.status, "rejected");
              assert.isTrue(Option.isNone(yield* receipts.getByCommandId(parkId)));
              assert.isUndefined(
                (yield* threads.getThreadRecords(saved.pair.sourceThreadId, [])).thread
                  .handoffTransfer?.parkedRecovery,
              );
            }).pipe(Effect.provide(testLayer())),
          );
          const writeTitle = (threadId: ThreadId, title: string) => ({
            type: "thread.metadata.update" as const,
            commandId: CommandId.make(`guarded-${title}-${threadId}`),
            threadId,
            title,
          });
          const assertNoRunnableStart = Effect.fn("test.assertNoRunnableStart")(function* () {
            const outbox = yield* EffectOutbox.EffectOutboxV2;
            const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
            const { pair } = saved;
            assert.isTrue(
              Option.isNone(yield* outbox.get(`effect:restart-continuation:${pair.runId}`)),
            );
            assert.isEmpty(
              yield* outbox.listByCommandId(CommandId.make(`command:restart-resend:${pair.runId}`)),
            );
            assert.isEmpty(
              yield* outbox.listByCommandId(TransferAdmission.handoffRecoveryCommand(pair, 2)),
            );
            assert.equal(
              Option.getOrThrow(yield* outbox.get(bootstrap.effectId)).status,
              "cancelled",
            );
            yield* worker.drain();
            assert.isTrue(
              Option.isNone(yield* outbox.claimNext({ workerId: "no-runnable-successor" })),
            );
          });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { starts } = yield* configureGuardedHandoffOwners(key, cwd, saved.selection);
              const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
              yield* recovery.recover;
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const outbox = yield* EffectOutbox.EffectOutboxV2;
              const { pair } = saved;
              const source = yield* orchestrator.getThreadProjection(pair.sourceThreadId);
              const lost = Option.getOrThrow(yield* outbox.get(bootstrap.effectId));
              assert.equal(lost.status, "cancelled");
              assert.equal(lost.lastError, EffectOutbox.HANDOFF_PROCESS_LOSS_REASON);
              assert.equal(source.thread.handoffTransfer?.state, "released");
              assert.equal(source.thread.handoffTransfer?.recoveryCount, 1);
              assert.deepInclude(source.thread.handoffTransfer, {
                parkedRecovery: {
                  reason: "replacement-lost-after-bootstrap",
                  bootstrapEventId: bootstrap.eventId,
                  effectId: bootstrap.effectId,
                },
              });
              const replacement = readGuardedDetail(
                yield* orchestrator.getThreadProjection(pair.successorThreadId),
              );
              const original = readGuardedDetail(
                yield* orchestrator.getThreadProjection(replacement.thread.handoffSourceThreadId!),
              );
              const detailPair = original.thread.handoffTransfer!;
              assert.equal(detailPair.successorThreadId, replacement.thread.id);
              assert.deepEqual(
                detailPair.parkedRecovery,
                source.thread.handoffTransfer?.parkedRecovery,
              );
              assert.isFalse(
                original.runtimeRequests.some((request) => request.status === "pending"),
              );
              const reverse = {
                type: "handoff.transfer.reverse" as const,
                commandId: CommandId.make("guarded-return-from-detail"),
                threadId: detailPair.sourceThreadId,
                requestId: detailPair.requestId,
                generation: detailPair.generation,
              };
              const dispatch = yield* guardedHandoffClient(saved.session);
              const readonly = yield* guardedHandoffClient({
                ...saved.session,
                scopes: [AuthOrchestrationReadScope],
              });
              const mcp = yield* guardedHandoffClient({ ...saved.session, subject: "mcp-client" });
              assert.equal(
                (yield* readonly(reverse).pipe(Effect.flip))._tag,
                "EnvironmentAuthorizationError",
              );
              assert.include(
                (yield* mcp(reverse).pipe(Effect.flip)).message,
                "Authenticated client authority",
              );
              assert.include(
                (yield* dispatch({
                  ...reverse,
                  commandId: CommandId.make("guarded-stale-return"),
                  generation: "stale",
                }).pipe(Effect.flip)).message,
                "No reversible unstarted transfer",
              );
              for (const id of [pair.sourceThreadId, pair.successorThreadId])
                yield* dispatch(writeTitle(id, "before-return")).pipe(Effect.flip);
              yield* assertNoRunnableStart();

              const result =
                resolution === "reverse"
                  ? yield* dispatch(reverse)
                  : yield* dispatch({
                      type: "thread.stop",
                      threadId: detailPair.successorThreadId,
                      commandId: CommandId.make("guarded-stop-parked-successor"),
                    });
              const restored = (yield* orchestrator.getThreadProjection(pair.sourceThreadId))
                .thread;
              assert.equal(restored.settledOverride, pair.previousSettledOverride ?? null);
              yield* dispatch(writeTitle(pair.sourceThreadId, "after-return"));
              yield* dispatch(writeTitle(pair.successorThreadId, "after-return")).pipe(Effect.flip);
              yield* dispatch({
                type: "thread.settle",
                commandId: CommandId.make("guarded-settle-after-return"),
                threadId: pair.sourceThreadId,
              });
              const afterWrite = (yield* orchestrator.getThreadProjection(pair.sourceThreadId))
                .thread;
              assert.equal(afterWrite.settledOverride, "settled");
              if (resolution === "reverse") {
                const replay = yield* dispatch(reverse);
                assert.equal(replay.sequence, result.sequence);
                assert.include(
                  (yield* dispatch({ ...reverse, generation: "stale-on-replay" }).pipe(Effect.flip))
                    .message,
                  "No matching handoff reversal receipt",
                );
                assert.include(
                  (yield* mcp(reverse).pipe(Effect.flip)).message,
                  "Authenticated client authority",
                );
              }
              yield* dispatch({
                ...reverse,
                commandId: CommandId.make("guarded-fresh-return-duplicate"),
              });
              assert.deepEqual(
                (yield* orchestrator.getThreadProjection(pair.sourceThreadId)).thread,
                afterWrite,
              );
              assert.equal(afterWrite.handoffTransfer?.state, "cancelled");
              assert.isUndefined(afterWrite.handoffTransfer?.parkedRecovery);
              assert.equal(
                (yield* orchestrator.getThreadProjection(pair.successorThreadId)).runs[0]?.status,
                "cancelled",
              );
              yield* assertNoRunnableStart();
              assert.isEmpty(starts);
            }).pipe(Effect.provide(testLayer())),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { starts } = yield* configureGuardedHandoffOwners(key, cwd, saved.selection);
              const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
              yield* recovery.recover;
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const { pair } = saved;
              const dispatch = yield* guardedHandoffClient(saved.session);
              yield* dispatch(writeTitle(pair.sourceThreadId, "after-reopen"));
              yield* dispatch(writeTitle(pair.successorThreadId, "after-reopen")).pipe(Effect.flip);
              const original = readGuardedDetail(
                yield* orchestrator.getThreadProjection(pair.sourceThreadId),
              );
              const successor = readGuardedDetail(
                yield* orchestrator.getThreadProjection(pair.successorThreadId),
              );
              assert.equal(original.thread.title, "after-reopen");
              assert.equal(original.thread.handoffTransfer?.state, "cancelled");
              assert.isUndefined(original.thread.handoffTransfer?.parkedRecovery);
              assert.equal(successor.runs[0]?.status, "cancelled");
              assert.isEmpty(successor.providerTurns);
              yield* assertNoRunnableStart();
              assert.isEmpty(starts);
            }).pipe(Effect.provide(testLayer())),
          );
        }).pipe(
          Effect.provide(layerServerConfig.pipe(Layer.provideMerge(layerPlatformTest))),
          Effect.provideService(DocumentText, {
            ensure: () => Effect.die("No documents in reversal"),
          }),
          Effect.scoped,
        ),
    );

    it.effect.each(["claim", "reversal"] as const)(
      "guarded handoff serializes a pre-claim start with %s first",
      (winner) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff(`race-${winner}`, true, true);
          yield* CoreHandoff.deliverHandoff(f.request);
          for (const workerId of ["race-source", "race-review"]) {
            const row = Option.getOrThrow(yield* f.outbox.claimNext({ workerId }));
            assert.equal(row.request.type, "thread.handoff");
            assert.isTrue(yield* f.outbox.succeed({ effectId: row.id, workerId }));
          }
          const pair = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
            .handoffTransfer!;
          const row = Option.getOrThrow(yield* f.outbox.claimNext({ workerId: "race-start" }));
          assert.equal(row.id, TransferAdmission.handoffStartEffectId(pair));
          const preClaim = yield* Deferred.make<void>();
          const enterClaim = yield* Deferred.make<void>();
          const heldCommit = yield* Deferred.make<void>();
          const releaseCommit = yield* Deferred.make<void>();
          const contenderAtLock = yield* Deferred.make<void>();
          const actualStart = f.admission.start;
          using _claim = vi
            .spyOn(f.admission, "start")
            .mockImplementation((...args) =>
              Deferred.succeed(preClaim, undefined).pipe(
                Effect.andThen(Deferred.await(enterClaim)),
                Effect.andThen(actualStart(...args)),
              ),
            );
          const commitCommand = f.sink.commitCommand;
          const firstCommand =
            winner === "claim" ? "handoff.transfer.start" : "handoff.transfer.reverse";
          using _commit = vi
            .spyOn(f.sink, "commitCommand")
            .mockImplementation((input) =>
              input.commandType === firstCommand
                ? Deferred.succeed(heldCommit, undefined).pipe(
                    Effect.andThen(Deferred.await(releaseCommit)),
                    Effect.andThen(commitCommand(input)),
                  )
                : commitCommand(input),
            );
          const executor = yield* EffectWorker.OrchestrationEffectExecutorV2;
          const start = yield* executor
            .execute(row)
            .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
          yield* Effect.raceFirst(
            Deferred.await(preClaim),
            Fiber.join(start).pipe(Effect.andThen(Effect.fail("provider did not reach pre-claim"))),
          );
          const reverse = withAuthenticatedHandoffResponse(
            f.session,
            f.orchestrator.dispatch(f.reverse),
          );
          const locks = yield* ThreadCommandExecutor.ThreadCommandExecutor;
          const withLock = locks.withLock;
          let observeContender = false;
          const observeLock: typeof withLock = (id, effect) =>
            id === f.sourceId && observeContender
              ? Deferred.succeed(contenderAtLock, undefined).pipe(
                  Effect.andThen(withLock(id, effect)),
                )
              : withLock(id, effect);
          using _locks = vi.spyOn(locks, "withLock").mockImplementation(observeLock);
          // Release the pre-claim gate first only when the claim should acquire the source lock first.
          if (winner === "claim") yield* Deferred.succeed(enterClaim, undefined);
          const beginReverse = yield* Deferred.make<void>();
          if (winner === "reversal") yield* Deferred.succeed(beginReverse, undefined);
          const reversing = yield* Deferred.await(beginReverse).pipe(
            Effect.andThen(reverse),
            Effect.result,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* Deferred.await(heldCommit);
          observeContender = true;
          if (winner === "claim") yield* Deferred.succeed(beginReverse, undefined);
          else yield* Deferred.succeed(enterClaim, undefined);
          yield* Deferred.await(contenderAtLock);
          yield* Deferred.succeed(releaseCommit, undefined);
          const reversal = yield* Fiber.join(reversing);
          yield* Fiber.join(start);
          const original = yield* f.orchestrator.getThreadProjection(f.sourceId);
          const successor = yield* f.orchestrator.getThreadProjection(pair.successorThreadId);
          const claimWon = winner === "claim";
          assert.equal(reversal._tag, claimWon ? "Failure" : "Success");
          assert.equal(original.thread.handoffTransfer?.state, claimWon ? "started" : "cancelled");
          assert.lengthOf(f.starts, claimWon ? 1 : 0);
          const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
          assert.equal(
            Option.exists(
              yield* receipts.getByCommandId(
                CommandId.make(`handoff-transfer:${pair.requestId}:start`),
              ),
              (receipt) => receipt.status === "accepted",
            ),
            claimWon,
          );
          for (const id of [pair.sourceThreadId, pair.successorThreadId]) {
            const result = yield* f.orchestrator
              .dispatch({
                type: "thread.metadata.update",
                commandId: CommandId.make(`guarded-${winner}-owner-${id}`),
                title: "Race owner write",
                threadId: id,
              })
              .pipe(Effect.result);
            assert.equal(
              result._tag,
              id === (claimWon ? pair.successorThreadId : pair.sourceThreadId)
                ? "Success"
                : "Failure",
            );
          }
          if (!claimWon) {
            assert.equal(successor.runs[0]?.status, "cancelled");
            assert.equal(Option.getOrThrow(yield* f.outbox.get(row.id)).status, "cancelled");
            yield* f.worker.drain();
            assert.isEmpty(f.starts);
            assert.isTrue(Option.isNone(yield* f.outbox.claimNext({ workerId: "race-reversed" })));
          }
        }).pipe(Effect.provide(layerTransferTest)),
    );

    it.effect(
      "guarded handoff rejects a source event between tail validation and observation",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("watermark-race");
          const store = yield* EventStore.EventStoreV2;
          const thread = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          const read = store.read;
          const append = f.sink
            .write({
              events: [
                {
                  id: EventId.make("unvalidated-watermark"),
                  type: "thread.metadata-updated",
                  threadId: f.sourceId,
                  occurredAt: f.now,
                  payload: { ...thread, updatedAt: DateTime.add(f.now, { seconds: 1 }) },
                },
              ],
            })
            .pipe(Effect.orDie);
          using mutation = vi
            .spyOn(store, "read")
            .mockImplementation((filter) =>
              filter?.threadId === f.sourceId &&
              filter.afterSequence === f.snapshot.after.sourceSequence
                ? Stream.concat(read(filter), Stream.fromEffect(append).pipe(Stream.drain))
                : read(filter),
            );
          assert.isTrue(yield* f.orchestrator.dispatch(f.prepare).pipe(Effect.isFailure));
          assert.isTrue(
            Option.isNone(
              yield* f.orchestrator
                .getThreadProjection(f.submitted.successorThreadId)
                .pipe(Effect.option),
            ),
          );
          assert.isUndefined(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer,
          );
          assert.isEmpty(f.starts);
          assert.isEmpty(
            yield* store
              .read({ threadId: f.submitted.successorThreadId, eventType: "thread.created" })
              .pipe(Stream.runCollect),
          );
          assert.isTrue(
            mutation.mock.calls.some(
              ([filter]) => filter?.afterSequence === f.snapshot.after.sourceSequence,
            ),
          );
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect.each(["child-roster", "nested-roster", "durable-request"] as const)(
      "guarded handoff conditional transaction rejects %s changes after observation",
      (mode) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff(`commit-${mode}`, true, mode === "nested-roster");
          const store = yield* EventStore.EventStoreV2;
          const commit = f.sink.commitCommand;
          using _changed = vi.spyOn(f.sink, "commitCommand").mockImplementation((input) =>
            Effect.gen(function* () {
              if (input.commandType === "handoff.transfer.prepare") {
                if (mode === "durable-request")
                  yield* f.outbox
                    .cancelUnsettled({
                      threadId: f.sourceId,
                      effectTypes: ["thread.handoff"],
                      reason: "Injected cancellation before commit",
                    })
                    .pipe(Effect.orDie);
                else {
                  const source = (yield* f.orchestrator
                    .getThreadProjection(f.sourceId)
                    .pipe(Effect.orDie)).thread;
                  const id = ThreadId.make("late-unindexed-child");
                  const parentId = mode === "nested-roster" ? f.childId : f.sourceId;
                  yield* f.sink.write({
                    events: [
                      {
                        id: EventId.make("late-unindexed-child"),
                        type: "thread.created",
                        threadId: id,
                        occurredAt: f.now,
                        payload: {
                          ...source,
                          id,
                          lineage: {
                            parentThreadId: parentId,
                            rootThreadId: f.sourceId,
                            relationshipToParent: "subagent",
                          },
                        },
                      },
                    ],
                  });
                }
              }
              return yield* commit(input);
            }),
          );
          yield* CoreHandoff.deliverHandoff(f.request).pipe(Effect.flip);
          assert.isUndefined(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer,
          );
          assert.isTrue(
            Option.isNone(
              yield* f.orchestrator
                .getThreadProjection(f.submitted.successorThreadId)
                .pipe(Effect.option),
            ),
          );
          assert.isEmpty(f.starts);
          assert.isEmpty(
            yield* store
              .read({ threadId: f.submitted.successorThreadId, eventType: "thread.created" })
              .pipe(Stream.runCollect),
          );
          yield* f.orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make(`commit-${mode}-source-writable`),
            threadId: f.sourceId,
          });
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect.each(["source", "child", "head", "index", "checkpoint", "provider"] as const)(
      "guarded handoff paused release rejects %s changes and recovers source ownership",
      (mode) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff(`race-${mode}`, true, true);
          const paused = yield* Deferred.make<void>();
          const resume = yield* Deferred.make<void>();
          let calls = 0;
          const inspect = f.admission.inspect;
          using _pause = vi
            .spyOn(f.admission, "inspect")
            .mockImplementation((...args) =>
              inspect(...args).pipe(
                Effect.tap(() =>
                  ++calls === 2
                    ? Deferred.succeed(paused, undefined).pipe(
                        Effect.andThen(Deferred.await(resume)),
                      )
                    : Effect.void,
                ),
              ),
            );
          const delivery = yield* CoreHandoff.deliverHandoff(f.request).pipe(
            Effect.exit,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* Effect.raceFirst(
            Deferred.await(paused),
            Fiber.join(delivery).pipe(
              Effect.andThen(Effect.fail("delivery ended before release pause")),
            ),
          );
          if (mode === "source" || mode === "child") {
            const id = mode === "source" ? f.sourceId : f.childId;
            const thread = (yield* f.orchestrator.getThreadProjection(id)).thread;
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make(`race-${mode}-mutation`),
                  type: "thread.metadata-updated",
                  threadId: id,
                  occurredAt: f.now,
                  payload: { ...thread, title: "Unrelated owner mutation during preflight" },
                },
              ],
            });
          } else if (mode === "head") f.workspace.head = "different-head";
          else if (mode === "index") f.workspace.indexDiff = "different-index";
          else if (mode === "checkpoint") f.workspace.checkpointCommit = "different-checkpoint";
          else
            vi.spyOn(f.sessions, "observeHandoffSession").mockImplementation((id) =>
              Effect.succeedSome({
                idleGeneration: 2,
                busyTurns: ["new-work"],
                runtime: {
                  providerSessionId: id,
                  instanceId: f.selection.instanceId,
                  driver,
                  hasPendingBackgroundWork: Effect.succeed(true),
                  hasPendingBackgroundWorkForThread: () => Effect.succeed(true),
                } as never,
              }),
            );
          yield* Deferred.succeed(resume, undefined);
          yield* Fiber.join(delivery);
          yield* f.worker.drain();
          assert.isEmpty(f.starts);
          const beforeReverse = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          assert.notEqual(beforeReverse.handoffTransfer?.state, "started");
          yield* withAuthenticatedHandoffResponse(f.session, f.orchestrator.dispatch(f.reverse));
          const recovered = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          assert.equal(recovered.handoffTransfer?.state, "cancelled");
          assert.isNull(recovered.settledAt);
          yield* f.orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make(`race-${mode}-source-resumed`),
            threadId: f.sourceId,
          });
          assert.lengthOf(
            (yield* f.orchestrator.getThreadProjection(f.submitted.successorThreadId)).messages,
            1,
          );
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect.each(["head", "index", "source", "child", "successor"] as const)(
      "guarded handoff final provider boundary refuses %s changes after runnable release",
      (mode) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff(`final-${mode}`, true, true);
          const paused = yield* Deferred.make<void>();
          const resume = yield* Deferred.make<void>();
          const start = f.admission.start;
          using _pause = vi
            .spyOn(f.admission, "start")
            .mockImplementation((...args) =>
              Deferred.succeed(paused, undefined).pipe(
                Effect.andThen(Deferred.await(resume)),
                Effect.andThen(start(...args)),
              ),
            );
          const draining = yield* f.worker
            .drain()
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.raceFirst(
            Deferred.await(paused),
            Fiber.join(draining).pipe(
              Effect.andThen(Effect.fail("worker ended before provider boundary")),
            ),
          );
          if (mode === "head") f.workspace.head = "changed-at-provider-boundary";
          else if (mode === "index") f.workspace.indexDiff = "changed-at-provider-boundary";
          else {
            const id =
              mode === "source"
                ? f.sourceId
                : mode === "successor"
                  ? f.submitted.successorThreadId
                  : f.childId;
            const thread = (yield* f.orchestrator.getThreadProjection(id)).thread;
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make(`provider-boundary-${mode}`),
                  threadId: id,
                  type: "thread.metadata-updated",
                  occurredAt: f.now,
                  payload: {
                    ...thread,
                    title: "Unrelated change after runnable release",
                    ...(mode === "successor" ? { branch: "different-branch" } : {}),
                  },
                },
              ],
            });
          }
          yield* Deferred.succeed(resume, undefined);
          yield* Fiber.join(draining);
          assert.isEmpty(f.starts);
          assert.notEqual(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer?.state,
            "started",
          );
          yield* withAuthenticatedHandoffResponse(f.session, f.orchestrator.dispatch(f.reverse));
          assert.equal(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer?.state,
            "cancelled",
          );
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff fences managed terminals through final admission and after the claim",
      () =>
        Effect.gen(function* () {
          const writes: Array<string | Buffer> = [];
          let spawned = 0;
          const layerFakeTerminal = Layer.effect(
            TerminalManager.TerminalManager,
            Effect.gen(function* () {
              const { terminalLogsDir } = yield* ServerConfig.ServerConfig;
              return yield* TerminalManager.makeWithOptions({
                logsDir: terminalLogsDir,
                env: {},
                shellResolver: () => process.execPath,
                foregroundProcessGroup: (pid) => Effect.succeed(pid),
                subprocessInspector: () =>
                  Effect.succeed({
                    hasRunningSubprocess: false,
                    childCommand: null,
                    processIds: [],
                  }),
                processKillGraceMs: 1,
                ptyAdapter: {
                  spawn: () =>
                    Effect.sync(() => {
                      let onExit: ((event: PtyExitEvent) => void) | undefined;
                      return {
                        pid: 9000 + ++spawned,
                        write: (data) => {
                          writes.push(data);
                        },
                        resize: () => {},
                        kill: () => onExit?.({ exitCode: 0, signal: null }),
                        onData: () => () => {},
                        onExit: (callback) => {
                          onExit = callback;
                          return () => {
                            if (onExit === callback) onExit = undefined;
                          };
                        },
                      };
                    }),
                },
              });
            }),
          ).pipe(
            Layer.provide(Layer.merge(ProjectionStore.layer, ThreadCommandExecutor.layer)),
            Layer.provide(NodeCrypto.layerDigest),
            Layer.provide(ProcessRunner.layer),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const terminal = yield* TerminalManager.TerminalManager;
              const terminalFor = (id: ThreadId) => ({
                threadId: id,
                terminalId: DEFAULT_TERMINAL_ID,
              });
              const inputFor = (id: ThreadId, cwd: string) => ({ ...terminalFor(id), cwd });
              const outsider = ThreadId.make("terminal-checkout-outsider");
              const newOutsider = ThreadId.make("new-terminal-checkout-outsider");
              const separate = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
                prefix: "separate-terminal-checkout-",
              });
              const f = yield* setupGuardedHandoff(
                "terminal-race",
                true,
                true,
                undefined,
                (source, child, cwd) =>
                  Effect.forEach([source, child], (id) => terminal.open(inputFor(id, cwd)), {
                    discard: true,
                  }).pipe(
                    Effect.andThen(
                      terminal.open({
                        ...inputFor(outsider, separate),
                        worktreePath: cwd,
                      }),
                    ),
                    Effect.asVoid,
                  ),
              );
              assert.equal(spawned, 3);
              const paused = yield* Deferred.make<void>();
              const resume = yield* Deferred.make<void>();
              const commit = f.sink.commitCommand;
              using _pause = vi
                .spyOn(f.sink, "commitCommand")
                .mockImplementation((input) =>
                  input.commandType === "handoff.transfer.start"
                    ? Deferred.succeed(paused, undefined).pipe(
                        Effect.andThen(Deferred.await(resume)),
                        Effect.andThen(commit(input)),
                      )
                    : commit(input),
                );
              const draining = yield* f.worker
                .drain()
                .pipe(Effect.forkChild({ startImmediately: true }));
              yield* Effect.raceFirst(
                Deferred.await(paused),
                Fiber.join(draining).pipe(
                  Effect.andThen(Effect.fail("provider never reached conditional claim")),
                ),
              );
              const oldOwners = [f.sourceId, f.childId, outsider];
              const racingWrites = yield* Effect.forEach(oldOwners, (id) =>
                terminal
                  .write({ ...terminalFor(id), data: "inert input" })
                  .pipe(Effect.flip, Effect.forkChild({ startImmediately: true })),
              );
              const racingOpen = yield* terminal
                .open(inputFor(newOutsider, f.cwd))
                .pipe(Effect.flip, Effect.forkChild({ startImmediately: true }));
              const separateInput = inputFor(newOutsider, separate);
              yield* terminal.open(separateInput);
              yield* terminal.write({ ...terminalFor(newOutsider), data: "separate checkout" });
              yield* terminal.close(separateInput);
              yield* Deferred.succeed(resume, undefined);
              yield* Fiber.join(draining);
              assert.equal((yield* Fiber.join(racingOpen))._tag, "TerminalHandoffFencedError");
              for (const race of racingWrites)
                assert.equal((yield* Fiber.join(race))._tag, "TerminalHandoffFencedError");
              assert.lengthOf(f.starts, 1);
              assert.equal(
                (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer
                  ?.state,
                "started",
              );
              for (const id of oldOwners) {
                const input = inputFor(id, f.cwd);
                assert.equal(
                  (yield* terminal
                    .write({ ...terminalFor(id), data: "after claim" })
                    .pipe(Effect.flip))._tag,
                  "TerminalHandoffFencedError",
                );
                assert.equal(
                  (yield* terminal.open({ ...input, terminalId: "another" }).pipe(Effect.flip))
                    ._tag,
                  "TerminalHandoffFencedError",
                );
                assert.equal(
                  (yield* terminal
                    .attachOutputStream(input, "fake-viewer")
                    .pipe(Stream.runHead, Effect.flip))._tag,
                  "TerminalHandoffFencedError",
                );
                const observed = yield* Deferred.make<TerminalAttachStreamEvent>();
                const stop = yield* terminal.observeStream(input, (event) =>
                  Deferred.succeed(observed, event).pipe(Effect.asVoid),
                );
                assert.equal((yield* Deferred.await(observed)).type, "snapshot");
                stop();
                yield* terminal.close(input);
              }
              assert.equal(spawned, 4);
              assert.deepEqual(writes, ["separate checkout"]);
              const successor = inputFor(f.submitted.successorThreadId, f.cwd);
              yield* terminal.open(successor);
              yield* terminal.write({
                ...terminalFor(f.submitted.successorThreadId),
                data: "new owner",
              });
              assert.deepEqual(writes, ["separate checkout", "new owner"]);
              yield* terminal.close(successor);
            }).pipe(
              Effect.provide(
                makeTransferTestLayer(SqlitePersistence.layerMemory, false, layerFakeTerminal),
              ),
            ),
          );
        }),
    );

    it.effect(
      "guarded handoff refuses live terminals and essential owner uncertainty despite accepted review",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("essential-unknown");
          const terminals = yield* TerminalManager.TerminalManager;
          using _terminal = vi.spyOn(terminals, "observeHandoff").mockImplementation(() =>
            Effect.succeed([
              {
                threadId: f.sourceId,
                terminalId: "fake-live-terminal",
                cwd: f.cwd,
                status: "running",
                pid: 123,
                sequence: 1,
                cachedRunning: true,
                running: true,
                processIds: [123],
                error: null,
              },
            ]),
          );
          assert.equal(
            (yield* f.orchestrator
              .dispatch({ ...f.prepare, commandId: CommandId.make("known-terminal-prepare") })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          _terminal.mockImplementation(() => Effect.succeed([]));
          using _unknown = vi
            .spyOn(f.sessions, "observeHandoffSession")
            .mockImplementation(() => Effect.succeedNone);
          assert.equal(
            (yield* f.orchestrator
              .dispatch({ ...f.prepare, commandId: CommandId.make("unknown-owner-prepare") })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.isUndefined(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer,
          );
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff recovery has a finite process-loss budget and leaves explicit reversal available",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("finite-recovery");
          yield* CoreHandoff.deliverHandoff(f.request);
          const initial = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
            .handoffTransfer!;
          for (const acknowledged of [0, 1]) {
            const row = Option.getOrThrow(
              yield* f.outbox.claimNext({ workerId: `direct-delivery-ack-${acknowledged}` }),
            );
            assert.equal(row.request.type, "thread.handoff");
            assert.isTrue(
              yield* f.outbox.succeed({
                effectId: row.id,
                workerId: `direct-delivery-ack-${acknowledged}`,
              }),
            );
          }
          const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
          for (const count of [0, 1, 2]) {
            const id =
              count === 0
                ? `effect:handoff-transfer:${f.review.requestId}:release:provider-turn.start:${initial.runId}`
                : `effect:handoff-transfer:${f.review.requestId}:recover:${count}:provider-turn.start:${initial.runId}`;
            const row = Option.getOrThrow(yield* f.outbox.get(id));
            const claimed = yield* f.outbox.claimNext({ workerId: "bounded-loss" });
            assert.isTrue(Option.isSome(claimed));
            if (Option.isSome(claimed)) assert.equal(claimed.value.id, row.id);
            yield* recovery.recover;
            const current = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
              .handoffTransfer;
            assert.equal(current?.recoveryCount, Math.min(count + 1, 2));
            assert.equal(current?.state, "released");
            if (count === 2)
              assert.isTrue(
                Option.isNone(yield* f.outbox.claimNext({ workerId: "exhausted-loss" })),
              );
          }
          yield* withAuthenticatedHandoffResponse(f.session, f.orchestrator.dispatch(f.reverse));
          assert.equal(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer?.state,
            "cancelled",
          );
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff denies missing decision and direct pair bypasses and supports explicit reverse",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("bypasses", false, true);
          assert.equal(
            (yield* f.orchestrator
              .dispatch({ ...f.prepare, commandId: CommandId.make("guarded-missing-decision") })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          const create = {
            type: "thread.create" as const,
            commandId: CommandId.make("guarded-unreserved-create"),
            threadId: f.submitted.successorThreadId,
            projectId: f.projectId,
            createdBy: "user" as const,
            creationSource: "web" as const,
            title: "Forbidden bypass",
            modelSelection: f.selection,
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            branch: "feature",
            worktreePath: f.cwd,
          };
          assert.equal(
            (yield* f.orchestrator.dispatch(create).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          yield* f.accept;
          yield* f.orchestrator.dispatch(f.prepare);
          const source = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          const pair = source.handoffTransfer!;
          const forbiddenChild = ThreadId.make("guarded-raw-child-bypass");
          assert.equal(
            (yield* f.sink
              .write({
                events: [
                  {
                    id: EventId.make("guarded-raw-child-bypass"),
                    type: "thread.created",
                    threadId: forbiddenChild,
                    occurredAt: f.now,
                    payload: {
                      ...source,
                      id: forbiddenChild,
                      handoffTransfer: undefined,
                      lineage: {
                        parentThreadId: f.sourceId,
                        rootThreadId: f.sourceId,
                        relationshipToParent: "subagent",
                      },
                    },
                  },
                ],
              })
              .pipe(Effect.flip))._tag,
            "EventSinkWriteError",
          );
          const sourceMessage = {
            type: "message.dispatch" as const,
            commandId: CommandId.make("guarded-forbidden-source-message"),
            threadId: f.sourceId,
            messageId: MessageId.make("guarded-forbidden-source-message"),
            text: "Bypass",
            attachments: [],
            modelSelection: f.selection,
            dispatchMode: { type: "start_immediately" as const },
            createdBy: "user" as const,
            creationSource: "web" as const,
          };
          for (const threadId of [f.sourceId, f.childId, pair.successorThreadId]) {
            assert.equal(
              (yield* f.orchestrator
                .dispatch({
                  ...sourceMessage,
                  threadId,
                  commandId: CommandId.make(`bypass-${threadId}`),
                })
                .pipe(Effect.flip))._tag,
              "OrchestratorDispatchError",
            );
            assert.equal(
              (yield* f.orchestrator
                .dispatch({
                  type: "queue.resume",
                  threadId,
                  commandId: CommandId.make(`bypass-queue-${threadId}`),
                })
                .pipe(Effect.flip))._tag,
              "OrchestratorDispatchError",
            );
          }
          assert.equal(
            (yield* f.orchestrator
              .dispatch({
                type: "delegated_task.request",
                commandId: CommandId.make("guarded-forbidden-child-start"),
                parentThreadId: f.sourceId,
                parentRunId: RunId.make("no-live-source-run"),
                parentNodeId: NodeId.make("no-live-source-node"),
                task: "Forbidden child",
                modelSelection: f.selection,
                runtimeMode: "full-access",
                interactionMode: "default",
                createdBy: "agent",
                creationSource: "mcp",
              })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          const successorRun = (yield* f.orchestrator.getThreadProjection(pair.successorThreadId))
            .runs[0]!;
          assert.equal(
            (yield* f.sink
              .write({
                events: [
                  {
                    id: EventId.make("source-direct-run-bypass"),
                    type: "run.created",
                    threadId: f.sourceId,
                    occurredAt: f.now,
                    payload: {
                      ...successorRun,
                      id: RunId.make("source-bypass-run"),
                      threadId: f.sourceId,
                      status: "starting",
                    },
                  },
                ],
              })
              .pipe(Effect.flip))._tag,
            "EventSinkWriteError",
          );
          const release = {
            type: "prepared-run.release" as const,
            commandId: CommandId.make(`handoff-transfer:${f.review.requestId}:release`),
            threadId: pair.successorThreadId,
            runId: pair.runId,
          };
          assert.equal(
            (yield* f.orchestrator.dispatch(release).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.equal(
            (yield* f.orchestrator
              .dispatch({
                type: "prepared-run.retry",
                commandId: CommandId.make("bypass-retry"),
                threadId: pair.successorThreadId,
                runId: pair.runId,
              })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.equal(
            (yield* f.orchestrator.dispatch(f.reverse).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          yield* withAuthenticatedHandoffResponse(
            f.session,
            f.orchestrator.dispatch({
              ...f.reverse,
              commandId: CommandId.make("guarded-trusted-reverse"),
            }),
          );
          yield* f.orchestrator.dispatch({
            ...sourceMessage,
            commandId: CommandId.make("guarded-recovered-source"),
            dispatchMode: { type: "defer_start" },
          });
          assert.equal(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer?.state,
            "cancelled",
          );
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect.each(["prepared-run.progress", "prepared-run.fail"] as const)(
      "guarded handoff refuses public preparation command %s before its one initial start",
      (type) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("protected-preparation");
          yield* f.orchestrator.dispatch(f.prepare);
          const pair = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread
            .handoffTransfer!;
          const { successorThreadId: threadId, runId } = pair;
          const commands: ReadonlyArray<OrchestrationV2Command> = [
            {
              type: "prepared-run.progress",
              commandId: CommandId.make("public-progress"),
              threadId,
              runId,
              phase: "setup",
            },
            {
              type: "prepared-run.fail",
              commandId: CommandId.make("public-fail"),
              threadId,
              runId,
              failure: {
                class: "unknown",
                message: "Ordinary caller cannot fail the reservation.",
                code: null,
                retryable: null,
              },
            },
            {
              type: "prepared-run.release",
              commandId: CommandId.make("public-release"),
              threadId,
              runId,
            },
            {
              type: "prepared-run.retry",
              commandId: CommandId.make("public-retry"),
              threadId,
              runId,
            },
          ];
          for (const command of commands.filter(
            (command) =>
              command.type === type ||
              command.type === "prepared-run.release" ||
              command.type === "prepared-run.retry",
          )) {
            assert.equal(
              (yield* f.orchestrator.dispatch(command).pipe(Effect.flip))._tag,
              "OrchestratorDispatchError",
            );
          }
          const before = yield* f.orchestrator.getThreadProjection(threadId);
          assert.deepEqual(
            before.runs.map((run) => [run.id, run.status]),
            [[runId, "preparing"]],
          );
          yield* f.worker.drain();
          yield* f.worker.drain();
          assert.lengthOf(f.starts, 1);
          assert.equal(f.starts[0]?.runId, runId);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff idle Stop before reservation invalidates approval without reviving work",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("idle-stop");
          yield* f.orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make("guarded-idle-stop"),
            threadId: f.sourceId,
          });
          yield* f.worker.drain();
          const source = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          assert.equal(source.handoffStopCommandId, CommandId.make("guarded-idle-stop"));
          assert.isUndefined(source.handoffTransfer);
          assert.isTrue(
            Option.isNone(
              yield* f.orchestrator
                .getThreadProjection(f.submitted.successorThreadId)
                .pipe(Effect.option),
            ),
          );
          assert.equal(
            (yield* CoreHandoff.deliverHandoff(f.request).pipe(Effect.flip))._tag,
            "HandoffParked",
          );
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff Stop cancels the reserved pair and cannot be revived by parked workers",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("stop");
          yield* f.orchestrator.dispatch(f.prepare);
          yield* f.orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make("guarded-stop-source"),
            threadId: f.sourceId,
          });
          yield* f.worker.drain();
          assert.equal(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer?.state,
            "cancelled",
          );
          assert.isEmpty(f.starts);
          assert.equal(
            (yield* f.orchestrator.getThreadProjection(f.submitted.successorThreadId)).runs[0]
              ?.status,
            "cancelled",
          );
          assert.equal(
            (yield* CoreHandoff.deliverHandoff(f.request).pipe(Effect.flip))._tag,
            "HandoffParked",
          );
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff failed atomic creation preserves writable source without a stranded reservation",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("failed-create");
          const projections = yield* ProjectionStore.ProjectionStoreV2;
          const applyStoredEvents = projections.applyStoredEvents;
          using _failure = vi.spyOn(projections, "applyStoredEvents").mockImplementation((events) =>
            events.some(
              ({ event }) =>
                event.type === "thread.metadata-updated" &&
                event.payload.handoffTransfer?.state === "reserved",
            )
              ? Effect.fail(
                  new ProjectionStore.ProjectionStoreApplyEventError({
                    eventType: "thread.metadata-updated",
                    cause: "Injected failure after successor/message/run writes",
                  }),
                )
              : applyStoredEvents(events),
          );
          assert.equal(
            (yield* f.orchestrator.dispatch(f.prepare).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.isUndefined(
            (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread.handoffTransfer,
          );
          assert.isTrue(
            Option.isNone(
              yield* f.orchestrator
                .getThreadProjection(f.submitted.successorThreadId)
                .pipe(Effect.option),
            ),
          );
          yield* f.orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make("failed-create-source-owner"),
            threadId: f.sourceId,
          });
          assert.isEmpty(f.starts);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect.each([
      "manual",
      "automatic",
      "tracked-background-task",
      "lost-coverage",
      "untracked-workspace",
      "untracked-checkpoint-timeout",
      "untracked-list-timeout",
      "untracked-checkpoint-race",
      "tracked-checkpoint-race",
      "superseded-request",
      "project-target",
      "scratch-target",
      "settled-stale",
      "archived-stale",
      "newer-run-stale",
      "taken-successor",
      "voluntary-nudge",
      "below-nudge",
      "voluntary-busy",
    ] as const)(
      "guarded context handoff completion worker uses %s release without another source turn",
      (mode) =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("worker-producer", false);
          f.availability.completeAppOwnedCoverage = mode !== "manual";
          f.availability.loseAppOwnedCoverageOnOpen = mode === "lost-coverage";
          f.availability.reportsPendingWork =
            mode === "tracked-background-task" || mode === "voluntary-busy";
          const sourceId = ThreadId.make("guarded-worker-real-source");
          const now = f.now;
          yield* f.orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("worker-producer-source"),
            threadId: sourceId,
            projectId: f.projectId,
            title: "Bounded worker producer",
            modelSelection: f.selection,
            createdBy: "user",
            creationSource: "web",
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "feature",
            worktreePath: f.cwd,
          });
          const provider = (yield* f.orchestrator.getThreadProjection(f.sourceId))
            .providerThreads[0]!;
          const run = yield* decodeProducerFixtureRun({
            id: "existing-source-run",
            threadId: sourceId,
            ordinal: 1,
            providerInstanceId: f.selection.instanceId,
            modelSelection: f.selection,
            providerThreadId: "worker-source-provider",
            userMessageId: "existing-user-message",
            rootNodeId: null,
            activeAttemptId: null,
            status: "running",
            requestedAt: now,
            startedAt: now,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          });
          yield* f.sink.write({
            events: [
              {
                id: EventId.make("worker-source-provider"),
                type: "provider-thread.updated",
                threadId: sourceId,
                occurredAt: now,
                payload: {
                  ...provider,
                  id: ProviderThreadId.make("worker-source-provider"),
                  appThreadId: sourceId,
                  pendingBackgroundTasks:
                    mode === "tracked-background-task"
                      ? [
                          {
                            kind: "command",
                            taskId: "tracked-task",
                            description: "Tracked background task",
                          },
                        ]
                      : [],
                },
              },
              {
                id: EventId.make("worker-source-running"),
                type: "run.created",
                threadId: sourceId,
                occurredAt: now,
                payload: run,
              },
              {
                id: EventId.make("worker-source-saved-command"),
                type: "turn-item.updated",
                threadId: sourceId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make("worker-source-command"),
                  threadId: sourceId,
                  runId: run.id,
                  nodeId: null,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1,
                  type: "command_execution",
                  title: "Fixture command",
                  input: "Capture the result",
                  output: "Saved result",
                  exitCode: 0,
                  status: "completed",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                },
              },
              {
                id: EventId.make("worker-source-context-cap"),
                type: "turn-item.updated",
                threadId: sourceId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make("context-rollover:250000:worker-source"),
                  threadId: sourceId,
                  runId: run.id,
                  nodeId: null,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 2,
                  status: "completed",
                  title: "Context rollover required",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  type: "system_notice",
                  level: "warning",
                  message: "Context limit",
                },
              },
            ],
          });
          if (mode === "voluntary-nudge" || mode === "below-nudge" || mode === "voluntary-busy") {
            const current = yield* f.orchestrator.getThreadProjection(sourceId);
            const p = current.providerThreads[0]!;
            const native = {
              ...p,
              nativeThreadRef: {
                driver: p.driver,
                nativeId: "voluntary-native",
                strength: "strong" as const,
              },
              pendingBackgroundTasks:
                mode === "voluntary-busy"
                  ? [{ kind: "command" as const, taskId: "busy", description: "Active work" }]
                  : [],
            };
            const cap = current.turnItems.find((item) => item.type === "system_notice")!;
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make("voluntary-provider"),
                  type: "provider-thread.updated",
                  threadId: sourceId,
                  occurredAt: now,
                  payload: native,
                },
                {
                  id: EventId.make("voluntary-notice"),
                  type: "turn-item.updated",
                  threadId: sourceId,
                  runId: run.id,
                  occurredAt: now,
                  payload: {
                    ...cap,
                    id: cap.id,
                    type: "system_notice",
                    level: "warning",
                    message: "Nudge",
                    runId: null,
                  },
                },
              ],
            });
            if (mode !== "below-nudge")
              yield* f.sink.write({
                events: [
                  {
                    id: EventId.make("nudge-notice"),
                    type: "turn-item.updated",
                    threadId: sourceId,
                    runId: run.id,
                    occurredAt: now,
                    payload: {
                      ...cap,
                      id: contextRolloverNoticeId(native, CONTEXT_HANDOFF_NUDGE)!,
                      type: "system_notice",
                      level: "warning",
                      message: "Nudge",
                    },
                  },
                ],
              });
          }
          const targetId = ProjectId.make("handoff-target");
          const targetRoot = f.cwd + "/target";
          const crossTarget = mode === "project-target" || mode === "scratch-target";
          if (crossTarget) {
            yield* (yield* FileSystem.FileSystem).makeDirectory(targetRoot);
            yield* seedProject({
              projectId: targetId,
              title: "Target",
              workspaceRoot: targetRoot,
              defaultModelSelection: f.selection,
              createdAt: DateTime.formatIso(now),
            });
          }
          if (
            [
              "untracked-workspace",
              "untracked-checkpoint-timeout",
              "untracked-list-timeout",
              "untracked-checkpoint-race",
            ].includes(mode)
          ) {
            f.workspace.tracking = "untracked workspace";
            f.workspace.branch = null;
            f.workspace.head = "";
          }
          if (mode === "untracked-checkpoint-timeout" || mode === "untracked-list-timeout") {
            const git = yield* HandoffGit.GitManager;
            vi.mocked(git.observeHandoffWorkspace).mockImplementation((cwd) =>
              HandoffGit.observeHandoffWorkspace(
                {
                  execute: (input) => {
                    if (
                      (mode === "untracked-checkpoint-timeout" &&
                        input.args[2]?.includes("refs/checkpoints")) ||
                      (mode === "untracked-list-timeout" && input.args[0] === "ls-files")
                    )
                      return Effect.fail(
                        new GitCommandError({
                          operation: "handoff-test",
                          command: "git",
                          cwd,
                          detail: "Git command timed out",
                        }),
                      );
                    return Effect.succeed({
                      exitCode: ChildProcessSpawner.ExitCode(0),
                      stdout:
                        input.args[0] === "rev-parse"
                          ? input.args[1] === "--show-toplevel"
                            ? cwd
                            : input.args[1] === "--abbrev-ref"
                              ? "feature"
                              : "fake-head"
                          : "",
                      stderr: "",
                      stdoutTruncated: false,
                      stderrTruncated: false,
                    });
                  },
                },
                cwd,
                mode === "untracked-checkpoint-timeout" ? "refs/checkpoints/timeout" : null,
              ),
            );
          }
          if (mode === "untracked-checkpoint-race" || mode === "tracked-checkpoint-race") {
            const threads = yield* ThreadManagementService.ThreadManagementService;
            const dispatch = threads.dispatch;
            let captured = false;
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                vi.spyOn(threads, "dispatch").mockImplementation((command) =>
                  Effect.gen(function* () {
                    if (command.type === "handoff.transfer.prepare" && !captured) {
                      captured = true;
                      const completed = (yield* f.orchestrator.getThreadProjection(
                        sourceId,
                      )).runs.find((item) => item.id === run.id)!;
                      yield* f.sink
                        .write({
                          events: [
                            {
                              id: EventId.make("late-checkpoint-event"),
                              type: "checkpoint.captured",
                              threadId: sourceId,
                              occurredAt: now,
                              payload: {
                                id: CheckpointId.make("late-checkpoint"),
                                threadId: sourceId,
                                scopeId: "late-scope" as never,
                                runId: null,
                                nodeId: NodeId.make("late-node"),
                                parentCheckpointId: null,
                                ordinalWithinScope: 1,
                                appRunOrdinal: null,
                                ref: CheckpointRef.make("refs/checkpoints/late"),
                                status: "error",
                                files: [],
                                capturedAt: now,
                              },
                            },
                            {
                              id: EventId.make("late-checkpoint-turn-item"),
                              type: "turn-item.updated",
                              threadId: sourceId,
                              occurredAt: now,
                              payload: {
                                id: TurnItemId.make("late-checkpoint-item"),
                                threadId: sourceId,
                                runId: run.id,
                                nodeId: null,
                                providerThreadId: null,
                                providerTurnId: null,
                                nativeItemRef: null,
                                parentItemId: null,
                                ordinal: 199,
                                status: "completed",
                                title: null,
                                startedAt: now,
                                completedAt: now,
                                updatedAt: now,
                                type: "checkpoint",
                                checkpointId: CheckpointId.make("late-checkpoint"),
                                scopeId: "late-scope" as never,
                                files: [],
                              },
                            },
                            {
                              id: EventId.make("late-checkpoint-run"),
                              type: "run.updated",
                              threadId: sourceId,
                              occurredAt: now,
                              payload: {
                                ...completed,
                                checkpointId: CheckpointId.make("late-checkpoint"),
                              },
                            },
                          ],
                        })
                        .pipe(Effect.orDie);
                    }
                    return yield* dispatch(command);
                  }),
                ),
              ),
              (spy) => Effect.sync(() => spy.mockRestore()),
            );
          }
          const submission = CoreHandoff.submitHandoff(sourceId, {
            ...f.request.handoff,
            ...(crossTarget
              ? {
                  target:
                    mode === "scratch-target"
                      ? { type: "scratch" as const }
                      : { type: "project" as const, projectId: targetId },
                }
              : {}),
            contextLimitWork: {
              capRunId: run.id,
              results: [
                {
                  commandItemId: TurnItemId.make("worker-source-command"),
                  outcome: "Saved result",
                  evidence: "Source command output",
                },
              ],
            },
          });
          yield* submission.pipe(
            Effect.provide(
              // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork handoff fixture fakes physical owners
              Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
                namedProjectsRoot: "/unused",
                ensureScratchProject: Effect.succeed({ projectId: targetId }),
              }),
            ),
          );
          if (mode === "settled-stale" || mode === "archived-stale") {
            const source = (yield* f.orchestrator.getThreadProjection(sourceId)).thread;
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make("stale-source"),
                  type: "thread.metadata-updated",
                  threadId: sourceId,
                  occurredAt: now,
                  payload: {
                    ...source,
                    ...(mode === "settled-stale"
                      ? { settledOverride: "settled" as const }
                      : { archivedAt: now }),
                  },
                },
              ],
            });
          }
          if (mode === "newer-run-stale" || mode === "superseded-request")
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make("newer-source"),
                  type: "run.created",
                  threadId: sourceId,
                  occurredAt: now,
                  payload: {
                    ...run,
                    id: RunId.make("newer-source"),
                    ordinal: 2,
                    status: "completed",
                    startedAt: DateTime.add(now, { seconds: 1 }),
                    completedAt: DateTime.add(now, { seconds: 1 }),
                  },
                },
              ],
            });
          if (mode === "superseded-request") {
            yield* TestClock.adjust("2 seconds");
            yield* submission;
          }
          if (mode === "taken-successor") {
            const source = (yield* f.orchestrator.getThreadProjection(sourceId)).thread;
            yield* f.sink.write({
              events: [
                {
                  id: EventId.make("taken-successor"),
                  type: "thread.metadata-updated",
                  threadId: ThreadId.make(`core-handoff:${sourceId}:successor`),
                  occurredAt: now,
                  payload: { ...source, id: ThreadId.make(`core-handoff:${sourceId}:successor`) },
                },
              ],
            });
          }
          yield* f.worker.drain();
          assert.isEmpty((yield* f.orchestrator.getThreadProjection(sourceId)).runtimeRequests);
          yield* f.sink.write({
            events: [
              {
                id: EventId.make("worker-source-completed"),
                type: "run.updated",
                threadId: sourceId,
                occurredAt: now,
                payload: { ...run, status: "completed", completedAt: now },
              },
            ],
          });
          yield* f.worker.drain();
          const pending = yield* f.orchestrator.getThreadProjection(sourceId);
          if (
            [
              "settled-stale",
              "archived-stale",
              "newer-run-stale",
              "taken-successor",
              "voluntary-busy",
            ].includes(mode)
          ) {
            assert.isEmpty(pending.runtimeRequests);
            assert.isUndefined(pending.thread.handoffTransfer);
            assert.isEmpty(f.starts);
            return;
          }
          if (mode === "tracked-checkpoint-race") {
            assert.isEmpty(f.starts);
            assert.isUndefined(pending.thread.handoffTransfer);
            assert.isTrue(
              pending.checkpoints.some((checkpoint) => checkpoint.id === "late-checkpoint"),
            );
            return;
          }
          if (mode === "tracked-background-task") {
            const snapshot = yield* queryHandoffReadiness(sourceId);
            assert.equal(snapshot.classification, "known_blocked");
            assert.include(
              snapshot.after.blockers,
              "worker-source-provider: active provider or background tasks",
            );
            assert.isEmpty(pending.runtimeRequests);
            assert.isUndefined(pending.thread.handoffTransfer);
            assert.isEmpty(f.starts);
            return;
          }
          assert.lengthOf(pending.runtimeRequests, 1);
          assert.lengthOf(pending.runs, mode === "superseded-request" ? 2 : 1);
          assert.isEmpty(pending.messages);
          const review = pending.runtimeRequests[0]!.responseCapability;
          assert.equal(review.type, "handoff");
          if (mode !== "manual" && mode !== "below-nudge") {
            assert.equal(pending.runtimeRequests[0]!.decision, "accept");
          } else {
            assert.isTrue(
              Option.isNone(
                yield* f.orchestrator
                  .getThreadProjection(ThreadId.make(`core-handoff:${sourceId}:successor`))
                  .pipe(Effect.option),
              ),
            );
            assert.isEmpty(f.starts);
            if (review.type !== "handoff") return yield* Effect.die("Expected handoff review");
            yield* withAuthenticatedHandoffResponse(
              f.session,
              f.orchestrator.dispatch({
                type: "runtime-request.respond",
                commandId: CommandId.make("worker-producer-trusted-accept"),
                threadId: sourceId,
                requestId: pending.runtimeRequests[0]!.id,
                decision: "accept",
                handoffGeneration: review.generation,
              }),
            );
            yield* f.worker.drain();
          }
          const transferred = yield* f.orchestrator.getThreadProjection(sourceId);
          assert.lengthOf(transferred.runs, mode === "superseded-request" ? 2 : 1);
          if (mode === "lost-coverage") {
            assert.equal(transferred.thread.handoffTransfer?.state, "released");
            assert.isEmpty(f.starts);
            return;
          }
          assert.equal(transferred.thread.handoffTransfer?.state, "started");
          assert.lengthOf(f.starts, 1);
          const successor = yield* f.orchestrator.getThreadProjection(
            ThreadId.make(`core-handoff:${sourceId}:successor`),
          );
          assert.lengthOf(successor.runs, 1);
          assert.lengthOf(successor.messages, 1);
          assert.include(successor.messages[0]!.text, f.request.handoff.goal);
          assert.equal(transferred.thread.settledOverride, "settled");
          assert.deepEqual(successor.thread.modelSelection, f.selection);
          if (crossTarget) {
            assert.equal(successor.thread.projectId, targetId);
            assert.isNull(successor.thread.worktreePath);
            assert.include(successor.messages[0]!.text, '"target"');
          }
          assert.equal(successor.thread.worktreePath, crossTarget ? null : f.cwd);
          assert.equal(successor.thread.branch, crossTarget ? null : "feature");
          yield* f.sink.write({
            events: [
              {
                id: EventId.make("worker-source-completed-duplicate"),
                type: "run.updated",
                threadId: sourceId,
                occurredAt: now,
                payload: { ...run, status: "completed", completedAt: now },
              },
            ],
          });
          yield* f.worker.drain();
          assert.lengthOf((yield* f.orchestrator.getThreadProjection(sourceId)).runtimeRequests, 1);
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
    it.effect(
      "guarded handoff lost provider admission acknowledgement retains one successor owner",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("start-ack-loss");
          const commit = f.sink.commitCommand;
          using _lost = vi.spyOn(f.sink, "commitCommand").mockImplementation((input) =>
            commit(input).pipe(
              Effect.tap(() =>
                input.commandType === "handoff.transfer.start"
                  ? Effect.fail(
                      new EventSink.EventSinkWriteError({
                        eventCount: input.events.length,
                        cause: "Injected loss after durable provider ownership claim",
                      }),
                    )
                  : Effect.void,
              ),
            ),
          );
          yield* f.worker.drain();
          const source = (yield* f.orchestrator.getThreadProjection(f.sourceId)).thread;
          const successor = yield* f.orchestrator.getThreadProjection(
            f.submitted.successorThreadId,
          );
          assert.equal(source.handoffTransfer?.state, "started");
          assert.isEmpty(f.starts);
          assert.lengthOf(successor.runs, 1);
          assert.lengthOf(successor.messages, 1);
          assert.equal(successor.runs[0]?.status, "failed");
          yield* CoreHandoff.deliverHandoff(f.request);
          yield* f.worker.drain();
          assert.isEmpty(f.starts);
          assert.equal(
            (yield* f.orchestrator
              .dispatch({
                type: "queue.resume",
                commandId: CommandId.make("start-ack-old-owner"),
                threadId: f.sourceId,
              })
              .pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          yield* f.orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make("start-ack-new-owner"),
            threadId: f.submitted.successorThreadId,
          });
          assert.equal(
            (yield* withAuthenticatedHandoffResponse(
              f.session,
              f.orchestrator.dispatch(f.reverse),
            ).pipe(Effect.flip))._tag,
            "OrchestratorDispatchError",
          );
          assert.lengthOf(
            (yield* f.orchestrator.getThreadProjection(f.submitted.successorThreadId)).runs,
            1,
          );
          assert.lengthOf(
            yield* f.ledger.list({ projectId: f.projectId, kinds: ["handoff"], limit: 10 }),
            1,
          );
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect(
      "guarded handoff lets a capped successor hand off once after its predecessor started",
      () =>
        Effect.gen(function* () {
          const f = yield* setupGuardedHandoff("chain");
          yield* f.worker.drain();
          const threadId = f.submitted.successorThreadId;
          const before = yield* f.orchestrator.getThreadProjection(threadId);
          const run = before.runs[0]!;
          const attempt = before.attempts[0]!;
          const provider = {
            ...before.providerThreads[0]!,
            status: "idle" as const,
            nativeThreadRef: { driver, nativeId: "chain-own-native", strength: "strong" as const },
          };
          const now = yield* DateTime.now;
          const turnId = ProviderTurnId.make("chain-own-turn");
          yield* f.sink.commitCommand({
            commandId: CommandId.make("command:runtime-reconcile:chain-own"),
            threadId,
            commandType: "provider-runtime.reconcile",
            acceptedAt: now,
            effects: [],
            events: [
              {
                id: EventId.make("chain-own-provider"),
                type: "provider-thread.updated",
                threadId,
                occurredAt: now,
                payload: provider,
              },
              {
                id: EventId.make("chain-own-attempt"),
                type: "run-attempt.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  ...attempt,
                  nativeThreadId: "chain-own-native",
                  providerTurnId: turnId,
                  status: "completed",
                  completedAt: now,
                },
              },
              {
                id: EventId.make("chain-own-turn"),
                type: "provider-turn.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  id: turnId,
                  providerThreadId: provider.id,
                  nodeId: attempt.rootNodeId,
                  runAttemptId: attempt.id,
                  nativeTurnRef: null,
                  ordinal: 1,
                  status: "completed",
                  startedAt: now,
                  completedAt: now,
                  tokenUsage: { usedTokens: 250_000, updatedAt: DateTime.formatIso(now) },
                },
              },
              ...before.nodes.map((node) => ({
                id: EventId.make("chain-own-node-" + node.id),
                type: "node.updated" as const,
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...node, status: "completed" as const, completedAt: now },
              })),
              {
                id: EventId.make("chain-own-run"),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...run, status: "completed", completedAt: now },
              },
            ],
          });
          const observeSession = vi
            .mocked(f.sessions.observeHandoffSession)
            .getMockImplementation()!;
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              vi
                .spyOn(f.sessions, "observeHandoffSession")
                .mockImplementation((id) =>
                  observeSession(id).pipe(
                    Effect.map(Option.map((entry) => ({ ...entry, busyTurns: [] }))),
                  ),
                ),
            ),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          const submitted = yield* CoreHandoff.submitHandoff(threadId, f.request.handoff);
          const snapshot = yield* queryHandoffReadiness(threadId);
          assert.equal(
            snapshot.classification,
            "manual_review",
            snapshot.after.blockers.join(" | "),
          );
          const review = yield* requestHandoffApproval(threadId, snapshot.generation);
          yield* withAuthenticatedHandoffResponse(
            f.session,
            f.orchestrator.dispatch({
              type: "runtime-request.respond",
              commandId: CommandId.make("chain-accept"),
              threadId,
              requestId: review.requestId,
              decision: "accept",
              handoffGeneration: review.generation,
            }),
          );
          yield* f.worker.drain();
          const source = (yield* f.orchestrator.getThreadProjection(threadId)).thread;
          assert.equal(source.handoffTransfer?.state, "started");
          const successor = yield* f.orchestrator.getThreadProjection(submitted.successorThreadId);
          assert.isNull(successor.thread.lineage.parentThreadId);
          assert.equal(successor.thread.handoffSourceThreadId, threadId);
          assert.lengthOf(successor.runs, 1);
          const refused = yield* f.orchestrator
            .dispatch({
              type: "message.dispatch",
              commandId: CommandId.make("chain-fenced-source"),
              threadId,
              messageId: MessageId.make("chain-fenced-source"),
              text: "Do not start",
              attachments: [],
              modelSelection: f.selection,
              dispatchMode: { type: "start_immediately" },
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(Effect.flip);
          assert.equal(refused._tag, "OrchestratorDispatchError");
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect("Relay forces one follow-up per native session and durably dedupes it", () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const sink = yield* EventSink.EventSinkV2;
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "relay-followup-" });
        const key = "forced-followup";
        const { now, availability, workspace } = yield* configureGuardedHandoffOwners(
          key,
          cwd,
          modelSelection,
        );
        availability.completeAppOwnedCoverage = true;
        workspace.status = " M unfinished-source.ts";
        workspace.untracked = "new-source.ts";
        const threadId = ThreadId.make(key);
        const projectId = ProjectId.make(key);
        yield* seedProject({
          projectId,
          title: key,
          workspaceRoot: cwd,
          defaultModelSelection: modelSelection,
          createdAt: DateTime.formatIso(now),
        });
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(key + "-create"),
          threadId,
          projectId,
          title: key,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: "feature",
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(key + "-initial"),
          threadId,
          messageId: MessageId.make(key + "-initial"),
          text: "Work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        const before = yield* orchestrator.getThreadProjection(threadId);
        const run = before.runs[0]!;
        const attempt = before.attempts[0]!;
        const provider = {
          ...before.providerThreads[0]!,
          status: "idle" as const,
          nativeThreadRef: { driver, nativeId: key, strength: "strong" as const },
        };
        const capId = contextRolloverNoticeId(provider, 250_000)!;
        const itemId = contextRolloverFollowupId(provider)!;
        const delivered = yield* sink
          .stream({ afterSequence: yield* sink.latestSequence(), eventType: "run.created" })
          .pipe(
            Stream.filter(
              (stored) => stored.event.threadId === threadId && stored.commandId === String(itemId),
            ),
            Stream.runHead,
            Effect.forkChild,
          );
        yield* sink.commitCommand({
          commandId: CommandId.make(key + "-completion"),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          effects: [],
          events: [
            {
              id: EventId.make(key + "-provider"),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: provider,
            },
            {
              id: EventId.make(key + "-attempt"),
              type: "run-attempt.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...attempt, status: "completed", completedAt: now },
            },
            ...before.nodes.map((node) => ({
              id: EventId.make(key + "-node-" + node.id),
              type: "node.updated" as const,
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...node, status: "completed" as const, completedAt: now },
            })),
            {
              id: EventId.make(key + "-cap"),
              type: "turn-item.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: {
                id: capId,
                threadId,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerThreadId: provider.id,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 50,
                type: "system_notice",
                title: "Context cap",
                message: "250,000",
                level: "warning",
                status: "completed",
                startedAt: now,
                updatedAt: now,
                completedAt: now,
              },
            },
            {
              id: EventId.make(key + "-run"),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", completedAt: now },
            },
          ],
        });
        yield* Fiber.join(delivered);
        const command = {
          type: "message.dispatch" as const,
          commandId: CommandId.make(key + "-force"),
          threadId,
          messageId: MessageId.make(String(itemId)),
          text: "Submit the Relay handoff now.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" as const },
          createdBy: "agent" as const,
          creationSource: "server" as const,
        };
        yield* orchestrator.dispatch(command);
        yield* orchestrator.dispatch({ ...command, commandId: CommandId.make(key + "-duplicate") });
        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(after.runs, 2);
        assert.lengthOf(
          after.turnItems.filter((item) => item.id === itemId),
          1,
        );
        assert.lengthOf(
          after.messages.filter((message) => message.id === command.messageId),
          1,
        );
      }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );

    it.effect.each(["root", "fork"] as const)(
      "guarded handoff transfers a %s source once and recovers duplicate workers without duplicate work",
      (kind) =>
        Effect.gen(function* () {
          const {
            orchestrator,
            worker,
            sourceId,
            projectId,
            submitted,
            review,
            starts,
            selection,
            cwd,
            ledger,
          } = yield* setupGuardedHandoff(kind === "fork" ? "positive-fork" : "positive");
          yield* worker.drain();
          const source = (yield* orchestrator.getThreadProjection(sourceId)).thread;
          const successor = yield* orchestrator.getThreadProjection(submitted.successorThreadId);
          assert.isNull(successor.thread.lineage.parentThreadId);
          assert.equal(successor.thread.handoffSourceThreadId, sourceId);
          const providerEffect = yield* (yield* EffectOutbox.EffectOutboxV2).get(
            `effect:handoff-transfer:${review.requestId}:release:provider-turn.start:${source.handoffTransfer?.runId}`,
          );
          assert.equal(
            source.handoffTransfer?.state,
            "started",
            Option.isSome(providerEffect)
              ? (providerEffect.value.lastError ?? providerEffect.value.status)
              : "no effect",
          );
          assert.equal(source.settledOverride, "settled");
          assert.lengthOf(successor.messages, 1);
          assert.lengthOf(successor.runs, 1);
          assert.lengthOf(
            starts,
            1,
            `${successor.runs[0]?.status}: ${successor.providerThreads[0]?.nativeThreadRef?.nativeId}`,
          );
          assert.deepEqual(starts[0]?.modelSelection, selection);
          assert.equal(successor.thread.worktreePath, cwd);
          assert.equal(successor.thread.branch, "feature");
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          const row = yield* outbox.get(`core-handoff:${sourceId}`);
          assert.isTrue(Option.isSome(row));
          if (Option.isSome(row) && row.value.request.type === "thread.handoff") {
            yield* Effect.all(
              [
                CoreHandoff.deliverHandoff(row.value.request),
                CoreHandoff.deliverHandoff(row.value.request),
              ],
              { concurrency: "unbounded" },
            );
          }
          yield* worker.drain();
          assert.lengthOf(
            (yield* orchestrator.getThreadProjection(submitted.successorThreadId)).runs,
            1,
          );

          const managed = Option.getOrThrow(
            yield* (yield* ProviderSessionManager.ProviderSessionManagerV2).get(
              starts[0]!.providerThread.providerSessionId!,
            ),
          );
          assert.equal(
            (yield* managed.startTurn(starts[0]!).pipe(Effect.flip))._tag,
            "ProviderAdapterTurnStartError",
          );
          const { message, ...resumeInput } = starts[0]!;
          assert.equal(
            (yield* managed.resumeTurn!({ ...resumeInput, messageId: message.messageId }).pipe(
              Effect.flip,
            ))._tag,
            "ProviderAdapterTurnStartError",
          );
          assert.equal(
            (yield* managed.compactThread!(starts[0]!).pipe(Effect.flip))._tag,
            "ProviderAdapterTurnStartError",
          );
          assert.equal(
            (yield* managed
              .startTurn({ ...starts[0]!, threadId: sourceId, appThread: source })
              .pipe(Effect.flip))._tag,
            "ProviderAdapterTurnStartError",
          );
          assert.lengthOf(starts, 1);
          assert.lengthOf(starts, 1);
          assert.lengthOf(yield* ledger.list({ projectId, kinds: ["handoff"], limit: 10 }), 1);
          const bypass = yield* orchestrator
            .dispatch({
              type: "queue.resume",
              commandId: CommandId.make("guarded-source-bypass"),
              threadId: sourceId,
            })
            .pipe(Effect.flip);
          assert.equal(bypass._tag, "OrchestratorDispatchError");
          const other = ThreadId.make("guarded-unrelated-human");
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("unrelated-human-create"),
            threadId: other,
            projectId,
            title: "Unrelated human control",
            createdBy: "user",
            creationSource: "web",
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "feature",
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("unrelated-human-message"),
            threadId: other,
            messageId: MessageId.make("unrelated-human-message"),
            text: "Inert human control",
            attachments: [],
            modelSelection: selection,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          assert.lengthOf(
            starts.filter((turn) => turn.threadId === submitted.successorThreadId),
            1,
          );
          assert.lengthOf(
            starts.filter((turn) => turn.threadId === other),
            1,
          );
        }).pipe(Effect.provide(layerTransferTest), Effect.scoped),
    );
  },
);

// A turn-end hook block must always get its correction, even with other work queued or sends held.
const hookBlockedSource = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const threadId = ThreadId.make(`runtime-layer-hook-blocked-${name}`);
    const projectId = ProjectId.make(`runtime-layer-hook-blocked-${name}-project`);
    const now = yield* DateTime.now;
    yield* seedProject({
      projectId,
      title: "Hook blocked",
      workspaceRoot: process.cwd(),
      defaultModelSelection: modelSelection,
      createdAt: DateTime.formatIso(now),
    });
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`hook-blocked-${name}-create`),
      threadId,
      projectId,
      title: "Hook blocked",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`hook-blocked-${name}-user`),
      threadId,
      messageId: MessageId.make(`hook-blocked-${name}-user`),
      text: "Write the requested report.",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "start_immediately" },
    });
    const source = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
    yield* eventSink.commitCommand({
      commandId: CommandId.make(`hook-blocked-${name}-failed`),
      threadId,
      commandType: "provider-runtime.reconcile",
      acceptedAt: now,
      events: [
        {
          id: EventId.make(`hook-blocked-${name}-failed-run`),
          type: "run.updated",
          threadId,
          runId: source.id,
          occurredAt: now,
          payload: { ...source, status: "failed", completedAt: now },
        },
        {
          id: EventId.make(`hook-blocked-${name}-failure-item`),
          type: "turn-item.updated",
          threadId,
          runId: source.id,
          nodeId: source.rootNodeId!,
          providerInstanceId: source.providerInstanceId,
          occurredAt: now,
          payload: makeProviderFailureTurnItem({
            driver,
            threadId,
            runId: source.id,
            nodeId: source.rootNodeId,
            providerThreadId: ProviderThreadId.make(`hook-blocked-${name}-provider-thread`),
            providerTurnId: ProviderTurnId.make(`hook-blocked-${name}-provider-turn`),
            itemOrdinal: 100,
            failure: {
              code: "hook_blocked",
              class: "unknown",
              message: "Rewrite that reply now.",
              retryable: false,
            },
            occurredAt: now,
          }),
        },
      ],
      effects: [],
    });
    const correction = {
      type: "message.dispatch" as const,
      createdBy: "agent" as const,
      creationSource: "server" as const,
      commandId: CommandId.make(`hook-blocked-${name}-correction`),
      threadId,
      messageId: MessageId.make(`hook-blocked-${name}-correction`),
      text: "Correct the report.",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "start_immediately" as const },
      hookContinuationOfRunId: source.id,
    };
    const heldNotice = orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "agent",
      creationSource: "mcp",
      commandId: CommandId.make(`hook-blocked-${name}-notice`),
      threadId,
      messageId: MessageId.make(`hook-blocked-${name}-notice`),
      text: "Delegated task takeover result.",
      attachments: [],
      modelSelection,
      dispatchMode: { type: "queue_after_active" },
      holdWhileIdle: true,
    });
    return { orchestrator, eventSink, threadId, source, correction, heldNotice };
  });

it.layer(layerTest.pipe(Layer.provideMerge(DispatchHold.layer)))(
  "hook correction during an update hold",
  (it) => {
    it.effect(
      "queues a hook correction during an update hold and releases it after the restart",
      () =>
        Effect.gen(function* () {
          const { orchestrator, eventSink, threadId, source, correction, heldNotice } =
            yield* hookBlockedSource("update-hold");
          const hold = yield* DispatchHold.DispatchHold;
          yield* heldNotice;
          const updateBegan = DateTime.subtract(yield* DateTime.now, { seconds: 1 });
          yield* hold.hold;

          yield* orchestrator.dispatch(correction);

          const queued = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
            (run) => run.hookContinuationOfRunId === source.id,
          );
          assert.deepInclude(queued, { status: "queued" });
          assert.notEqual(queued?.queueHeld, true);

          // The update's restart holds every queued run; ending the hold must still release the correction.
          yield* eventSink.write({
            events: [
              {
                id: EventId.make("hook-blocked-update-hold-restart-hold"),
                type: "run.updated" as const,
                threadId,
                runId: queued!.id,
                occurredAt: yield* DateTime.now,
                payload: { ...queued!, queueHeld: true },
              },
            ],
          });
          yield* hold.release;
          yield* orchestrator.resumeQueuedRunsAfterUpdateHold(updateBegan);

          const resumed = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
            (run) => run.id === queued!.id,
          );
          assert.notEqual(resumed?.queueHeld, true);
          assert.notEqual(resumed?.status, "queued");
        }),
    );

    it.effect("stores nothing of a command it refuses, so the same command works afterwards", () =>
      Effect.gen(function* () {
        const { orchestrator, threadId, heldNotice } = yield* hookBlockedSource("refused");
        const hold = yield* DispatchHold.DispatchHold;
        const before = yield* orchestrator.getThreadProjection(threadId);
        yield* hold.refuse;
        const refusal = yield* Effect.flip(heldNotice);
        assert.include(userFacingDispatchErrorMessage(refusal), "nothing was sent or changed");
        assert.deepEqual(yield* orchestrator.getThreadProjection(threadId), before);

        yield* hold.accept;
        yield* heldNotice;
        const messages = (yield* orchestrator.getThreadProjection(threadId)).messages;
        assert.lengthOf(
          messages.filter((message) => message.id === "hook-blocked-refused-notice"),
          1,
        );
      }),
    );

    it.effect("keeps a hook correction held when its hold began before the update", () =>
      Effect.gen(function* () {
        const { orchestrator, eventSink, threadId, source, correction, heldNotice } =
          yield* hookBlockedSource("held-before-update");
        const hold = yield* DispatchHold.DispatchHold;
        yield* heldNotice;
        yield* hold.hold;
        yield* orchestrator.dispatch(correction);
        const queued = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
          (run) => run.hookContinuationOfRunId === source.id,
        );
        assert.isDefined(queued);

        // A Stop (or provider failure) held the correction; the update starts afterwards.
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("hook-blocked-held-before-update-stop-hold"),
              type: "run.updated" as const,
              threadId,
              runId: queued!.id,
              occurredAt: yield* DateTime.now,
              payload: { ...queued!, queueHeld: true },
            },
          ],
        });
        const updateBegan = DateTime.add(yield* DateTime.now, { minutes: 1 });
        yield* hold.release;
        yield* orchestrator.resumeQueuedRunsAfterUpdateHold(updateBegan);

        const after = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
          (run) => run.id === queued!.id,
        );
        assert.equal(after?.queueHeld, true);
        assert.equal(after?.status, "queued");
      }),
    );
  },
);
