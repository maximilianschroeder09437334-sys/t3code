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
import * as Struct from "effect/Struct";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SourceControlRepositoryService from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as LaunchNotices from "../../LaunchNotices.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as HookRegistry from "../../../hooks/HookRegistry.ts";
import * as HookAutomation from "../../../hooks/HookAutomation.ts";
import * as UsageBudgetService from "../../../usage/UsageBudgetService.ts";
import { McpAttachmentInput } from "../attachment/input.ts";
import {
  GitRefName,
  NonBlankString,
  NonNegativeInt,
  TrimmedNonEmptyString,
  ThreadId,
  RunId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  OrchestrationV2DelegatedFrom,
  OrchestrationV2WorkflowOrigin,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import {
  clampedPositiveInt,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  OrchestratorMcpModelSelection,
  OrchestratorMcpThreadImportInput,
  OrchestratorMcpThreadImportResult,
} from "@t3tools/contracts/orchestratorMcp";
import {
  PROJECT_TRACKED_FOLDERS_MAX,
  Project,
  ProjectCreatePayload,
  ProjectUpdatePayload,
} from "@t3tools/contracts/project";
import { RepositoryIdentity } from "@t3tools/contracts/environment";
import { RuntimeMode, ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import {
  SourceControlCloneRepositoryInput,
  SourceControlCloneRepositoryResult,
} from "@t3tools/contracts/sourceControl";
import {
  HookDraftInput,
  HookTestInput,
  HookTestResult,
  HookDefinition,
  HookStageFileInput,
  HookStageFileResult,
  HookWriteStagedFileInput,
  HookWriteStagedFileResult,
} from "@t3tools/contracts/hooks";
import {
  HookResourceInput,
  HookWorkInput,
  AgentPingInput,
  HookResourceResult,
} from "@t3tools/contracts/hookAutomation";
import { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";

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
/**
 * A listed project. Clients outside a thread get every `Project` field. An agent's rows only
 * identify the project; `t3_project_read` returns the rest.
 */
const ProjectListRow = Schema.Struct({
  ...Project.fields,
  repositoryIdentity: Schema.optional(
    Schema.NullOr(RepositoryIdentity.mapFields(Struct.mapPick(["locator"], Schema.optional))),
  ),
  ...Struct.map(
    Struct.pick(Project.fields, [
      "defaultModelSelection",
      "scripts",
      "createdAt",
      "updatedAt",
      "deletedAt",
    ]),
    Schema.optional,
  ),
});
export type ProjectListRow = typeof ProjectListRow.Type;
const ProjectListTool = Tool.make("t3_project_list", {
  ...shared,
  description: "List projects. Pages can shift.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    cursor: Schema.optional(NonNegativeInt),
    limit: Schema.optional(clampedPositiveInt(100)),
  }),
  success: Schema.Struct({
    projects: Schema.Array(ProjectListRow),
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
const budgetLeftFields = {
  budgetLeftPercent: Schema.optional(
    Schema.Number.annotate({ description: "Percent of the budget still left." }),
  ),
  budgetLeftWeeklyPercent: Schema.optional(
    Schema.Number.annotate({
      description: "What the budget still has left, in percent of the weekly limit.",
    }),
  ),
};
/** The budget as agents read it: what is left, never what is used. */
const UsageBudgetToolStatus = UsageBudgetStatus.mapFields(
  ({ usedPercent: _usedPercent, byProvider: _byProvider, ...fields }) => ({
    ...fields,
    ...budgetLeftFields,
    byProvider: Schema.Array(Schema.Struct({ provider: Schema.String, ...budgetLeftFields })),
  }),
);
const UsageBudgetTool = Tool.make("t3_usage_budget", {
  ...shared,
  description:
    "Read this thread chain's usage budget: what the chain (predecessors, successors and their subagents) has left of it, or its cost without a budget. Check it before choosing models and effort for big packets; slow down when little is left. Budgets warn; nothing is blocked.",
  parameters: Tool.EmptyParams,
  success: Schema.Struct({ summary: Schema.String, status: UsageBudgetToolStatus }),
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
    "Provider hook bridge for this active thread. Emit a before_tool or after_tool event with toolName and toolInput; returns Codex hook output. before_command is sent by the hook T3 attaches to Codex. This only enforces calls routed through a human-trusted provider hook. Ordinary agents must not use it to claim an action was executed or verified.",
  parameters: Schema.Struct({
    event: Schema.Literals(["before_tool", "after_tool", "before_command"]),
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
      Schema.Array(Schema.Struct({ path: NonBlankString }))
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
    "Top-level thread. Task in `message`. Inherits project, model, modes (cannot exceed yours). Outside a thread: `projectId` or `scratch`. Reuse `clientRequestId` to retry or check via `t3_thread_list`. Follow: `t3_thread_read`/`t3_thread_wait`. Cite `link`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    scratch: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "No project: a new Scratch folder. Not with `projectId` or `workspaceStrategy`.",
      }),
    ),
    reviewPullRequest: Schema.optional(
      Schema.String.annotate({
        description: "Dedicated review thread's PR URL; it settles on merge.",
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
          "worktree: from baseRef. Honor a requested base; else independent work: remote/branch (e.g. origin/main), startFromOrigin true; no remote: local default. Stacked/unpublished: local base, startFromOrigin false. existing_worktree: bind worktreePath. root (default): project checkout, not yours. Uncommitted edits not copied.",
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
    LaunchNotices.LaunchNotices,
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
    ManagedProjectFolders.ManagedProjectFolders,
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
