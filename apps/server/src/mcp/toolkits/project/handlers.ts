import { agentModelPolicy } from "../../../orchestration-v2/AgentModelPolicy.ts";
import * as HookAutomation from "../../../hooks/HookAutomation.ts";
import * as UsageBudgetService from "../../../usage/UsageBudgetService.ts";
import { usageBudgetSummary } from "../../../usage/UsageBudgetNoticeText.ts";
import {
  CommandId,
  linkOriginIsFenced,
  MessageId,
  type ModelSelection,
  ThreadId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  ProjectId,
<<<<<<< HEAD
  HOOK_EVENT_COVERAGE,
  type AgentExecutionIntent,
  type ModelSelection,
  type ProviderInteractionMode,
  type RuntimeMode,
=======
  type TaskFolderError,
  type Project as ProjectRecord,
  type ServerProvider,
  T3_PROJECT_FILE_NAME,
>>>>>>> 026cb37ba97241113ac20dc11849747393c3e640
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Tool from "effect/ai/Tool";
import { OrchestratorRuntimeModeAboveCeilingError } from "../../../orchestration-v2/Orchestrator.ts";
<<<<<<< HEAD
import * as HookRegistry from "../../../hooks/HookRegistry.ts";
import * as HookStagingManager from "../../../hooks/HookStagingManager.ts";
import { makeIsManagedWorktreePath } from "../../../worktreesDirectory.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadTakeover from "../../../orchestration-v2/ThreadTakeover.ts";
=======
import { outputRequestProblem } from "../../../orchestration-v2/runOutput.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as HandoffImport from "../../../peer/handoff/HandoffImport.ts";
>>>>>>> 026cb37ba97241113ac20dc11849747393c3e640
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import { mutateProjectWithClone } from "../../../project/ProjectMutation.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as Repositories from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as DateTime from "effect/DateTime";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import {
  resolveProjectFileBackedSetting,
  resolveProjectSettings,
} from "@t3tools/shared/projectSettings";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import {
  providerOptionDescriptors,
  refuseAgentModePick,
  resolveRuntimeMode,
} from "../../delegatedTaskModes.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestrationMcp from "../../OrchestratorMcpService.ts";
<<<<<<< HEAD
import {
  type Caller,
  newCommandId,
  readCaller,
  resolveProjectId,
  unavailable,
} from "../../threadAccess.ts";
=======
import { firstLineTitle } from "../../firstLineTitle.ts";
import { newCommandId, readCaller, resolveProjectId, unavailable } from "../../threadAccess.ts";
>>>>>>> 026cb37ba97241113ac20dc11849747393c3e640
import { ProjectToolkit } from "./tools.ts";

const isAboveCeilingError = Schema.is(OrchestratorRuntimeModeAboveCeilingError);

function projectFailure(error: Project.ProjectServiceError) {
  if (error._tag === "ProjectOperationError") return unavailable();
  const message =
    error._tag === "ProjectInvalidError"
      ? error.detail
      : error._tag === "ProjectNotFoundError"
        ? "The project was not found."
        : error._tag === "ProjectConflictError"
          ? "The workspace is already registered to a project."
          : "The project is not empty; force=true is required to delete it.";
  return new OrchestratorMcpFailure({ code: "invalid_request", message });
}

function worktreeCheckHint(
  error:
    | ThreadLaunch.ThreadLaunchBaseRefError
    | ThreadLaunch.ThreadLaunchBranchExistsError
    | ThreadLaunch.ThreadLaunchBranchConflictError
    | ThreadLaunch.ThreadLaunchNotRepositoryError
    | ThreadLaunch.ThreadLaunchRepositoryUnusableError
    | TaskFolderError,
  strategy: { readonly startFromOrigin?: boolean | undefined },
) {
  if (error._tag === "TaskFolderError")
    return "Pass `repositories` paths from the project's tracked Git folders.";
  if (error._tag === "ThreadLaunchRepositoryUnusableError")
    return `Fix the repository's Git configuration, or use workspaceStrategy: {type: "root"}.`;
  if (error._tag === "ThreadLaunchNotRepositoryError")
    return `Use workspaceStrategy: {type: "root"}, or pass the projectId of a Git repository.`;
  if (error._tag === "ThreadLaunchBranchExistsError")
    return "Pass a branch name that does not exist yet, or omit branch to get a generated name.";
  if (error._tag === "ThreadLaunchBranchConflictError") {
    const sibling = error.branch.replaceAll("/", "-");
    return `Use a name that does not nest under or contain an existing branch${
      sibling === error.branch ? "" : `, such as "${sibling}"`
    }.`;
  }
  return `Pass a branch, tag, or commit that exists there${
    strategy.startFromOrigin === true
      ? "; no remote of the project has it either."
      : ", or set startFromOrigin:true if it exists only on a remote."
  }`;
}

/**
 * Require project worktrees so launches cannot target arbitrary host directories. Returns the
 * path Git registered, so the thread stays bound to that worktree.
 */
const projectWorktreePath = Effect.fn("mcp.assertProjectWorktree")(function* (
  workspaceRoot: string,
  worktreePath: string,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const real = (path: string) => fileSystem.realPath(path).pipe(Effect.orElseSucceed(() => null));
  const registered = yield* git
    .listWorktreePaths(workspaceRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const requested = yield* real(worktreePath);
  for (const candidate of registered) {
    if (requested !== null && (yield* real(candidate)) === requested) return candidate;
  }
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message:
      "worktreePath must be one of the project's git worktrees. t3_worktree_list shows them.",
  });
});

/** The composer falls back to the project's t3.json when no setting picks the mode. */
const projectFileThreadEnvMode = Effect.fn("mcp.projectFileThreadEnvMode")(function* (
  workspaceRoot: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem
    .readFileString(`${workspaceRoot}/${T3_PROJECT_FILE_NAME}`)
    .pipe(Effect.orElseSucceed(() => null));
  return resolveProjectFileBackedSetting(
    "defaultThreadEnvMode",
    null,
    contents === null ? null : parseT3ProjectFile(contents),
  ).value;
});

// Anchored to the fatal line: other diagnostics, such as a dubious-ownership refusal, quote the path.
const NON_REPOSITORY_FATAL =
  /^fatal: (?:not a git repository|gitfile does not point to a valid repository)/im;

/** Branches from the checkout's current branch, as the composer does; a checkout with no commit or a detached HEAD stays shared. */
const defaultWorktreeStrategy = Effect.fn("mcp.defaultWorktreeStrategy")(function* (
  workspaceRoot: string,
): Effect.fn.Return<
  OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
  OrchestratorMcpFailure,
  GitVcsDriver.GitVcsDriver
> {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const unreadable = new OrchestratorMcpFailure({
    code: "orchestration_error",
    message:
      "Could not read the project's current branch for the new worktree. No thread was created. Retry, or pass workspaceStrategy.",
  });
  const commit = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      // Not peeled: a branch whose tip object is missing still resolves, so only an unborn HEAD exits 1.
      args: ["rev-parse", "--verify", "--quiet", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  // Only Git saying "no commit yet" (exit 1) or "not a repository" keeps the launch shared.
  if (commit?.exitCode === 1 || (commit !== null && NON_REPOSITORY_FATAL.test(commit.stderr)))
    return undefined;
  if (commit?.exitCode !== 0) return yield* unreadable;
  // symbolic-ref skips the index, so a held index lock cannot drop the launch into the shared checkout.
  const head = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (head?.exitCode === 1) return undefined;
  const branch = head?.exitCode === 0 ? head.stdout.trim() : "";
  if (branch.length === 0) return yield* unreadable;
  return { type: "worktree" as const, baseRef: branch };
});

/** A fixed-length id, so a long key fits in the scratch folder name derived from it. */
const launchCommandId = Effect.fn("mcp.launchCommandId")(function* (
  namespace: string,
  key: string,
) {
  const crypto = yield* Digest.Digest;
  // @effect-diagnostics-next-line globalJsonInEffect:off - a JSON pair keeps the caller apart from the key.
  const bytes = new TextEncoder().encode(JSON.stringify([namespace, key]));
  const digest = yield* crypto.digest(Digest.sha256, bytes).pipe(Effect.mapError(unavailable));
  return CommandId.make(`mcp:launch:${Hex.encode(digest)}`);
});

const access = Effect.gen(function* () {
  yield* readCaller();
  return yield* Project.ProjectService;
});
<<<<<<< HEAD
/**
 * A delegated child's open task here, or the successor a retry of its launch already made.
 * Undefined when the caller has no open task here, so the launch makes a top-level thread.
 */
const findDelegatedHandoff = Effect.fn("mcp.findDelegatedHandoff")(function* (
  context: Caller,
  commandId: CommandId,
) {
  const { caller, threads } = context;
  if (
    caller === undefined ||
    caller.lineage.relationshipToParent !== "subagent" ||
    caller.forkedFrom?.type !== "node"
  )
    return undefined;
  const ownerThreadId = caller.ownerThreadId ?? caller.lineage.parentThreadId;
  if (ownerThreadId === null) return undefined;
  const handoffCommandId = CommandId.make(`${commandId}:handoff`);
  const successorThreadId = IdAllocator.derive.delegatedTaskThread({
    commandId: handoffCommandId,
  });
  const readSuccessor = threads.getThreadShell(successorThreadId).pipe(
    Effect.mapError(unavailable),
    Effect.map((shell) => (shell === null || shell.deletedAt !== null ? undefined : shell)),
  );
  // A retry with the same key replays the handoff it already made.
  const replayed = yield* readSuccessor;
  if (replayed !== undefined) return { replayed, readSuccessor } as const;
  const { subagents } = yield* threads
    .getThreadRecords(ownerThreadId, ["subagents"], { subagentChildThreadIds: [caller.id] })
    .pipe(Effect.mapError(unavailable));
  const task = subagents
    .filter(
      (row) =>
        row.origin === "app_owned" &&
        row.childThreadId === caller.id &&
        row.result === null &&
        row.completedAt === null &&
        row.cancelledRunId === undefined &&
        row.transferredTo === undefined,
    )
    .toSorted(
      (a, b) =>
        (b.startedAt === null ? 0 : DateTime.toEpochMillis(b.startedAt)) -
        (a.startedAt === null ? 0 : DateTime.toEpochMillis(a.startedAt)),
    )[0];
  if (task === undefined) return undefined;
  return {
    replayed: undefined,
    readSuccessor,
    callerId: caller.id,
    ownerThreadId,
    handoffCommandId,
    taskId: task.id,
  } as const;
});

/**
 * A delegated child that launches its successor hands its open task over: the successor starts as
 * a child of the same parent, in the caller's own project and checkout, and the parent's task,
 * wait, cancel and result follow it. Fails when the task ended first; it never falls back to a
 * top-level thread.
 */
const handOffDelegatedTask = Effect.fn("mcp.handOffDelegatedTask")(function* (
  handoff: NonNullable<Effect.Success<ReturnType<typeof findDelegatedHandoff>>>,
  input: {
    readonly context: Caller;
    readonly title: string | undefined;
    readonly message: string | undefined;
    readonly attachmentCount: number;
    readonly modelSelection: ModelSelection;
    /** The selection the agent chose, as a launch stamps it; the successor's runs need it. */
    readonly agentExecutionIntent: AgentExecutionIntent;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  },
) {
  if (handoff.replayed !== undefined) return handoff.replayed;
  if (input.attachmentCount > 0 || input.message === undefined || input.message.trim() === "")
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "A delegated child's successor needs a message and takes no attachments: it continues your task under your parent. Send attachments after it starts.",
    });
  yield* input.context.threads
    .dispatch({
      type: "delegated_task.handoff",
      commandId: handoff.handoffCommandId,
      createdBy: "agent",
      creationSource: "mcp",
      parentThreadId: handoff.ownerThreadId,
      taskId: handoff.taskId,
      fromChildThreadId: handoff.callerId,
      ...(input.title === undefined ? {} : { title: input.title }),
      message: input.message,
      modelSelection: input.modelSelection,
      agentExecutionIntent: input.agentExecutionIntent,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
    })
    .pipe(
      Effect.catch((error) =>
        Effect.logInfo("mcp.thread-launch.handoff-refused", { taskId: handoff.taskId, error }),
      ),
    );
  const successor = yield* handoff.readSuccessor;
  if (successor !== undefined) return successor;
  // No successor: the task ended or was cancelled first. A delegated child never starts a thread
  // elsewhere, so the launch fails instead of making a top-level thread.
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message:
      "Your delegated task ended before the handoff, so no successor was started. Report your result to your parent instead.",
  });
});

const launchThread = McpToolAccess.startsThreads(
  (input: Tool.Parameters<typeof ProjectToolkit.tools.t3_thread_launch>) => input,
  (request, { runtimeMode, interactionMode, linkOrigin }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const context = yield* readCaller();
      const { caller } = context;
      // A retry with the same key replays the first launch: the ids derive
      // from the caller and the key, and the launch service replays a
      // command it already accepted.
      const commandId =
        request.clientRequestId === undefined
          ? yield* newCommandId()
          : yield* launchCommandId(scope.requestNamespace, request.clientRequestId);
      // A delegated child's successor stays in the child's project and checkout, so its result
      // reaches the parent; another project, scratch or workspace would make a top-level thread.
      const handoff = yield* findDelegatedHandoff(context, commandId);
      const {
        projectId: _projectId,
        scratch: _scratch,
        workspaceStrategy: _workspaceStrategy,
        ...sameWorkspace
      } = request;
      const input: typeof request = handoff === undefined ? request : sameWorkspace;
      const workspaceIgnored =
        handoff !== undefined &&
        (request.projectId !== undefined ||
          request.scratch !== undefined ||
          request.workspaceStrategy !== undefined);
      const threadId = ThreadId.make(commandId);
      const messageId = MessageId.make(commandId);
      // A delegated child's handoff already continues its task under its parent; nothing folds.
      const successorOf = handoff === undefined ? request.successorOf : undefined;
      if (successorOf !== undefined) {
        const shell = yield* context.threads
          .getThreadShell(successorOf)
          .pipe(Effect.mapError(unavailable));
        const predecessor =
          shell === null
            ? null
            : (yield* context.threads
                .getThreadRecords(successorOf, [])
                .pipe(Effect.mapError(unavailable))).thread;
        const current =
          predecessor?.supersededBy == null
            ? null
            : yield* context.threads
                .getThreadShell(predecessor.supersededBy.threadId)
                .pipe(Effect.mapError(unavailable));
        const rejection = ThreadTakeover.successorOfRejection({
          callerThreadId: caller?.id,
          successorThreadId: threadId,
          predecessor,
          liveSuccessorThreadId: current?.archivedAt === null ? current.id : undefined,
        });
        if (rejection !== null)
          return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: rejection });
      }
      const attachments = input.attachments ?? [];
      if (attachments.some((attachment) => !Claims.attachmentIsPendingUpload(attachment)))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A new thread accepts only pending attachment uploads.",
        });
      if (
        input.scratch === true &&
        (input.projectId !== undefined || input.workspaceStrategy !== undefined)
      )
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "scratch:true picks its own project and folder; omit projectId and workspaceStrategy.",
        });
      const projectId =
        input.scratch === true
          ? (yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
              Effect.flatMap((folders) => folders.ensureScratchProject),
              Effect.mapError(
                (error) =>
                  new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: error.message,
                  }),
              ),
            )).projectId
          : yield* resolveProjectId(context, input.projectId);
      // A retry of an accepted launch replays it: it keeps the model it started
      // with and skips the checks only a new launch needs, which the project
      // may no longer pass, such as a base branch deleted since.
      const launched =
        input.clientRequestId === undefined
          ? null
          : yield* context.threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
      const launchedModel =
        launched === null || launched.deletedAt !== null ? undefined : launched.modelSelection;
      const replaying = launchedModel !== undefined;
      if (!replaying) {
        const providersForPolicy = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
        const requestedProvider = providersForPolicy.find(
          (candidate) => candidate.instanceId === input.modelSelection?.instanceId,
        );
        if (requestedProvider !== undefined && input.modelSelection !== undefined)
          yield* OrchestrationMcp.requireAdvertisedModel(
            requestedProvider,
            input.modelSelection.model,
          );
        const modelPolicyError = agentModelPolicy({
          selection: input.modelSelection,
          provider: providersForPolicy.find(
            (candidate) => candidate.instanceId === input.modelSelection?.instanceId,
          ),
        });
        if (modelPolicyError !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: modelPolicyError,
          });
      }
      const project = replaying
        ? undefined
        : yield* Project.ProjectService.pipe(
            Effect.flatMap((projects) => projects.getById(projectId)),
            Effect.mapError(unavailable),
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new OrchestratorMcpFailure({
                      code: "invalid_request",
                      message: "The project was not found.",
                    }),
                  ),
                onSome: Effect.succeed,
              }),
            ),
          );
      if (project !== undefined && input.workspaceStrategy?.type === "existing_worktree")
        yield* assertProjectWorktree(project.workspaceRoot, input.workspaceStrategy.worktreePath);
      if (!replaying && input.modelSelection !== undefined) {
        const { instanceId, model } = input.modelSelection;
        const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
        const provider = providers.find((candidate) => candidate.instanceId === instanceId);
        if (provider !== undefined) yield* OrchestrationMcp.requireAdvertisedModel(provider, model);
      }
      const projectSettings =
        project === undefined
          ? undefined
          : yield* ServerSettings.ServerSettingsService.pipe(
              Effect.flatMap((settings) => settings.getSettings),
              Effect.mapError(unavailable),
              Effect.map(
                (settings) => resolveProjectSettings(settings, projectId, project).settings,
              ),
            );
      // An omitted startFromOrigin follows the new-worktree setting, as the composer and
      // t3_worktree_handoff do. Otherwise a stale local branch silently becomes the base.
      const strategy =
        projectSettings !== undefined &&
        input.workspaceStrategy?.type === "worktree" &&
        input.workspaceStrategy.startFromOrigin === undefined
          ? {
              ...input.workspaceStrategy,
              startFromOrigin: projectSettings.newWorktreesStartFromOrigin,
            }
          : input.workspaceStrategy;
      // Reject unresolved base refs and blocked branch names before accepting a launch; worktree provisioning happens later.
      if (!replaying && strategy?.type === "worktree")
        yield* ThreadLaunch.ThreadLaunchService.pipe(
          Effect.flatMap((launches) =>
            launches.checkWorktreeBase({ projectId, workspaceStrategy: strategy }),
          ),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "invalid_request",
                message: `${error.message} No thread was created. ${worktreeCheckHint(error, strategy)}`,
              }),
          ),
        );
      // A caller outside a thread has nothing to inherit, so it starts with the
      // project's effective defaults, as the composer does. Its mode stays
      // within the ceiling it was approved with.
      const projectDefaults = caller === undefined ? projectSettings : undefined;
      const modelSelection =
        launchedModel ??
        input.modelSelection ??
        caller?.modelSelection ??
        (projectDefaults
          ? resolveNewThreadModelSelection({
              defaultSelection: projectDefaults.defaultModelSelection,
              fallbackSelection: projectDefaults.fallbackModelSelection,
              providers: yield* ProviderRegistry.ProviderRegistry.pipe(
                Effect.flatMap((registry) => registry.getProviders),
              ),
              settings: projectDefaults,
              projectId,
              now: DateTime.toEpochMillis(yield* DateTime.now),
            }).selection
          : null) ??
        undefined;
      if (modelSelection === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.",
        });
      let startedRuntimeMode =
        projectDefaults !== undefined && input.runtimeMode === undefined
          ? yield* resolveRuntimeMode(runtimeMode, projectDefaults.defaultRuntimeMode).pipe(
              Effect.orElseSucceed(() => runtimeMode),
            )
          : runtimeMode;
      if (!replaying) {
        const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
        startedRuntimeMode = yield* resolveRuntimeMode(startedRuntimeMode, input.runtimeMode, {
=======

/** Settings, not the project record, hold the default model and actions that new threads use. */
const withSavedProjectSettings = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService.pipe(
    Effect.flatMap((service) => service.getSettings),
    Effect.mapError(unavailable),
  );
  return (project: ProjectRecord) => {
    const resolved = resolveProjectSettings(settings, project.id, project);
    return {
      ...project,
      defaultModelSelection:
        resolved.sources.defaultModelSelection === "project"
          ? resolved.settings.defaultModelSelection
          : null,
      scripts: resolveProjectScripts(settings, project),
    };
  };
});

// The project is already committed, so a failed Settings read must not report the create as failed.
const withSavedProjectSettingsAfterCreate = withSavedProjectSettings.pipe(
  Effect.orElseSucceed(() => (project: ProjectRecord) => project),
);

export const layer = McpToolAccess.toLayer(ProjectToolkit, {
  t3_thread_launch: McpToolAccess.startsThreads(
    (input) => input,
    (input, { runtimeMode, interactionMode, linkOrigin }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const context = yield* readCaller();
        const { caller } = context;
        // A retry with the same key replays the first launch: the ids derive
        // from the caller and the key, and the launch service replays a
        // command it already accepted.
        const commandId =
          input.clientRequestId === undefined
            ? yield* newCommandId()
            : yield* launchCommandId(scope.requestNamespace, input.clientRequestId);
        const threadId = ThreadId.make(commandId);
        const messageId = MessageId.make(commandId);
        const attachments = input.attachments ?? [];
        if (input.generateTitle === true && !input.message?.trim() && attachments.length === 0)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Title generation requires a message or attachments. No thread was created.",
          });
        const schemaProblem =
          input.outputSchema === undefined
            ? null
            : outputRequestProblem(input.outputSchema, {
                text: input.message ?? "",
                attachments: input.attachments,
              });
        if (schemaProblem !== null || (input.outputSchema !== undefined && !input.message?.trim()))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: schemaProblem ?? "outputSchema needs a message that asks for the result.",
          });
        if (attachments.some((attachment) => !Claims.attachmentIsPendingUpload(attachment)))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A new thread accepts only pending attachment uploads.",
          });
        if (
          input.scratch === true &&
          (input.projectId !== undefined || input.workspaceStrategy !== undefined)
        )
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "scratch:true picks its own project and folder; omit projectId and workspaceStrategy.",
          });
        const projectId =
          input.scratch === true
            ? (yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
                Effect.flatMap((folders) => folders.ensureScratchProject),
                Effect.mapError(
                  (error) =>
                    new OrchestratorMcpFailure({
                      code: "orchestration_error",
                      message: error.message,
                    }),
                ),
              )).projectId
            : yield* resolveProjectId(context, input.projectId);
        // A retry of an accepted launch replays it: it keeps the model it started
        // with and skips the checks only a new launch needs, which the project
        // may no longer pass, such as a base branch deleted since.
        const launched =
          input.clientRequestId === undefined
            ? null
            : yield* context.threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
        const launchedModel =
          launched === null || launched.deletedAt !== null ? undefined : launched.modelSelection;
        const replaying = launchedModel !== undefined;
        if (launched !== null && replaying && launched.projectId !== projectId)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A launch retry must use the original project.",
          });
        const project =
          replaying && input.workspaceStrategy?.type !== "existing_worktree"
            ? undefined
            : yield* Project.ProjectService.pipe(
                Effect.flatMap((projects) => projects.getById(projectId)),
                Effect.mapError(unavailable),
                Effect.flatMap(
                  Option.match({
                    onNone: () =>
                      Effect.fail(
                        new OrchestratorMcpFailure({
                          code: "invalid_request",
                          message: "The project was not found.",
                        }),
                      ),
                    onSome: Effect.succeed,
                  }),
                ),
              );
        const workspaceStrategy =
          project !== undefined && input.workspaceStrategy?.type === "existing_worktree"
            ? {
                ...input.workspaceStrategy,
                worktreePath: yield* projectWorktreePath(
                  project.workspaceRoot,
                  input.workspaceStrategy.worktreePath,
                ),
              }
            : input.workspaceStrategy;
        let validatedModelSelection = input.modelSelection;
        if (!replaying && input.modelSelection !== undefined) {
          const requestedSelection = input.modelSelection;
          const { instanceId, model } = requestedSelection;
          const registry = yield* ProviderRegistry.ProviderRegistry;
          // The thread runs in this folder, whose own provider config can add models.
          const cwd =
            workspaceStrategy?.type === "existing_worktree"
              ? workspaceStrategy.worktreePath
              : project?.workspaceRoot;
          const validateSelection = Effect.fn("mcp.validateLaunchModelSelection")(function* (
            providers: ReadonlyArray<ServerProvider>,
          ): Effect.fn.Return<ModelSelection, OrchestratorMcpFailure> {
            const provider = OrchestrationMcp.withWorkspaceModels(providers, cwd).find(
              (candidate) => candidate.instanceId === instanceId,
            );
            // Checked with the same provider snapshot that validates the options below.
            yield* refuseAgentModePick({
              callerRuntimeMode: context.limits.runtimeMode,
              picked: requestedSelection.options,
              descriptors: providerOptionDescriptors(provider),
              held:
                caller?.modelSelection.instanceId === instanceId
                  ? caller.modelSelection.options
                  : undefined,
            });
            if (provider === undefined) return requestedSelection;
            const optionCatalogModel = OrchestrationMcp.modelCatalogSwitchedByOptions(
              provider,
              model,
              requestedSelection.options,
            );
            if (optionCatalogModel === undefined) {
              yield* OrchestrationMcp.requireAdvertisedModel(provider, model);
            }
            const options = yield* OrchestrationMcp.validateModelOptions(
              provider,
              model,
              requestedSelection.options,
              optionCatalogModel,
            );
            return options === undefined || options === requestedSelection.options
              ? requestedSelection
              : { ...requestedSelection, options };
          });
          const checked = validateSelection(yield* registry.getProviders);
          validatedModelSelection = yield* cwd === undefined
            ? checked
            : checked.pipe(
                Effect.catchIf(
                  (error) => error.code === "model_unavailable",
                  () =>
                    Project.ProjectService.pipe(
                      Effect.flatMap((projects) => projects.workspaceScanDirectory(cwd)),
                      Effect.flatMap((scanCwd) =>
                        registry.refreshWorkspaceSnapshot({ instanceId, cwd, scanCwd }),
                      ),
                      Effect.flatMap(validateSelection),
                    ),
                ),
              );
        }
        const projectSettings =
          replaying || project === undefined
            ? undefined
            : yield* ServerSettings.ServerSettingsService.pipe(
                Effect.flatMap((settings) => settings.getSettings),
                Effect.mapError(unavailable),
                Effect.map(
                  (settings) => resolveProjectSettings(settings, projectId, project).settings,
                ),
              );
        // An outside caller that names no workspace follows the new-threads-in-a-worktree
        // default, as the composer does.
        const requestedStrategy =
          workspaceStrategy === undefined &&
          caller === undefined &&
          project !== undefined &&
          projectSettings !== undefined &&
          (projectSettings.defaultThreadEnvMode ??
            (yield* projectFileThreadEnvMode(project.workspaceRoot))) === "worktree"
            ? yield* defaultWorktreeStrategy(project.workspaceRoot)
            : workspaceStrategy;
        // An omitted startFromOrigin follows the new-worktree setting, as the composer and
        // t3_worktree_handoff do. Otherwise a stale local branch silently becomes the base.
        const strategy =
          projectSettings !== undefined &&
          requestedStrategy?.type === "worktree" &&
          requestedStrategy.startFromOrigin === undefined
            ? {
                ...requestedStrategy,
                startFromOrigin: projectSettings.newWorktreesStartFromOrigin,
              }
            : requestedStrategy;
        // Reject unresolved base refs and blocked branch names before accepting a launch; worktree provisioning happens later.
        if (!replaying && strategy?.type === "worktree")
          yield* ThreadLaunch.ThreadLaunchService.pipe(
            Effect.flatMap((launches) =>
              launches.checkWorktreeBase({ projectId, workspaceStrategy: strategy }),
            ),
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: "invalid_request",
                  message: `${error.message} No thread was created. ${worktreeCheckHint(error, strategy)}`,
                }),
            ),
          );
        // A caller outside a thread has nothing to inherit, so it starts with the
        // project's effective defaults, as the composer does. Its mode stays
        // within the ceiling it was approved with.
        const projectDefaults = caller === undefined ? projectSettings : undefined;
        const modelSelection =
          launchedModel ??
          validatedModelSelection ??
          caller?.modelSelection ??
          (projectDefaults
            ? resolveNewThreadModelSelection({
                defaultSelection: projectDefaults.defaultModelSelection,
                fallbackSelection: projectDefaults.fallbackModelSelection,
                providers: yield* ProviderRegistry.ProviderRegistry.pipe(
                  Effect.flatMap((registry) => registry.getProviders),
                ),
                settings: projectDefaults,
                projectId,
                now: DateTime.toEpochMillis(yield* DateTime.now),
              }).selection
            : null) ??
          undefined;
        if (modelSelection === undefined)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.",
          });
        let startedRuntimeMode =
          projectDefaults !== undefined && input.runtimeMode === undefined
            ? yield* resolveRuntimeMode(runtimeMode, projectDefaults.defaultRuntimeMode).pipe(
                Effect.orElseSucceed(() => runtimeMode),
              )
            : runtimeMode;
        if (!replaying) {
          const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
          startedRuntimeMode = yield* resolveRuntimeMode(startedRuntimeMode, input.runtimeMode, {
            modelSelection,
            supportedRuntimeModes: providers.find(
              (provider) => provider.instanceId === modelSelection.instanceId,
            )?.supportedRuntimeModes,
          });
        }
        const result = yield* ThreadMessageIntake.launchThread({
          commandId,
          threadId,
          projectId,
          title: firstLineTitle(input.title) ?? input.title,
          ...(input.generateTitle === undefined ? {} : { generateTitle: input.generateTitle }),
          ...(input.generateTitle === true ? {} : { titleRenamed: true }),
>>>>>>> 026cb37ba97241113ac20dc11849747393c3e640
          modelSelection,
          supportedRuntimeModes: providers.find(
            (provider) => provider.instanceId === modelSelection.instanceId,
          )?.supportedRuntimeModes,
        });
      }
      const agentExecutionIntent: AgentExecutionIntent = {
        modelSelection: input.modelSelection ?? modelSelection,
        ...(input.interactionMode === "plan" ? { interactionMode: "plan" as const } : {}),
        ...(input.planningPurpose === undefined ? {} : { planningPurpose: input.planningPurpose }),
      };
      if (handoff !== undefined) {
        const successor = yield* handOffDelegatedTask(handoff, {
          context,
          title: input.title,
          message: input.message,
          attachmentCount: attachments.length,
          modelSelection,
          agentExecutionIntent,
          runtimeMode: startedRuntimeMode,
          interactionMode,
<<<<<<< HEAD
        });
=======
          // A worker gets its caller's tools as they are now; later changes stay with the caller.
          ...(caller?.toolOverrides === undefined ? {} : { toolOverrides: caller.toolOverrides }),
          workspaceStrategy: strategy ?? { type: "root" },
          // A blank message is no message: clients that fill every optional field send "".
          ...(!input.message?.trim() && attachments.length === 0
            ? {}
            : {
                initialMessage: {
                  messageId,
                  ...(caller === undefined ? {} : { senderThreadId: caller.id }),
                  text: input.message ?? "",
                  attachments,
                  ...(input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema }),
                },
              }),
          createdBy: "agent",
          creationSource: "mcp",
          ...(linkOrigin === undefined ? {} : { linkOrigin }),
          // Kept only alongside linkOrigin: thread.create drops it otherwise.
          ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
          // A link's word for it, like `delegatedFrom`: nothing else may name a run.
          ...(linkOrigin === undefined || input.workflowRun === undefined
            ? {}
            : { workflowRun: input.workflowRun }),
        }).pipe(
          Effect.mapError((error) => {
            if (error._tag === "AttachmentClaimError") {
              return new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: error.message,
              });
            }
            if (error._tag === "ThreadManagementProviderInstanceDisabledError") {
              return new OrchestratorMcpFailure({
                code: "invalid_request",
                message: error.message,
              });
            }
            // The administrator's ceiling refuses the mode; say so rather than "unavailable".
            if (error._tag === "ThreadLaunchError" && isAboveCeilingError(error.cause)) {
              return new OrchestratorMcpFailure({
                code: "invalid_request",
                message: error.cause.message,
              });
            }
            return unavailable();
          }),
        );
        const thread = result.projection.thread;
        const run = result.projection.runs.find((run) => run.userMessageId === messageId);
>>>>>>> 026cb37ba97241113ac20dc11849747393c3e640
        return {
          threadId: successor.id,
          link: McpInvocationContext.threadLinkFor(scope, successor.id, successor.title),
          projectId: successor.projectId,
          modelSelection: successor.modelSelection,
          runId: null,
          status: null,
          ...(workspaceIgnored || request.successorOf !== undefined
            ? {
                workspace: `same as caller; ${[
                  ...(workspaceIgnored ? ["projectId/scratch/workspaceStrategy"] : []),
                  ...(request.successorOf === undefined ? [] : ["successorOf"]),
                ].join(", ")} ignored`,
              }
            : {}),
        };
      }
      const result = yield* ThreadMessageIntake.launchThread({
        commandId,
        threadId,
        projectId,
        title: input.title,
        modelSelection,
        agentExecutionIntent,
        runtimeMode: startedRuntimeMode,
        interactionMode,
        workspaceStrategy: strategy ?? { type: "root" },
        ...(input.message === undefined && attachments.length === 0
          ? {}
          : {
              initialMessage: {
                messageId,
                ...(caller === undefined ? {} : { senderThreadId: caller.id }),
                text: input.message ?? "",
                attachments,
              },
            }),
        createdBy: "agent",
        creationSource: "mcp",
        ...(linkOrigin === undefined ? {} : { linkOrigin }),
        // Kept only alongside linkOrigin: thread.create drops it otherwise.
        ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
        // Proves a later takeover by this caller; only the bound thread context can set it.
        ...(caller === undefined
          ? {}
          : { launchedBy: { threadId: caller.id, commandId, at: yield* DateTime.now } }),
        ...(successorOf === undefined
          ? {}
          : { succeeds: { threadId: successorOf, commandId, at: yield* DateTime.now } }),
      }).pipe(
        Effect.mapError((error) => {
          if (error._tag === "AttachmentClaimError") {
            return new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: error.message,
            });
          }
          if (error._tag === "ThreadManagementProviderInstanceDisabledError") {
            return new OrchestratorMcpFailure({
              code: "invalid_request",
              message: error.message,
            });
          }
          // The administrator's ceiling refuses the mode; say so rather than "unavailable".
          if (error._tag === "ThreadLaunchError" && isAboveCeilingError(error.cause)) {
            return new OrchestratorMcpFailure({
              code: "invalid_request",
              message: error.cause.message,
            });
          }
          return unavailable();
        }),
      );
      const thread = result.projection.thread;
      const run = result.projection.runs.find((run) => run.userMessageId === messageId);
      return {
        threadId: thread.id,
        link: McpInvocationContext.threadLinkFor(scope, thread.id, thread.title),
        projectId: thread.projectId,
        modelSelection: thread.modelSelection,
        runId: run?.id ?? null,
        status: run?.status ?? null,
      };
    }),
  // The launched thread carries the caller's link, if it has one.
  "stamped",
);

export const layer = McpToolAccess.toLayer(ProjectToolkit, {
  t3_thread_launch: McpToolAccess.aroundForwarding(launchThread, (input, environmentId, send) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const forwarding = yield* Effect.serviceOption(PeerForwarding.PeerForwarding);
      if (Option.isNone(forwarding))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Linked environments are unavailable.",
        });
      yield* forwarding.value.checkLaunch(scope, environmentId, {
        runtimeMode: input.runtimeMode,
        attachments: input.attachments,
      });
      yield* RemoteDelegation.requireRemoteAgentModelPolicy(scope, environmentId, forwarding.value);
      return yield* send;
    }),
  ),
  t3_thread_import: McpToolAccess.startsThreads(
    (input) => input,
    (input, { runtimeMode, interactionMode, linkOrigin }) =>
      Effect.gen(function* () {
        // The receiving half of a move, which only arrives over a link.
        const scope = yield* McpInvocationContext.McpInvocationContext;
        if (scope.client?.linked !== true)
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Only a linked environment moving a thread here can import one.",
          });
        if (input.messages.some((message) => Option.isNone(DateTime.make(message.createdAt))))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Every message needs a createdAt that is a date.",
          });
        const projects = yield* access;
        const project = yield* projects
          .getById(input.projectId)
          .pipe(Effect.mapError(unavailable), Effect.map(Option.getOrUndefined));
        if (project === undefined)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The project was not found.",
          });
        if (input.worktreePath !== undefined && input.bundle !== undefined)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A bundle lands in a new worktree; omit worktreePath.",
          });
        const worktreePath =
          input.worktreePath === undefined
            ? undefined
            : yield* projectWorktreePath(project.workspaceRoot, input.worktreePath);
        const cwd = worktreePath ?? project.workspaceRoot;
        const registry = yield* ProviderRegistry.ProviderRegistry;
        const { instanceId, options } = input.modelSelection;
        let providers = yield* registry.getProviders;
        const workspaceSnapshot = providers
          .find((candidate) => candidate.instanceId === instanceId)
          ?.workspaceSnapshots?.find((snapshot) => snapshot.cwd === cwd);
        if (runtimeMode !== "full-access" && options?.length && workspaceSnapshot === undefined) {
          const scanCwd = yield* projects.workspaceScanDirectory(cwd);
          providers = yield* registry.refreshWorkspaceSnapshot({ instanceId, cwd, scanCwd });
        }
        const provider = OrchestrationMcp.withWorkspaceModels(providers, cwd).find(
          (candidate) => candidate.instanceId === instanceId,
        );
        yield* refuseAgentModePick({
          callerRuntimeMode: runtimeMode,
          picked: input.modelSelection.options,
          descriptors: providerOptionDescriptors(provider),
          held: undefined,
        });
        // A mode this provider does not offer steps down, so the thread shows what it runs in.
        const offeredMode = yield* resolveRuntimeMode(runtimeMode, undefined, {
          modelSelection: input.modelSelection,
          supportedRuntimeModes: provider?.supportedRuntimeModes,
        });
        const imports = yield* ThreadImportService.ThreadImportService;
        const handoffs = yield* HandoffImport.HandoffImport;
        const bundle = input.bundle;
        const workspace =
          bundle === undefined
            ? undefined
            : handoffs.applyBundle({
                projectId: input.projectId,
                repoRoot: project.workspaceRoot,
                handoffId: input.source.handoffId,
                fenced: linkOrigin !== undefined && linkOriginIsFenced(linkOrigin),
                bundle,
                uploadOwner: McpInvocationContext.pendingUploadOwner(scope),
              });
        return yield* imports
          .importThread({
            ...input,
            ...(worktreePath === undefined ? {} : { worktreePath }),
            runtimeMode: offeredMode,
            interactionMode,
            linkOrigin,
            ...(workspace === undefined ? {} : { workspace }),
          })
          .pipe(
            Effect.mapError((error) =>
              error._tag === "OrchestratorMcpFailure"
                ? error
                : new OrchestratorMcpFailure({
                    code:
                      error._tag === "ThreadImportProjectMismatchError" ||
                      error._tag === "ThreadImportOtherLinkError"
                        ? "invalid_request"
                        : "orchestration_error",
                    message: error.message,
                  }),
            ),
          );
      }),
    // A moved thread carries the link that moved it, like a launch.
    "stamped",
  ),
  t3_project_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      // Identities are resolved: linked environments find this side's project by repository.
      const page = yield* projects
        .listPage({ cursor: input.cursor ?? 0, limit: input.limit ?? 20 })
        .pipe(Effect.mapError(unavailable));
      return { ...page, projects: page.projects.map(yield* withSavedProjectSettings) };
    }),
  ),
  t3_project_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      const result = yield* projects.getById(input.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(result))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      return (yield* withSavedProjectSettings)(result.value);
    }),
  ),
  t3_hook_capabilities: McpToolAccess.reads(() =>
    Effect.succeed({
      version: 2,
      events: HOOK_EVENT_COVERAGE,
      codexBridge: codexHookBridgeConfig(),
      reviewRequired: true,
    }),
  ),
  t3_hook_test: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const registry = yield* HookRegistry.HookRegistry;
      return yield* registry.simulate(input).pipe(
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "The hook test failed, timed out or returned an invalid decision. No hook was changed or enabled.",
            }),
        ),
      );
    }),
  ),
  t3_user_ping: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const { caller, threads } = yield* readCaller();
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An active agent thread is required.",
        });
      const projection = yield* threads
        .getThreadRecords(caller.id, ["runs"])
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.findLast((run) => run.status === "running");
      if (run === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A running agent thread is required.",
        });
      const automation = yield* HookAutomation.HookAutomation;
      yield* automation
        .ping({ projectId: caller.projectId, threadId: caller.id, runId: run.id }, input)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return { recorded: true };
    }),
  ),
  t3_usage_budget: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const { caller } = yield* readCaller();
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An active agent thread is required.",
        });
      const budgets = yield* UsageBudgetService.UsageBudgetService;
      const { thread } = yield* budgets
        .status({ threadId: caller.id })
        .pipe(Effect.mapError(unavailable));
      if (thread === undefined) return yield* unavailable();
      return { summary: usageBudgetSummary(thread), status: thread };
    }),
  ),
  t3_hook_work: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const { caller, threads } = yield* readCaller();
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An active agent thread is required.",
        });
      const projection = yield* threads
        .getThreadRecords(caller.id, ["runs"])
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.findLast((run) => run.status === "running");
      if (run === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A running agent thread is required.",
        });
      const automation = yield* HookAutomation.HookAutomation;
      yield* automation
        .work({ projectId: caller.projectId, threadId: caller.id, runId: run.id }, input)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return { recorded: true };
    }),
  ),
  t3_hook_resource: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const { caller, threads } = yield* readCaller();
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An active agent thread is required.",
        });
      const projection = yield* threads
        .getThreadRecords(caller.id, ["runs"])
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.findLast((run) => run.status === "running");
      if (run === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A running agent thread is required.",
        });
      const automation = yield* HookAutomation.HookAutomation;
      const lease = yield* automation
        .resource({ projectId: caller.projectId, threadId: caller.id, runId: run.id }, input)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return {
        lease,
        message:
          lease?.status === "released"
            ? lease.backendEnded
              ? "Managed lease released; agent reported backend acknowledgement."
              : "Managed lease released; native backend release is not proven."
            : "Native interception requires a human-trusted provider bridge. Renew or end when your estimate expires.",
      };
    }),
  ),
  t3_hook_event: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const { caller, threads } = yield* readCaller();
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An active provider thread is required for hook events.",
        });
      const projection = yield* threads
        .getThreadRecords(caller.id, ["runs"])
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.findLast((run) => run.status === "running");
      if (run === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "No active run owns this event.",
        });
      const automation = yield* HookAutomation.HookAutomation;
      // Ending the actual backend must remain possible after the timer expires.
      if (
        input.event === "before_tool" &&
        computerUseOperation(input.toolName, input.toolInput) === "end"
      )
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            additionalContext:
              "End the native session, then record the acknowledged result with t3_hook_resource.",
          },
        };
      const decision = yield* automation
        .emit(
          { projectId: caller.projectId, threadId: caller.id, runId: run.id },
          input.event,
          input,
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      const messages = [...decision.messages];
      let allowed = decision.allowed;
      if (
        allowed &&
        input.event === "before_tool" &&
        computerUseOperation(input.toolName, input.toolInput) === "use"
      ) {
        const lease = yield* automation.checkComputerUse(caller.id).pipe(
          Effect.match({
            onFailure: (error) => ({ allowed: false, message: error.message }),
            onSuccess: () => ({ allowed: true, message: "" }),
          }),
        );
        allowed = lease.allowed;
        if (!lease.allowed) messages.push(lease.message);
      }
      if (input.event === "before_tool")
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            ...(allowed
              ? { additionalContext: messages.join("\n") }
              : {
                  permissionDecision: "deny",
                  permissionDecisionReason:
                    messages.join("\n") || "Blocked by an approved T3 hook.",
                }),
          },
        };
      return {
        ...(allowed ? {} : { decision: "block", reason: messages.join("\n") }),
        systemMessage: messages.join("\n"),
      };
    }),
  ),
  t3_hook_draft: McpToolAccess.writesHookDraft(
    (input) => input.projectId,
    (input) =>
      Effect.gen(function* () {
        const context = yield* readCaller();
        const projectId = yield* resolveProjectId(context, input.projectId);
        const registry = yield* HookRegistry.HookRegistry;
        return yield* registry
          .createDraft({ ...input, projectId, scope: input.scope ?? "all-projects" })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
            ),
          );
      }),
  ),
  t3_hook_stage_file: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = scope.thread;
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Staged files can only be prepared by an active provider thread.",
        });
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const { projection } = yield* threads
        .getThreadSnapshotWindow(caller.threadId, { rowLimit: 1 })
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.at(-1);
      if (run === undefined || run.status !== "running")
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A running thread is required for staged editing.",
        });
      let workspaceRoot = projection.thread.worktreePath;
      if (workspaceRoot === null) {
        const projects = yield* Project.ProjectService;
        const project = yield* projects
          .getById(projection.thread.projectId)
          .pipe(Effect.mapError(unavailable));
        if (Option.isNone(project))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The active thread's project workspace could not be resolved.",
          });
        workspaceRoot = project.value.workspaceRoot;
      } else {
        const isManagedWorktreePath = yield* makeIsManagedWorktreePath;
        if (!(yield* isManagedWorktreePath(workspaceRoot)))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The active thread is not bound to a verified T3-managed worktree.",
          });
      }
      const hooks = yield* HookRegistry.HookRegistry;
      const decision = yield* hooks
        .runEvent({
          projectId: projection.thread.projectId,
          event: "before_file_write",
          payload: {
            threadId: caller.threadId,
            runId: run.id,
            path: input.path,
            create: input.create,
          },
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      if (!decision.allowed)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: HookRegistry.blockedHookGuidance(
            decision.messages,
            "An active hook blocked this staged file.",
          ),
        });
      if (
        run.hookStageWorkspaceRoot !== undefined &&
        !HookStagingManager.sameHookWorkspace(workspaceRoot, run.hookStageWorkspaceRoot)
      )
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The workspace changed; staged files were retained in the original workspace.",
        });
      const session = HookStagingManager.makeHookStageSession({
        workspaceRoot,
        threadId: caller.threadId,
        runId: run.id,
        ...(run.hookStageOriginRunId === undefined
          ? {}
          : { stageOriginRunId: run.hookStageOriginRunId }),
      });
      return yield* Effect.tryPromise({
        try: () => HookStagingManager.stageHookFile(session, input),
        catch: (cause) =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: isHookStagingError(cause)
              ? cause.message
              : "The staged file could not be prepared.",
          }),
      });
    }),
  ),
  t3_hook_write_staged_file: McpToolAccess.writesThreadScoped((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = scope.thread;
      if (caller === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Staged files can only be written by an active provider thread.",
        });
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const { projection } = yield* threads
        .getThreadSnapshotWindow(caller.threadId, { rowLimit: 1 })
        .pipe(Effect.mapError(unavailable));
      const run = projection.runs.at(-1);
      if (run === undefined || run.status !== "running")
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A running thread is required for staged editing.",
        });
      let workspaceRoot = projection.thread.worktreePath;
      if (workspaceRoot === null) {
        const projects = yield* Project.ProjectService;
        const project = yield* projects
          .getById(projection.thread.projectId)
          .pipe(Effect.mapError(unavailable));
        if (Option.isNone(project))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The active thread's project workspace could not be resolved.",
          });
        workspaceRoot = project.value.workspaceRoot;
      } else {
        const isManagedWorktreePath = yield* makeIsManagedWorktreePath;
        if (!(yield* isManagedWorktreePath(workspaceRoot)))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The active thread is not bound to a verified T3-managed worktree.",
          });
      }
      const hooks = yield* HookRegistry.HookRegistry;
      const decision = yield* hooks
        .runEvent({
          projectId: projection.thread.projectId,
          event: "before_file_write",
          payload: { threadId: caller.threadId, runId: run.id, path: input.path, create: false },
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      if (!decision.allowed)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: HookRegistry.blockedHookGuidance(
            decision.messages,
            "An active hook blocked this staged file.",
          ),
        });
      if (
        run.hookStageWorkspaceRoot !== undefined &&
        !HookStagingManager.sameHookWorkspace(workspaceRoot, run.hookStageWorkspaceRoot)
      )
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The workspace changed; staged files were retained in the original workspace.",
        });
      const session = HookStagingManager.makeHookStageSession({
        workspaceRoot,
        threadId: caller.threadId,
        runId: run.id,
        ...(run.hookStageOriginRunId === undefined
          ? {}
          : { stageOriginRunId: run.hookStageOriginRunId }),
      });
      return yield* Effect.tryPromise({
        try: () => HookStagingManager.writeHookStagedFile(session, input),
        catch: (cause) =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: isHookStagingError(cause)
              ? cause.message
              : "The staged file could not be written.",
          }),
      });
    }),
  ),
  t3_project_create: McpToolAccess.writesEnvironment(
    ({ workspaceRoot, ...input }) =>
      Effect.gen(function* () {
        const projects = yield* Project.ProjectService;
        if (workspaceRoot === undefined) {
          // Only updates record model defaults; reject defaults that creation would silently drop.
          if (
            (input.scripts?.length ?? 0) > 0 ||
            (input.trackedFolders?.length ?? 0) > 0 ||
            input.createWorkspaceRootIfMissing !== undefined ||
            (input.defaultModelSelection !== undefined && input.defaultModelSelection !== null)
          )
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A project started from its title takes only a title; set scripts or defaultModelSelection afterwards with t3_project_update.",
            });
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          const created = yield* folders
            .createNamedProject({
              name: input.title,
              ...(input.scripts === undefined ? {} : { scripts: input.scripts }),
            })
            .pipe(
              Effect.mapError(
                (error) =>
                  new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: error.message,
                  }),
              ),
            );
          const project = yield* projects
            .getById(created.projectId)
            .pipe(
              Effect.mapError(unavailable),
              Effect.flatMap(
                Option.match({ onNone: () => Effect.fail(unavailable()), onSome: Effect.succeed }),
              ),
            );
          return {
            ...(yield* withSavedProjectSettingsAfterCreate)(project),
            ...(created.commitError === undefined ? {} : { commitError: created.commitError }),
          };
        }
        if (input.defaultModelSelection !== undefined && input.defaultModelSelection !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Creating a project does not set its default model; set defaultModelSelection afterwards with t3_project_update.",
          });
        const commandId = yield* newCommandId();
        const created = yield* projects
          .create({ ...input, workspaceRoot, commandId, projectId: ProjectId.make(commandId) })
          .pipe(Effect.mapError(projectFailure));
        return (yield* withSavedProjectSettingsAfterCreate)(created);
      }),
    // Linked work may bring the repository it works in; an existing
    // registered workspace is still refused.
    { linkedCallers: "allowed" },
  ),
  t3_project_update: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const projects = yield* Project.ProjectService;
      const updated = yield* projects
        .update({ ...input, commandId: yield* newCommandId() })
        .pipe(Effect.mapError(projectFailure));
      return (yield* withSavedProjectSettings)(updated);
    }),
  ),
  t3_project_delete: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      if (yield* folders.isScratchProject(input.projectId))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            '"No project" is the built-in scratch project and cannot be deleted through MCP. The user can remove it in Settings.',
        });
      const projects = yield* Project.ProjectService;
      const clones = yield* ProjectCloneTracker.ProjectCloneTracker;
      return yield* mutateProjectWithClone(projects, clones, {
        ...input,
        type: "project.delete",
        commandId: yield* newCommandId(),
      }).pipe(Effect.mapError(projectFailure));
    }),
  ),
  t3_project_clone: McpToolAccess.writesEnvironment(
    (input) =>
      Effect.gen(function* () {
        const repositories = yield* Repositories.SourceControlRepositoryService;
        // Agents' MCP calls have their own long budget, and an aborted call interrupts git.
        return yield* repositories.cloneRepository(input, { timeoutMs: null }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: error.detail,
              }),
          ),
        );
      }),
    // An existing destination is never adopted.
    { linkedCallers: "allowed" },
  ),
});
import { computerUseOperation, codexHookBridgeConfig } from "@t3tools/shared/hookToolBridge";

const isHookStagingError = Schema.is(HookStagingManager.HookStagingError);
