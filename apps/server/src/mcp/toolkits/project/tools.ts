import { McpAttachmentInput } from "../attachment/input.ts";
import {
  clampedPositiveInt,
  GitRefName,
  NonNegativeInt,
  ModelSelection,
  PROJECT_TRACKED_FOLDERS_MAX,
  TrimmedNonEmptyString,
  ThreadId,
  RunId,
  OrchestrationV2DelegatedFrom,
  OrchestrationV2WorkflowOrigin,
  OrchestrationV2RunStatus,
  RuntimeMode,
  ProviderInteractionMode,
  Project,
  ProjectCreatePayload,
  ProjectUpdatePayload,
  ProjectId,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  OrchestratorMcpModelSelection,
  SourceControlCloneRepositoryInput,
  SourceControlCloneRepositoryResult,
  HookDraftInput,
  HookTestInput,
  HookTestResult,
  HookResourceInput,
  HookWorkInput,
  UsageBudgetStatus,
  AgentPingInput,
  HookResourceResult,
  HookDefinition,
  HookStageFileInput,
  HookStageFileResult,
  HookWriteStagedFileInput,
  HookWriteStagedFileResult,
  OrchestratorMcpThreadImportInput,
  OrchestratorMcpThreadImportResult,
} from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as ServerConfig from "../../../config.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as HandoffImport from "../../../peer/handoff/HandoffImport.ts";
import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SourceControlRepositoryService from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as HookRegistry from "../../../hooks/HookRegistry.ts";
import * as HookAutomation from "../../../hooks/HookAutomation.ts";
import * as UsageBudgetService from "../../../usage/UsageBudgetService.ts";

const shared = {
  success: Project,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerSettings.ServerSettingsService,
    SecureRandom.SecureRandom,
  ],
};
const HookCapabilitiesTool = Tool.make("t3_hook_capabilities", {
  ...shared,
  description:
    "Read the host's hook events, actual enforcement boundaries and provider bridge setup before proposing a safeguard. Reserved or unavailable events do not run. Native provider hooks require separate human trust and are guardrails with coverage gaps.",
  parameters: Tool.EmptyParams,
  success: Schema.Json,
}).annotate(Tool.Readonly, true);
const HookTestTool = Tool.make("t3_hook_test", {
  ...shared,
  description:
    "Test one exact hook script against a harmless supplied event payload in the restricted hook runtime. Returns its SHA-256 and decision; performs no protected operation and changes no policy. Test allowed, denied and invalid-input cases before proposing an inactive draft. A simulation is not proof of native interception or external delivery.",
  parameters: HookTestInput,
  success: HookTestResult,
  dependencies: [...shared.dependencies, HookRegistry.HookRegistry],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
const ProjectListTool = Tool.make("t3_project_list", {
  ...shared,
  description: "List projects. Pages can shift.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    cursor: Schema.optional(NonNegativeInt),
    limit: Schema.optional(clampedPositiveInt(100)),
  }),
  success: Schema.Struct({
    projects: Schema.Array(Project),
    nextCursor: Schema.NullOr(NonNegativeInt),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectReadTool = Tool.make("t3_project_read", {
  ...shared,
  description: "Read one project: workspace and saved scripts.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectCreateTool = Tool.make("t3_project_create", {
  ...shared,
  description:
    "Register a project folder. `createWorkspaceRootIfMissing` creates it; a registered folder is rejected. No `workspaceRoot`: makes a git repo from `title` with README, icon, first commit (`commitError` on failure; project still exists). Clone first with `t3_project_clone` if needed.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...ProjectCreatePayload.fields,
    workspaceRoot: Schema.optional(ProjectCreatePayload.fields.workspaceRoot),
    defaultModelSelection: Schema.optional(Schema.NullOr(OrchestratorMcpModelSelection)),
  }),
  success: Schema.Struct({ ...Project.fields, commitError: Schema.optional(Schema.String) }),
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders],
}).annotate(Tool.Destructive, true);
const ProjectUpdateTool = Tool.make("t3_project_update", {
  ...shared,
  description: "Update one project's settings. Omitted fields are unchanged.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    ...ProjectUpdatePayload.fields,
    defaultModelSelection: Schema.optional(Schema.NullOr(OrchestratorMcpModelSelection)),
  }),
}).annotate(Tool.Destructive, true);
const ProjectDeleteTool = Tool.make("t3_project_delete", {
  ...shared,
  description: "Delete one project. Nonempty needs `force: true`. Folder on disk stays.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    force: Schema.optionalKey(Schema.Boolean),
  }),
  dependencies: [
    ...shared.dependencies,
    ProjectCloneTracker.ProjectCloneTracker,
    ManagedProjectFolders.ManagedProjectFolders,
  ],
}).annotate(Tool.Destructive, true);
const ProjectCloneTool = Tool.make("t3_project_clone", {
  ...shared,
  description:
    "Clone a repository (`destinationPath` new or empty). Register after with `t3_project_create`, with the same `environmentId`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...SourceControlCloneRepositoryInput.fields,
  }),
  success: SourceControlCloneRepositoryResult,
  dependencies: [
    ...shared.dependencies,
    SourceControlRepositoryService.SourceControlRepositoryService,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);
const UserPingTool = Tool.make("t3_user_ping", {
  ...shared,
  description:
    "Ask for the human owner's attention from this active thread, even when routine thread updates are muted. Use your judgement for needed input, an exhausted recovery, or an important update the human should see. Give a clear title and concrete reason; keep routine orchestration and agent-to-agent completions silent. Reuse key for retries. T3 deduplicates and limits pings per thread; device/global notification settings still apply. This records a request, not proof of push delivery.",
  parameters: AgentPingInput,
  success: Schema.Struct({ recorded: Schema.Boolean }),
  dependencies: [...shared.dependencies, HookAutomation.HookAutomation],
}).annotate(Tool.Destructive, true);
const UsageBudgetTool = Tool.make("t3_usage_budget", {
  ...shared,
  description:
    "Read this thread chain's usage budget: share of the weekly limit used by the chain (predecessors, successors and their subagents) against its budget, if one is set. Check it before choosing models and effort for big packets; slow down when it nears 100%. Budgets warn; nothing is blocked.",
  parameters: Tool.EmptyParams,
  success: Schema.Struct({ summary: Schema.String, status: UsageBudgetStatus }),
  dependencies: [...shared.dependencies, UsageBudgetService.UsageBudgetService],
})
  .annotate(Tool.Readonly, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
const HookWorkTool = Tool.make("t3_hook_work", {
  ...shared,
  description:
    "Track a concrete unfinished work obligation for this thread. Register with an expectedSeconds deadline; report meaningful progress, an explicit wait, completion or cancellation. A missed deadline opens a durable incident. Only an approved thread_stalled hook can request bounded recovery; human Stop, questions and queues prevent it. Healthy long jobs should use their actual expected deadline.",
  parameters: HookWorkInput,
  success: Schema.Struct({ recorded: Schema.Boolean }),
  dependencies: [...shared.dependencies, HookAutomation.HookAutomation],
}).annotate(Tool.Destructive, true);
const HookResourceTool = Tool.make("t3_hook_resource", {
  ...shared,
  description:
    "Manage this thread's computer-use time estimate. Before computer use, acquire with your own estimateSeconds. At expiry decide whether to renew with a fresh estimate or end the native backend session, then action=end. Set backendEnded=true only after the backend acknowledges release. A lease does not grant task permission or prove native interception. action=status reads the lease.",
  parameters: HookResourceInput,
  success: HookResourceResult,
  dependencies: [...shared.dependencies, HookAutomation.HookAutomation],
}).annotate(Tool.Destructive, true);
const HookEventTool = Tool.make("t3_hook_event", {
  ...shared,
  description:
    "Provider hook bridge for this active thread. Emit a before_tool or after_tool event with toolName and toolInput; returns Codex hook output. This only enforces calls routed through a human-trusted provider hook. Ordinary agents must not use it to claim an action was executed or verified.",
  parameters: Schema.Struct({
    event: Schema.Literals(["before_tool", "after_tool"]),
    toolName: TrimmedNonEmptyString,
    toolInput: Schema.optional(Schema.Json),
  }),
  success: Schema.Json,
  dependencies: [...shared.dependencies, HookAutomation.HookAutomation],
});
const HookDraftTool = Tool.make("t3_hook_draft", {
  ...shared,
  description:
    "Propose an inactive hook for exact human review. First read t3_hook_capabilities for actual events and enforcement limits, then test the exact script with t3_hook_test using allowed, denied and invalid payloads. Default scope is all-projects; use project when requested. A script starts with // Description:. Native tool guards require a separately human-trusted provider bridge and have coverage gaps; reserved events do not run. Timers and bounded recovery preserve Stop, questions, queues, permissions and usage limits. Present the complete script, event, scope, tests and returned SHA-256. Only the human may approve or enable it in Hooks and safeguards. Agents cannot approve, enable, disable or replace active hooks.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...HookDraftInput.fields,
  }),
  success: HookDefinition,
  dependencies: [...shared.dependencies, HookRegistry.HookRegistry],
}).annotate(Tool.Destructive, true);
const HookStageFileTool = Tool.make("t3_hook_stage_file", {
  ...shared,
  description:
    "For a Codex run with an available staging session, prepare a project file for staged editing. Pass a workspace-relative path and create:false for an existing file or create:true for a new file. T3 records the original hash and returns the candidate path. Write candidate contents with t3_hook_write_staged_file. Installation requires an explicit install-staged-files turn-end hook decision and successful manifest and original-hash checks. Active hooks may deny staging or installation.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...HookStageFileInput.fields,
  }),
  success: HookStageFileResult,
  dependencies: [
    ...shared.dependencies,
    FileSystem.FileSystem,
    Path.Path,
    ServerConfig.ServerConfig,
    ServerSettings.ServerSettingsService,
    HookRegistry.HookRegistry,
  ],
}).annotate(Tool.Destructive, true);
const HookWriteStagedFileTool = Tool.make("t3_hook_write_staged_file", {
  ...shared,
  description:
    "Write complete candidate contents for a file prepared with t3_hook_stage_file. This writes only the manifest-listed candidate under this run's staging new/ directory; it never writes the project source file. Use this for an available staged-edit session; it does not change the selected permission mode.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...HookWriteStagedFileInput.fields,
  }),
  success: HookWriteStagedFileResult,
  dependencies: [
    ...shared.dependencies,
    FileSystem.FileSystem,
    Path.Path,
    ServerConfig.ServerConfig,
    ServerSettings.ServerSettingsService,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    HookRegistry.HookRegistry,
  ],
}).annotate(Tool.Destructive, true);
const ThreadLaunchWorkspaceStrategy = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("root"),
    branch: Schema.optional(GitRefName),
  }),
  Schema.Struct({
    type: Schema.Literal("existing_worktree"),
    worktreePath: TrimmedNonEmptyString,
    branch: Schema.optional(GitRefName),
  }),
  Schema.Struct({
    type: Schema.Literal("worktree"),
    baseRef: Schema.optional(GitRefName),
    branch: Schema.optional(GitRefName),
    startFromOrigin: Schema.optional(Schema.Boolean),
    repositories: Schema.optional(
      Schema.Array(Schema.Struct({ path: TrimmedNonEmptyString }))
        .check(Schema.isMaxLength(PROJECT_TRACKED_FOLDERS_MAX))
        .annotate({
          description: "Tracked Git folders to give a worktree. Default: all, or none above 8.",
        }),
    ),
  }),
]);
const ThreadLaunchTool = Tool.make("t3_thread_launch", {
  ...shared,
  description:
    "Create one new top-level thread, bound to its workspace before the agent starts. Task in `message`. Select provider, model and reasoning effort explicitly in `modelSelection`. Omit `projectId` to inherit yours (outside a thread, pass `projectId` or `scratch`); modes cannot exceed yours. After an error or lost reply, retry with the same `clientRequestId`. Follow it with `t3_thread_read` or `t3_thread_wait`. Mention it with its `link`. Called by a delegated child with an open task, it instead starts the successor as a child of the same parent, in your project and checkout (projectId, scratch and workspaceStrategy are ignored); the parent receives its result. That launch needs `message` and takes no attachments. Pass `successorOf` (yourself, or a thread you launched or own) when the new thread replaces that one: it folds under the new thread and its children move there. Without `successorOf` the new thread is independent: it takes over nothing and your children stay with you.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    scratch: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "No project: a new Scratch folder. Not with `projectId` or `workspaceStrategy`.",
      }),
    ),
    title: TrimmedNonEmptyString,
    generateTitle: Schema.optional(Schema.Boolean),
    modelSelection: Schema.optional(OrchestratorMcpModelSelection),
    runtimeMode: Schema.optional(RuntimeMode),
    interactionMode: Schema.optional(ProviderInteractionMode),
    planningPurpose: Schema.optional(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
    ),
    workspaceStrategy: Schema.optional(
      ThreadLaunchWorkspaceStrategy.annotate({
        description:
          "'worktree': new checkout from `baseRef` (omit for project default branch). Honor a requested base. Otherwise, independent work uses `remote/branch` (e.g. `origin/main`) with `startFromOrigin: true`; with no remote, local default. Unpublished or stacked work: local base, `startFromOrigin: false`. 'existing_worktree': bind `worktreePath`. 'root': project checkout, the default, not your worktree. Uncommitted edits are not copied.",
      }),
    ),
    message: Schema.optional(
      Schema.String.check(Schema.isMaxLength(120000)).annotate({
        description: "First prompt. Omit it and `attachments` for idle.",
      }),
    ),
    attachments: Schema.optional(Schema.Array(McpAttachmentInput).check(Schema.isMaxLength(8))),
    outputSchema: Schema.optional(
      Schema.Record(Schema.String, Schema.Json).annotate({
        description: "As in `t3_thread_send`. Needs `message`.",
      }),
    ),
    clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
    successorOf: Schema.optional(
      ThreadId.annotate({ description: "The thread this one replaces; omit for a worker." }),
    ),
    notifyOnCompletion: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Wake you once when its first run ends, only to act on its result. Best effort.",
      }),
    ),
    /** Set by a linked environment launching its agent's delegated task here; ignored otherwise. */
    delegatedFrom: Schema.optional(OrchestrationV2DelegatedFrom),
    /** Set by a linked environment whose workflow run this thread is a step of; ignored otherwise. */
    workflowRun: Schema.optional(OrchestrationV2WorkflowOrigin),
  }),
  success: Schema.Struct({
    threadId: ThreadId,
    link: Schema.optional(Schema.String),
    projectId: ProjectId,
    modelSelection: ModelSelection,
    runId: Schema.NullOr(RunId),
    status: Schema.NullOr(OrchestrationV2RunStatus),
    /** Set when a delegated child's successor ignored the requested workspace. */
    workspace: Schema.optional(Schema.String),
  }),
  dependencies: [
    ...shared.dependencies,
    ThreadLaunchService.ThreadLaunchService,
    ManagedProjectFolders.ManagedProjectFolders,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
    ServerConfig.ServerConfig,
    ServerSettings.ServerSettingsService,
    ProviderRegistry.ProviderRegistry,
    DocumentText.DocumentText,
    Digest.Digest,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const ThreadImportTool = Tool.make("t3_thread_import", {
  ...shared,
  description:
    "Create a thread here that continues a conversation handed off from another T3 Code environment. `messages` become its history; `continuationPrompt` starts its first run. A retry with the same `source` returns the same thread.",
  parameters: OrchestratorMcpThreadImportInput,
  success: OrchestratorMcpThreadImportResult,
  dependencies: [
    ...shared.dependencies,
    ThreadImportService.ThreadImportService,
    ProviderRegistry.ProviderRegistry,
    HandoffImport.HandoffImport,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  // A linked environment's handoff calls this; nothing else is offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const ProjectToolkit = Toolkit.make(
  ThreadLaunchTool,
  ThreadImportTool,
  ProjectListTool,
  ProjectReadTool,
  HookDraftTool,
  HookCapabilitiesTool,
  HookTestTool,
  HookResourceTool,
  HookWorkTool,
  UserPingTool,
  UsageBudgetTool,
  HookEventTool,
  HookStageFileTool,
  HookWriteStagedFileTool,
  ProjectCreateTool,
  ProjectUpdateTool,
  ProjectDeleteTool,
  ProjectCloneTool,
);
