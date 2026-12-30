// oxlint-disable effecttsgo/node-builtin-import -- a synchronous hash keeps admission a pure function.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  displayParentThreadId,
  isListedThreadLineage,
  MOVED_REQUEST_ANSWER,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestratorMcpThreadTakeoverResult } from "@t3tools/contracts/orchestratorMcp";

export type TakeoverRejection =
  | { readonly code: "takeover_unproven"; readonly message: string }
  | { readonly code: "takeover_invalid"; readonly message: string }
  | { readonly code: "takeover_conflict"; readonly message: string };

export type TakeoverAdmission =
  | { readonly ok: true; readonly transferId: string; readonly reclaim?: TakeoverReclaim }
  | ({ readonly ok: false } & TakeoverRejection);

/** Stable across retries and restarts: one launch of S by P names one transfer. */
export const takeoverTransferId = (
  predecessorThreadId: ThreadId,
  successorThreadId: ThreadId,
  launchCommandId: string,
) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify([predecessorThreadId, successorThreadId, launchCommandId]))
    .digest("hex");

type ThreadRelations = Pick<
  OrchestrationV2AppThread,
  | "id"
  | "lineage"
  | "ownership"
  | "archivedAt"
  | "deletedAt"
  | "launchedBy"
  | "succeeds"
  | "continuedBy"
  | "continues"
>;

/**
 * A reclaim: the successor hands back what an earlier takeover of the predecessor took from it.
 * `fromTransferId` names that takeover; its children are the ones `ownership.transferId` carries.
 */
export interface TakeoverReclaim {
  readonly fromTransferId: string;
}

/**
 * The thread that was taken over names the thread that took over from it, and that thread was
 * never its successor (`succeeds`): the takeover was not a handoff the caller asked for, so the
 * caller may take its children back. A real successor (`succeeds`) is never reclaimed.
 */
export const takeoverReclaim = (
  predecessor: Pick<OrchestrationV2AppThread, "id" | "succeeds" | "continues">,
  successor: Pick<OrchestrationV2AppThread, "id" | "continuedBy">,
): TakeoverReclaim | undefined =>
  predecessor.continues?.threadId === successor.id &&
  successor.continuedBy?.threadId === predecessor.id &&
  successor.continuedBy.state === "effective" &&
  successor.continuedBy.transferId === predecessor.continues.transferId &&
  predecessor.succeeds?.threadId !== successor.id
    ? { fromTransferId: predecessor.continues.transferId }
    : undefined;

const rejected = (code: TakeoverRejection["code"], message: string): TakeoverAdmission => ({
  ok: false,
  code,
  message,
});

/**
 * A live `attempting` record of another successor blocks; an expired one reads as `timed_out`.
 * `predecessorUpstream` is the predecessor's `continues` chain, nearest first.
 */
export const admitTakeover = (input: {
  readonly predecessor: ThreadRelations;
  readonly successor: ThreadRelations;
  readonly now: DateTime.Utc;
  readonly predecessorUpstream: ReadonlyArray<ThreadId>;
}): TakeoverAdmission => {
  const { predecessor, successor, now } = input;
  const reclaim = takeoverReclaim(predecessor, successor);
  const proof = successorProof(successor, predecessor.id);
  if (proof === undefined && reclaim === undefined)
    return rejected(
      "takeover_unproven",
      "This thread was neither launched by that thread nor launched as its successor (successorOf), so it cannot take over its work.",
    );
  if (successor.id === predecessor.id)
    return rejected("takeover_invalid", "A thread cannot take over itself.");
  // A delegated child's successor is a subagent of the same parent; it takes over that child's own.
  // An owner takeover moves a child without changing its creation parent, so either the creation
  // parents or the current owners match (the handoff creates S under C's current owner).
  const siblings =
    predecessor.lineage.relationshipToParent === "subagent" &&
    successor.lineage.relationshipToParent === "subagent" &&
    (predecessor.lineage.parentThreadId === successor.lineage.parentThreadId ||
      displayParentThreadId(predecessor) === displayParentThreadId(successor));
  for (const thread of [predecessor, successor]) {
    if (!siblings && !isListedThreadLineage(thread.lineage))
      return rejected(
        "takeover_invalid",
        `Thread ${thread.id} is a subagent or side chat; only top-level threads take over.`,
      );
    if (thread.archivedAt !== null || thread.deletedAt !== null)
      return rejected("takeover_invalid", `Thread ${thread.id} is archived or deleted.`);
  }
  if (successor.continues !== undefined && successor.continues.threadId !== predecessor.id)
    return rejected("takeover_invalid", "This thread already took over another thread.");
  const continuedBy = predecessor.continuedBy;
  if (
    continuedBy !== undefined &&
    continuedBy.threadId !== successor.id &&
    continuedBy.state !== "timed_out" &&
    !(
      continuedBy.state === "attempting" &&
      DateTime.toEpochMillis(continuedBy.deadlineAt) < DateTime.toEpochMillis(now)
    )
  )
    return rejected(
      "takeover_conflict",
      `Thread ${continuedBy.threadId} ${continuedBy.state === "effective" ? "already took over" : "is taking over"} that thread.`,
    );
  // Only a reclaim may name a thread that continues the caller: it undoes that very takeover.
  if (reclaim === undefined && input.predecessorUpstream.includes(successor.id))
    return rejected("takeover_invalid", "That thread continues this one; takeovers cannot cycle.");
  if (reclaim !== undefined)
    return {
      ok: true,
      transferId: takeoverTransferId(
        predecessor.id,
        successor.id,
        `reclaim:${reclaim.fromTransferId}`,
      ),
      reclaim,
    };
  return {
    ok: true,
    transferId: takeoverTransferId(predecessor.id, successor.id, proof!.commandId),
  };
};

/** The successor's proof that it may take over: `succeeds` (preferred) or the launcher's link. */
export const successorProof = (
  successor: Pick<OrchestrationV2AppThread, "succeeds" | "launchedBy">,
  predecessorThreadId: ThreadId,
) =>
  successor.succeeds?.threadId === predecessorThreadId
    ? successor.succeeds
    : successor.launchedBy?.threadId === predecessorThreadId
      ? successor.launchedBy
      : undefined;

/**
 * The predecessor a successor replaces: only the thread it `succeeds` (a launch with `successorOf`).
 * A plain launch names a launcher but replaces nothing, so it never takes over automatically; a
 * manual `t3_thread_takeover` may still use the launcher link as proof.
 */
export const successorPredecessorId = (successor: Pick<OrchestrationV2AppThread, "succeeds">) =>
  successor.succeeds?.threadId;

/**
 * `successorOf` on a launch: the caller names itself, a thread it launched, or a thread it owns or
 * created. Null admits; otherwise the refusal message.
 */
export const successorOfRejection = (input: {
  readonly callerThreadId: ThreadId | undefined;
  readonly successorThreadId: ThreadId;
  readonly predecessor: Pick<
    OrchestrationV2AppThread,
    "id" | "lineage" | "ownership" | "launchedBy" | "archivedAt" | "deletedAt"
  > | null;
  /** The live thread that already supersedes the predecessor, if any. */
  readonly liveSuccessorThreadId?: ThreadId | undefined;
}): string | null => {
  const { callerThreadId, predecessor } = input;
  if (callerThreadId === undefined) return "successorOf needs a calling thread.";
  if (predecessor === null) return "The successorOf thread was not found.";
  if (predecessor.id === input.successorThreadId) return "A thread cannot be its own successor.";
  if (predecessor.archivedAt !== null || predecessor.deletedAt !== null)
    return `Thread ${predecessor.id} is archived or deleted; it needs no successor.`;
  // A retried launch finds its own first attempt as the successor; it replays.
  if (
    input.liveSuccessorThreadId !== undefined &&
    input.liveSuccessorThreadId !== input.successorThreadId
  )
    return `Thread ${predecessor.id} already has the successor ${input.liveSuccessorThreadId}; no thread was created.`;
  const related =
    predecessor.id === callerThreadId ||
    predecessor.launchedBy?.threadId === callerThreadId ||
    predecessor.lineage.parentThreadId === callerThreadId ||
    displayParentThreadId(predecessor) === callerThreadId;
  return related
    ? null
    : `successorOf must name you, a thread you launched, or a thread you own; ${predecessor.id} is none of these. No thread was created.`;
};

/** Questions and approvals a superseded thread hands to its successor; others keep waiting. */
export const movesToSuccessor = (
  request: Pick<OrchestrationV2RuntimeRequest, "kind" | "status" | "responseCapability">,
) =>
  request.status === "pending" &&
  request.responseCapability.type !== "handoff" &&
  request.responseCapability.type !== "not_resumable" &&
  request.kind !== "dynamic_tool_call" &&
  request.kind !== "auth_refresh";

/** What closes the predecessor's copy of a request that its successor took over. */
export const movedRequestAnswer = (successor: Pick<OrchestrationV2AppThread, "id" | "title">) =>
  `${MOVED_REQUEST_ANSWER}"${successor.title}" (thread ${successor.id}); answer there.`;

/** The successor's copy of a request its predecessor had open, with enough detail to act on. */
export const supersededRequestNotice = (input: {
  readonly predecessor: Pick<OrchestrationV2AppThread, "id" | "title">;
  readonly request: Pick<OrchestrationV2RuntimeRequest, "id" | "kind">;
  readonly item: OrchestrationV2TurnItem | undefined;
}) => {
  const { predecessor, request, item } = input;
  const detail =
    item?.type === "user_input_request"
      ? item.questions
          .map((question) => {
            const options = question.options.map((option) => option.label).join(" | ");
            return `- ${question.question}${options === "" ? "" : ` (options: ${options})`}`;
          })
          .join("\n")
      : item?.type === "approval_request"
        ? [
            `- Approval for ${item.requestKind}${item.appName === undefined ? "" : ` in ${item.appName}`}`,
            ...(item.prompt === undefined ? [] : [`  ${item.prompt}`]),
            ...(item.reason === undefined ? [] : [`  Reason: ${item.reason}`]),
          ].join("\n")
        : `- A ${request.kind} request (${request.id}) whose details were not recorded.`;
  const kind = request.kind === "user_input" ? "question" : "approval";
  return `Your predecessor "${predecessor.title}" (thread ${predecessor.id}) had this ${kind} open:\n${detail}\nAnswer it here; the predecessor was told the answer comes from this thread.`;
};

/** Bounds of one synchronous takeover attempt. The deadline stays below the MCP call timeout. */
export interface ThreadTakeoverSettingsValue {
  readonly deadlineMs: number;
  /** After the deadline: how long to wait for the predecessor to record `timed_out`. */
  readonly timeoutWriteMs: number;
  /** Jittered pause, holding no lock, after a try-lock miss. */
  readonly retryPauseMs: readonly [min: number, max: number];
}

export const ThreadTakeoverSettings = Context.Reference<ThreadTakeoverSettingsValue>(
  "t3/orchestration-v2/ThreadTakeoverSettings",
  { defaultValue: () => ({ deadlineMs: 30_000, timeoutWriteMs: 2_000, retryPauseMs: [50, 400] }) },
);

/** The server's own takeover when a successor launched with t3_thread_launch starts a run. */
export interface AutoTakeoverSettingsValue {
  readonly enabled: boolean;
  /** Tries per successor while the predecessor stays busy (`in_progress` or `timeout`). */
  readonly attempts: number;
  /** Pause between those tries, holding no lock. */
  readonly retrySpacingMs: number;
  /** After those tries: how many times a successor retries when the predecessor's run ends. */
  readonly predecessorRunRetries?: number;
  /** Maximum active threads read per startup recovery page. */
  readonly seedBatchSize?: number;
}

export const AutoTakeoverSettings = Context.Reference<AutoTakeoverSettingsValue>(
  "t3/orchestration-v2/AutoTakeoverSettings",
  {
    defaultValue: () => ({
      enabled: true,
      attempts: 5,
      retrySpacingMs: 15_000,
      predecessorRunRetries: 20,
      seedBatchSize: 100,
    }),
  },
);

/**
 * Set by a send redirected from a former owner: the sending child and the owner it now goes to.
 * Dispatch re-reads the child's owner under the target's thread lock, which a takeover's commit
 * also holds, and refuses the message (nothing recorded) when the owner moved in between.
 */
export interface SendOwnerFenceValue {
  readonly childThreadId: ThreadId;
  readonly ownerThreadId: ThreadId;
}

/** Owner path captured before each recursive Stop. Empty for direct user actions. */
export const StopOwnerPath = Context.Reference<ReadonlyArray<ThreadId>>(
  "t3/orchestration-v2/StopOwnerPath",
  { defaultValue: () => [] },
);

export const SendOwnerFence = Context.Reference<SendOwnerFenceValue | undefined>(
  "t3/orchestration-v2/SendOwnerFence",
  { defaultValue: () => undefined },
);

// How a composer message reaches `dispatchMessage`: over earlier hops, or to a client that cannot
// follow a redirect, for which it brings the handed-off thread back. The destination lock
// protects the head; the earlier hops are checked in the same commit.
export const ComposerRoute = Context.Reference<
  | {
      readonly commandId: CommandId;
      readonly predecessors: ReadonlyArray<{
        readonly threadId: ThreadId;
        readonly sequence: number;
      }>;
      /** Set when the message moves off a predecessor: that thread's own events, for the same commit. */
      readonly predecessorEvents?: ReadonlyArray<OrchestrationV2DomainEvent>;
    }
  | {
      readonly commandId: CommandId;
      readonly reopens: true;
      readonly predecessors?: undefined;
      readonly predecessorEvents?: undefined;
    }
  | undefined
>("t3/orchestration-v2/ComposerRoute", { defaultValue: () => undefined });

export function transferredTo(thread: OrchestrationV2AppThread) {
  const transfer = thread.handoffTransfer;
  return transfer?.state === "started" || transfer?.state === "released"
    ? transfer.successorThreadId
    : undefined;
}

export type ThreadTakeoverFailureCode =
  | TakeoverRejection["code"]
  | "takeover_in_progress"
  | "takeover_timeout"
  | "takeover_successor_not_running";

export type ThreadTakeoverOutcome =
  | { readonly ok: true; readonly result: OrchestratorMcpThreadTakeoverResult }
  | { readonly ok: false; readonly code: ThreadTakeoverFailureCode; readonly message: string };

/** The live reconciler of open forward obligations (plan §5a). */
export interface TakeoverReconcilerSettingsValue {
  readonly tickMs: number;
  /** Added at random to each tick, so many servers never tick together. */
  readonly jitterMs: number;
  /** Re-arm spacing per obligation: doubles from `minRearmMs` per earlier re-arm, up to `maxRearmMs`. */
  readonly minRearmMs: number;
  readonly maxRearmMs: number;
  /** Re-arms after which each further one logs a warning; retrying never stops. */
  readonly warnAfterRearms: number;
}

export const TakeoverReconcilerSettings = Context.Reference<TakeoverReconcilerSettingsValue>(
  "t3/orchestration-v2/TakeoverReconcilerSettings",
  {
    defaultValue: () => ({
      tickMs: 60_000,
      jitterMs: 5_000,
      minRearmMs: 60_000,
      maxRearmMs: 600_000,
      warnAfterRearms: 3,
    }),
  },
);

/** Re-arm spacing for an obligation re-armed `rearms` times before. */
export const takeoverRearmSpacingMs = (settings: TakeoverReconcilerSettingsValue, rearms: number) =>
  Math.min(settings.maxRearmMs, settings.minRearmMs * 2 ** Math.min(rearms, 20));

/**
 * Test seam for the "never neither" net; production keeps the no-op defaults. Under the owner's
 * lock `ownerLocked` can report `moved` (retry) or `stale` (skip the re-read).
 */
export interface ThreadTakeoverProbeValue {
  readonly ownerRead: (childThreadId: ThreadId, ownerThreadId: ThreadId) => Effect.Effect<void>;
  readonly ownerLocked: (
    childThreadId: ThreadId,
    ownerThreadId: ThreadId,
  ) => Effect.Effect<"check" | "moved" | "stale">;
  readonly beforeForwardCommit: (input: {
    readonly childThreadId: ThreadId;
    readonly attemptRunId: string;
  }) => Effect.Effect<void, string>;
  /** After each live reconciler pass. */
  readonly reconcilerPassed: () => Effect.Effect<void>;
  /** After recursive Stop reads the tasks, before any child dispatch. */
  readonly stopTasksRead?: (threadId: ThreadId) => Effect.Effect<void>;
  /** After task_cancel read the task's child binding, before it stops anything. */
  readonly taskBindingRead: (taskId: string, childThreadId: ThreadId) => Effect.Effect<void>;
  /** A task-following wait saw its child settle, before it checks that the task closed on it. */
  readonly waitChildSettled: (taskId: string, childThreadId: ThreadId) => Effect.Effect<void>;
}

export const ThreadTakeoverProbe = Context.Reference<ThreadTakeoverProbeValue>(
  "t3/orchestration-v2/ThreadTakeoverProbe",
  {
    defaultValue: () => ({
      ownerRead: () => Effect.void,
      ownerLocked: () => Effect.succeed("check" as const),
      beforeForwardCommit: () => Effect.void,
      reconcilerPassed: () => Effect.void,
      taskBindingRead: () => Effect.void,
      waitChildSettled: () => Effect.void,
    }),
  },
);

/** Internal automatic admission fence; manual takeover keeps its existing rules. */
export const AutomaticTakeover = Context.Reference<boolean>("t3/AutomaticTakeover", {
  defaultValue: () => false,
});
