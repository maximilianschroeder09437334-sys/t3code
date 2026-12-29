import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { isThreadPullRequestDismissed, threadPullRequestsOf } from "../threadPullRequests.ts";
import type {
  EnvironmentId,
  MessageId,
  PlanId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2ProviderGoal,
  OrchestrationV2RunStatus,
  OrchestrationV2ProviderFailureClass,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadLinkedPullRequest } from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import { mSource, msg, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
import { hasUnseenPermissionDenial } from "./threadSettled.ts";
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";

export interface EnvironmentProject extends OrchestrationProjectShell {
  readonly environmentId: EnvironmentId;
  readonly isScratch?: true;
}

/**
 * The projection stays nested so the server projection and all structurally
 * shared collections retain their identities.
 */
export interface EnvironmentThread {
  readonly environmentId: EnvironmentId;
  readonly projection: OrchestrationV2ThreadProjection;
}

type ProjectionTurnItem = OrchestrationV2ThreadProjection["turnItems"][number];
type StreamedProjectionTurnItem = Extract<
  ProjectionTurnItem,
  { readonly type: "assistant_message" | "reasoning" }
>;

/** A turn item without the fields that move while it streams. */
export type ThreadStructureTurnItem =
  | Exclude<ProjectionTurnItem, StreamedProjectionTurnItem>
  | Omit<Extract<ProjectionTurnItem, { readonly type: "assistant_message" }>, "text" | "updatedAt">
  | Omit<Extract<ProjectionTurnItem, { readonly type: "reasoning" }>, "text" | "updatedAt">;

export type ThreadStructureVisibleTurnItem = Omit<
  OrchestrationV2ThreadProjection["visibleTurnItems"][number],
  "item"
> & {
  readonly item: ThreadStructureTurnItem;
};

/**
 * A thread projection without the fields that move while a reply streams or when the thread
 * is opened, so a reader of the quiet thread cannot depend on them and go stale. A full
 * projection is assignable to it.
 */
export type ThreadStructureThread = Omit<
  OrchestrationV2ThreadProjection["thread"],
  "updatedAt" | "lastVisitedAt" | "opens"
>;

export type ThreadStructure = Omit<
  OrchestrationV2ThreadProjection,
  "thread" | "turnItems" | "visibleTurnItems" | "updatedAt"
> & {
  readonly thread: ThreadStructureThread;
  readonly turnItems: ReadonlyArray<ThreadStructureTurnItem>;
  readonly visibleTurnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
};

export interface EnvironmentThreadStructure {
  readonly environmentId: EnvironmentId;
  readonly projection: ThreadStructure;
}

/**
 * The structure without its rows and execution nodes, the only parts a tool call's start and
 * finish replace. Screen-level readers take this so a tool status change renders the timeline alone.
 * A streaming message keeps the text it had when the outline last changed; read the live thread for it.
 */
export type ThreadOutline = Omit<ThreadStructure, "nodes" | "turnItems" | "visibleTurnItems">;

export interface EnvironmentThreadOutline {
  readonly environmentId: EnvironmentId;
  readonly projection: ThreadOutline;
}

export interface ThreadRunSummary {
  readonly runId: RunId;
  readonly status: OrchestrationV2RunStatus;
  readonly requestedAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly assistantMessageId: MessageId | null;
  /**
   * The run is still open, but its provider turn already ended, so nothing is
   * generating while the server settles it.
   */
  readonly turnEnded?: boolean;
  /**
   * Set while the run is open but its provider has not started a turn, so the
   * provider is still launching and nothing is generating. Clients show it
   * instead of "Thinking".
   */
  readonly providerStartingLabel?: string;
  /** `providerStartingLabel` as a `msg()` string; display sites resolve this one. */
  readonly providerStartingLabelMsg?: string | Msg;
  /** The starting provider, so clients can show its logo beside the label. */
  readonly providerStarting?: {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
  };
  readonly sourcePlanRef?: {
    readonly threadId: ThreadId;
    readonly planId: PlanId;
  };
}

export interface ThreadRuntimeSummary {
  readonly status: OrchestrationV2RunStatus | "idle";
  readonly activeRunId: RunId | null;
  readonly activityStartedAt?: string | null | undefined;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerName: string | null;
  readonly lastError: string | null;
  readonly lastErrorClass?: OrchestrationV2ProviderFailureClass | null;
  readonly lastErrorCode?: string | null;
  /** The record `lastError` came from, with its change time so a repeated failure differs. */
  readonly lastErrorSource?: string | null;
  readonly usageLimitResetAt?: string | null;
  readonly updatedAt: string;
}

/** The runtime summary a thread's structure determines; see ThreadStructure. */
export type ThreadStructureRuntime = Omit<ThreadRuntimeSummary, "updatedAt">;

export function threadRuntimeIsActive(runtime: ThreadStructureRuntime | null | undefined): boolean {
  return runtime !== null && runtime !== undefined && threadRunStatusIsActive(runtime.status);
}

/** Whether the thread is at work, so its row shows its environment's connection. */
export function threadFollowsConnection(
  thread: Pick<EnvironmentThreadShell, "runtime"> & {
    readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
  },
): boolean {
  return (
    threadRuntimeIsActive(thread.runtime) ||
    (thread.runtime?.status === "idle" &&
      backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []))
  );
}

export function resolveThreadConnectionStatus(
  thread: Pick<EnvironmentThreadShell, "connectionPhase" | "runtime"> & {
    readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
  },
): "connecting" | "reconnecting" | "offline" | null {
  if (!threadFollowsConnection(thread)) return null;
  switch (thread.connectionPhase) {
    case "connecting":
      return "connecting";
    case "reconnecting":
      return "reconnecting";
    case "available":
    case "offline":
    case "error":
    case "unsupported":
      return "offline";
    default:
      return null;
  }
}

export function threadRuntimeCanArchive(runtime: ThreadRuntimeSummary | null | undefined): boolean {
  if (runtime?.status === "queued") return runtime.activeRunId === null;
  return (
    runtime?.status !== "preparing" &&
    runtime?.status !== "starting" &&
    runtime?.status !== "running"
  );
}

/**
 * The neutral state of a thread whose queue holds only held runs: nothing is running or starting,
 * so every client shows this label instead of Working or Thinking. A live run wins over it.
 */
export function heldQueueLabel(heldRunCount: number): `Held (${number})` | null {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-only label, English only
  return heldRunCount > 0 ? `Held (${heldRunCount})` : null;
}

export function threadHeldLabel(thread: {
  readonly heldRunCount?: number | undefined;
  readonly runtime?: ThreadStructureRuntime | null | undefined;
}): `Held (${number})` | null {
  return threadRuntimeIsActive(thread.runtime) ? null : heldQueueLabel(thread.heldRunCount ?? 0);
}

function threadRunStatusIsActive(status: ThreadRuntimeSummary["status"]): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

export interface EnvironmentThreadShell {
  readonly environmentId: EnvironmentId;
  /** Set only while `threadFollowsConnection`, so a phase change leaves idle rows as they are. */
  readonly connectionPhase?: EnvironmentConnectionPhase | undefined;
  /** A task it delegated to a linked environment is at work while it has no state of its own. */
  readonly remoteWorking?: boolean | undefined;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection: OrchestrationV2ThreadShell["modelSelection"];
  readonly runtimeMode: OrchestrationV2ThreadShell["runtimeMode"];
  readonly interactionMode: OrchestrationV2ThreadShell["interactionMode"];
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly lineage: OrchestrationV2ThreadShell["lineage"];
  /** A migrated subagent's owner, which it shows under; absent otherwise and from older servers. */
  readonly ownerThreadId?: ThreadId;
  /** A migrated subagent's lineage parent and earlier owners; their sends count as the owner's. */
  readonly formerOwnerThreadIds?: ReadonlyArray<ThreadId>;
  readonly forkedFrom: OrchestrationV2ThreadShell["forkedFrom"];
  readonly linkOrigin: OrchestrationV2ThreadShell["linkOrigin"] | null;
  /** The thread in a linked environment that delegated this one, if one did. */
  readonly delegatedFrom: OrchestrationV2ThreadShell["delegatedFrom"] | null;
  /** A move to a linked environment: waiting, under way, done, or failed. */
  readonly handoff: NonNullable<OrchestrationV2ThreadShell["handoff"]> | null;
  /** The workflow run this thread is an agent step of, if it is one. */
  readonly workflowRun: OrchestrationV2ThreadShell["workflowRun"] | null;
  readonly activeProviderThreadId: OrchestrationV2ThreadShell["activeProviderThreadId"];
  readonly latestRun: ThreadRunSummary | null;
  readonly runtime: ThreadRuntimeSummary | null;
  readonly blockedOnThreadWait?: boolean;
  /** What the thread waits on, from its own projection; absent from servers without it. */
  readonly waitingOn?: OrchestrationV2ThreadShell["waitingOn"];
  /** The thread's own wait phase; clients join phases along `waitingOn` (see threadWait.ts). */
  readonly waitPhase?: OrchestrationV2ThreadShell["waitPhase"];
  /** The thread whose agent started the latest run; absent from servers without it. */
  readonly latestRunSenderThreadId?: ThreadId | null;
  /** Server-derived first step in the last completed report's Next steps section. */
  readonly homeFirstNextStep?: string | null;
  readonly homeNeedsYou?: boolean;
  readonly homeAskText?: string | null;
  /** Stable key of the current "Blocked on your step" ask; null for P1 asks. */
  readonly homeAskKey?: string | null;
  /** The homeAskKey the user marked as read; the ask is read while it equals homeAskKey. */
  readonly homeAskReadKey?: string | null;
  readonly homeDoneText?: string | null;
  readonly homeHandedOff?: boolean;
  readonly homeDashboardSection?: "needs" | "waiting" | "done" | "running";
  readonly homeAutoWaitActive?: boolean;
  readonly homeAutoWaitCycle?: boolean;
  readonly homeWaitingCount?: number;
  /** The running thread's todo list, for the step bar; absent from older servers. */
  readonly homePlanSteps?: OrchestrationV2ThreadShell["homePlanSteps"];
  /** Context tokens used by the running thread, for the context label; absent from older servers. */
  readonly homeContextTokens?: number | null;
  readonly homeWaitingOn?: {
    readonly title: string;
    readonly environmentId: string;
    readonly threadId: string;
  } | null;
  readonly latestUserMessageAt: string | null;
  readonly latestUserAuthoredMessageAt?: string | null;
  readonly latestConversationMessageAt?: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingUserInputAt?: string | null;
  readonly pendingSubagentRequest?: PendingSubagentRequest | null;
  /** Guest messages waiting for the owner to send or dismiss. */
  readonly pendingGuestMessageCount?: number;
  /** Queued runs held until the thread's next run; absent from older servers. */
  readonly heldRunCount?: number;
  readonly hasActionableProposedPlan: boolean;
  readonly pendingBackgroundTasks: ReadonlyArray<
    NonNullable<OrchestrationV2ThreadShell["pendingBackgroundTasks"]>[number]
  >;
  readonly runningSubagentCount?: number;
  readonly providerInstanceHistory: ReadonlyArray<ProviderInstanceId>;
  readonly goal: OrchestrationV2ProviderGoal | null;
  readonly itemCount: number;
  readonly visibleItemCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly settledOverride: "settled" | "active" | null;
  readonly settledAt: string | null;
  readonly unsettledAt: string | null;
  /** The successor that replaced this thread; lists fold it under that successor. */
  readonly supersededBy?: OrchestrationV2ThreadShell["supersededBy"];
  readonly snoozedUntil: string | null;
  readonly snoozedAt: string | null;
  readonly limitRecovery?:
    | import("@t3tools/contracts/orchestrationV2").OrchestrationV2LimitRecovery
    | null;
  readonly pinnedAt: string | null;
  readonly autoSettleDisabledAt?: string | null;
  readonly notificationsMuted?: boolean;
  readonly pinOrderKey: string | null;
  readonly activeOrderKey: string | null;
  readonly activeOrderAt?: string | null;
  readonly group?: OrchestrationV2ThreadShell["group"];
  readonly pullRequests: ReadonlyArray<
    import("@t3tools/contracts/threadPullRequest").ThreadPullRequestLink
  >;
  readonly linkedPullRequest?: ThreadLinkedPullRequest | null;
  readonly branchPullRequest?: ThreadLinkedPullRequest | null;
  /** Absent from rows built before issue linking; the server sends an empty list. */
  readonly issues?: ReadonlyArray<import("@t3tools/contracts/issue").ThreadIssueLink>;
  /**
   * Server-tracked visited watermark. `undefined` means the environment's
   * server predates visited tracking and clients should fall back to any
   * local visited state they keep.
   */
  readonly lastVisitedAt?: string | null;
  /** Server-tracked open history for search ranking. */
  readonly opens?: import("@t3tools/contracts/orchestrationV2").OrchestrationV2ThreadOpens | null;
  readonly titleRegeneration?: { readonly requestId: string; readonly startedAt: string } | null;
  readonly deletedAt: string | null;
  readonly source: OrchestrationV2ThreadShell;
}

function iso(value: DateTime.Utc): string {
  return DateTime.formatIso(value);
}

function nullableIso(value: DateTime.Utc | null): string | null {
  return value === null ? null : iso(value);
}

function terminalRunStatus(status: OrchestrationV2RunStatus): boolean {
  return (
    status === "completed" ||
    status === "interrupted" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "rolled_back"
  );
}

/** Whether a delegated child's thread is at work now, read the way its own row reads. */
export function delegatedChildIsWorking(thread: OrchestrationV2ThreadShell): boolean {
  return threadRuntimeIsActive(shellRuntime(thread)) && thread.blockedOnThreadWait !== true;
}

// Only work the agent waits on holds it: commands and monitors it left running
// unmarked, such as a dev server, present the run's own status. The
// server suppresses the roster while an interruptible activity run exists, so a
// remaining roster is stronger than checkpoint-oriented waiting.
export function shellRuntime(thread: OrchestrationV2ThreadShell): ThreadRuntimeSummary | null {
  const parkAtIdle =
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) &&
    // These need the user now, whatever still runs.
    thread.status !== "failed" &&
    !hasUnseenPermissionDenial({
      source: thread,
      latestRun: { completedAt: nullableIso(thread.latestRunCompletedAt ?? null) },
      lastVisitedAt: nullableIso(thread.lastVisitedAt ?? null),
    });
  // A provider-native subagent's work has no run; the server reports it as activity alone.
  if (thread.latestRunId === null && !parkAtIdle && thread.activityRunStatus == null) {
    return null;
  }
  const status = parkAtIdle ? "idle" : (thread.activityRunStatus ?? thread.status);
  return {
    status,
    activeRunId: thread.activeRunId,
    activityStartedAt:
      thread.activityRunStartedAt === undefined
        ? undefined
        : nullableIso(thread.activityRunStartedAt),
    providerInstanceId: thread.providerInstanceId,
    providerName: null,
    lastError: thread.lastError ?? null,
    lastErrorClass: thread.lastErrorClass ?? null,
    lastErrorCode: thread.lastErrorCode ?? null,
    usageLimitResetAt: thread.usageLimitResetAt ?? null,
    updatedAt: iso(thread.updatedAt),
  };
}

export function scopeProject(
  environmentId: EnvironmentId,
  project: OrchestrationProjectShell,
): EnvironmentProject {
  return { ...project, environmentId };
}

export type PendingSubagentRequest = "approval" | "user_input";

const HOME_SHELL_FIELD_KEYS = [
  "homeFirstNextStep",
  "homeNeedsYou",
  "homeAskText",
  "homeAskKey",
  "homeAskReadKey",
  "homeDoneText",
  "homeHandedOff",
  "homeDashboardSection",
  "homeAutoWaitActive",
  "homeAutoWaitCycle",
  "homeWaitingCount",
  "homeWaitingOn",
  "homePlanSteps",
  "homeContextTokens",
] as const satisfies ReadonlyArray<keyof OrchestrationV2ThreadShell>;

/** The server-derived home* fields a shell carries; older servers omit them, so absent stays absent. */
function homeShellFields(
  thread: OrchestrationV2ThreadShell,
): Pick<EnvironmentThreadShell, (typeof HOME_SHELL_FIELD_KEYS)[number]> {
  const fields: Record<string, unknown> = {};
  for (const key of HOME_SHELL_FIELD_KEYS) {
    if (thread[key] !== undefined) fields[key] = thread[key];
  }
  return fields as Pick<EnvironmentThreadShell, (typeof HOME_SHELL_FIELD_KEYS)[number]>;
}

export function presentThreadShell(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
  pendingSubagentRequest: PendingSubagentRequest | null = null,
): EnvironmentThreadShell {
  const updatedAt = iso(thread.updatedAt);
  const latestRun =
    thread.latestRunId === null
      ? null
      : ({
          runId: thread.latestRunId,
          status: thread.status === "idle" ? "completed" : thread.status,
          requestedAt: nullableIso(thread.latestRunRequestedAt ?? null),
          startedAt: nullableIso(thread.latestRunStartedAt ?? null),
          completedAt:
            thread.latestRunCompletedAt === undefined
              ? thread.status === "idle" || terminalRunStatus(thread.status)
                ? updatedAt
                : null
              : nullableIso(thread.latestRunCompletedAt),
          assistantMessageId: null,
        } satisfies ThreadRunSummary);
  const runtime = shellRuntime(thread);
  const waitsOnUserAction = backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? []);
  // The newest of an open question and every marked wait, so a snooze outlasts unrelated runs
  // and any fresh ask wakes it. ISO stamps from the projection, so the newest sorts last.
  const pendingUserInputAt = (thread.pendingBackgroundTasks ?? []).reduce<string | null>(
    (newest, task) =>
      task.needsUserAction === true &&
      task.needsUserActionAt !== undefined &&
      (newest === null || task.needsUserActionAt > newest)
        ? task.needsUserActionAt
        : newest,
    thread.pendingRuntimeRequest?.kind === "user_input"
      ? iso(thread.pendingRuntimeRequest.createdAt)
      : null,
  );
  const pullRequests = threadPullRequestsOf(thread);
  const branchPullRequest = thread.branchPullRequest ?? null;
  return {
    environmentId,
    id: thread.id,
    projectId: thread.projectId,
    title:
      thread.lineage.relationshipToParent === "subagent"
        ? formatSubagentDisplayTitle(thread.title)
        : thread.title,
    providerInstanceId: thread.providerInstanceId,
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    branch: thread.branch,
    worktreePath: thread.worktreePath,
    pullRequests,
    linkedPullRequest: thread.linkedPullRequest ?? null,
    branchPullRequest:
      branchPullRequest && !isThreadPullRequestDismissed(pullRequests, branchPullRequest.url)
        ? branchPullRequest
        : null,
    issues: thread.issues ?? [],
    lineage: thread.lineage,
    ...(thread.ownerThreadId === undefined ? {} : { ownerThreadId: thread.ownerThreadId }),
    ...(thread.formerOwnerThreadIds === undefined
      ? {}
      : { formerOwnerThreadIds: thread.formerOwnerThreadIds }),
    forkedFrom: thread.forkedFrom,
    linkOrigin: thread.linkOrigin ?? null,
    delegatedFrom: thread.delegatedFrom ?? null,
    handoff: thread.handoff ?? null,
    workflowRun: thread.workflowRun ?? null,
    activeProviderThreadId: thread.activeProviderThreadId,
    latestRun,
    runtime,
    blockedOnThreadWait: thread.blockedOnThreadWait ?? false,
    ...(thread.waitingOn === undefined ? {} : { waitingOn: thread.waitingOn }),
    ...(thread.waitPhase === undefined ? {} : { waitPhase: thread.waitPhase }),
    ...(thread.latestRunSenderThreadId === undefined
      ? {}
      : { latestRunSenderThreadId: thread.latestRunSenderThreadId }),
    ...homeShellFields(thread),
    latestUserMessageAt: nullableIso(thread.latestUserMessageAt),
    ...(thread.latestConversationMessageAt === undefined
      ? {}
      : { latestConversationMessageAt: nullableIso(thread.latestConversationMessageAt) }),
    ...(thread.latestUserAuthoredMessageAt === undefined
      ? {}
      : { latestUserAuthoredMessageAt: nullableIso(thread.latestUserAuthoredMessageAt) }),
    hasPendingApprovals:
      thread.pendingRuntimeRequest !== null &&
      thread.pendingRuntimeRequest.kind !== "user_input" &&
      thread.pendingRuntimeRequest.kind !== "auth_refresh",
    // Async questions count too, so a thread with any open question leaves Working. So does a
    // wait on work only the user can finish; that has no card, and its own end wakes the agent.
    hasPendingUserInput: thread.pendingRuntimeRequest?.kind === "user_input" || waitsOnUserAction,
    pendingUserInputAt,
    pendingSubagentRequest,
    pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
    heldRunCount: thread.heldRunCount ?? 0,
    hasActionableProposedPlan: thread.hasActionableProposedPlan,
    pendingBackgroundTasks: thread.pendingBackgroundTasks ?? [],
    runningSubagentCount:
      thread.runningSubagentCount ??
      (thread.pendingBackgroundTasks ?? []).filter((task) => task.kind === "subagent").length,
    providerInstanceHistory: thread.providerInstanceHistory ?? [],
    goal: thread.goal ?? null,
    itemCount: thread.itemCount,
    visibleItemCount: thread.visibleItemCount,
    createdAt: iso(thread.createdAt),
    updatedAt,
    archivedAt: nullableIso(thread.archivedAt),
    settledOverride: thread.settledOverride,
    settledAt: nullableIso(thread.settledAt),
    unsettledAt: nullableIso(thread.unsettledAt ?? null),
    ...(thread.supersededBy === undefined ? {} : { supersededBy: thread.supersededBy }),
    snoozedUntil: nullableIso(thread.snoozedUntil ?? null),
    snoozedAt: nullableIso(thread.snoozedAt ?? null),
    limitRecovery: thread.limitRecovery ?? null,
    pinnedAt: nullableIso(thread.pinnedAt ?? null),
    autoSettleDisabledAt: nullableIso(thread.autoSettleDisabledAt ?? null),
    notificationsMuted: thread.notificationsMuted ?? true,
    pinOrderKey: thread.pinOrderKey ?? null,
    activeOrderKey: thread.activeOrderKey ?? null,
    ...(thread.activeOrderAt === undefined
      ? {}
      : { activeOrderAt: nullableIso(thread.activeOrderAt) }),
    ...(thread.group ? { group: thread.group } : {}),
    ...(thread.lastVisitedAt === undefined
      ? {}
      : { lastVisitedAt: nullableIso(thread.lastVisitedAt) }),
    opens: thread.opens ?? null,
    titleRegeneration:
      thread.titleRegeneration == null
        ? null
        : {
            requestId: thread.titleRegeneration.requestId,
            startedAt: iso(thread.titleRegeneration.startedAt),
          },
    deletedAt: nullableIso(thread.deletedAt),
    source: thread,
  };
}

export function scopeThreadShell(
  environmentId: EnvironmentId,
  thread: OrchestrationV2ThreadShell,
): EnvironmentThreadShell {
  return presentThreadShell(environmentId, thread);
}

const THREAD_PROVIDER_STACK_LIMIT = 3;

export function resolveThreadProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
): ReadonlyArray<ProviderInstanceId> {
  const current = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const previous = thread.providerInstanceHistory.filter((instanceId) => instanceId !== current);
  return [...previous.slice(-(THREAD_PROVIDER_STACK_LIMIT - 1)), current];
}

/**
 * Both shell and detail timers count from the activity-owning run's work
 * start, never last activity. A wake keeps the start of the work it continues.
 */
export function resolveThreadWorkingStartedAt(input: {
  readonly latestRun: Pick<
    ThreadRunSummary,
    "runId" | "startedAt" | "requestedAt" | "completedAt"
  > | null;
  readonly runtime: Pick<ThreadRuntimeSummary, "activeRunId" | "activityStartedAt"> | null;
}): string | null {
  const valid = (value: string | null | undefined) =>
    value != null && Number.isFinite(Date.parse(value)) ? value : null;
  if (input.runtime?.activityStartedAt !== undefined) return valid(input.runtime.activityStartedAt);
  const run = input.latestRun;
  if (run?.completedAt === null && run.runId === input.runtime?.activeRunId) {
    return valid(run.startedAt) ?? valid(run.requestedAt);
  }
  return null;
}

/**
 * The part of `elapsedMs` that `formatWorkingDurationLabel` shows: whole seconds for the first
 * minute, whole minutes after. A ticking label redraws only when this changes.
 */
export function workingDurationShownMs(elapsedMs: number): number {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  return (seconds < 60 ? seconds : seconds - (seconds % 60)) * 1000;
}

export function formatWorkingDurationLabel(elapsedMs: number, resolve: M = mSource): string {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  if (seconds < 60) return resolve(msg`${{ count: seconds }}s`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return resolve(msg`${{ count: minutes }}m`);
  return resolve(msg`${{ hours: Math.floor(minutes / 60) }}h ${{ minutes: minutes % 60 }}m`);
}
