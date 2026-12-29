// oxlint-disable effecttsgo/node-builtin-import -- Synchronous IDs are shared by projection reads and event creation.
import * as NodeCrypto from "node:crypto";
import { CommandId, MessageId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";

export const CONTEXT_HANDOFF_NUDGE = 150_000;
export const CONTEXT_ROLLOVER_LIMIT = 250_000;
/** Share of the provider's own compaction point a context notice stays below. */
const CONTEXT_NOTICE_COMPACTION_MARGIN = 0.1;

interface MeasuredContext {
  readonly usedTokens: number;
  readonly autoCompactThreshold?: number | undefined;
}

/**
 * Where a notice fires: its threshold, or earlier when the provider reports that it compacts
 * before it. A window alone moves nothing; only a reported compaction point does.
 */
export function contextNoticeThreshold(
  threshold: typeof CONTEXT_HANDOFF_NUDGE | typeof CONTEXT_ROLLOVER_LIMIT,
  usage: Omit<MeasuredContext, "usedTokens"> | undefined,
) {
  const compactsAt = usage?.autoCompactThreshold;
  if (compactsAt === undefined || compactsAt <= 0) return threshold;
  return Math.max(
    1,
    Math.min(threshold, Math.floor(compactsAt * (1 - CONTEXT_NOTICE_COMPACTION_MARGIN))),
  );
}

export function reachedContextNotice(
  threshold: typeof CONTEXT_HANDOFF_NUDGE | typeof CONTEXT_ROLLOVER_LIMIT,
  usage: MeasuredContext | undefined,
) {
  return usage !== undefined && usage.usedTokens >= contextNoticeThreshold(threshold, usage);
}

const noticePrefix = "context-rollover:";

export function contextRolloverNoticeId(
  provider: OrchestrationV2ProviderThread,
  threshold: typeof CONTEXT_HANDOFF_NUDGE | typeof CONTEXT_ROLLOVER_LIMIT,
) {
  const nativeId = provider.nativeThreadRef?.nativeId;
  if (nativeId === undefined) return undefined;
  const identity = NodeCrypto.createHash("sha256")
    .update(JSON.stringify([provider.id, nativeId]))
    .digest("hex");
  return TurnItemId.make(`${noticePrefix}${threshold}:${identity}`);
}

export function isContextRolloverNotice(itemId: TurnItemId) {
  return (
    itemId.startsWith(`${noticePrefix}${CONTEXT_HANDOFF_NUDGE}:`) ||
    itemId.startsWith(`${noticePrefix}${CONTEXT_ROLLOVER_LIMIT}:`)
  );
}

/** The notice steered into the running turn it was recorded for; one id per notice keeps it once. */
const steerMessagePrefix = "context-steer:";

export function contextNoticeSteerMessageId(noticeId: TurnItemId) {
  return MessageId.make(`${steerMessagePrefix}${noticeId}`);
}

/** The notice a context steer message carries, or undefined for any other message. */
export function contextNoticeOfSteerMessage(messageId: string) {
  if (!messageId.startsWith(steerMessagePrefix)) return undefined;
  const noticeId = TurnItemId.make(messageId.slice(steerMessagePrefix.length));
  return isContextRolloverNotice(noticeId) ? noticeId : undefined;
}

export function contextNoticeSteerCommandId(noticeId: TurnItemId) {
  return CommandId.make(`command:context-steer:${noticeId}`);
}

/**
 * Whether a context notice can join a running turn: by steering it in, or, on a provider that
 * cannot steer (ACP agents such as Antigravity), by interrupting the turn and restarting it with
 * the notice as its prompt. Otherwise only the next run start can carry it.
 */
export function contextNoticeCanReachRunningTurn(turns: {
  readonly supportsActiveSteering: boolean;
  readonly supportsInterrupt: boolean;
  readonly supportsSteeringByInterruptRestart: boolean;
}) {
  return (
    turns.supportsActiveSteering ||
    (turns.supportsInterrupt && turns.supportsSteeringByInterruptRestart)
  );
}

export function isContextRolloverLimitNotice(itemId: TurnItemId) {
  return itemId.startsWith(`${noticePrefix}${CONTEXT_ROLLOVER_LIMIT}:`);
}

const handOffSteps =
  "commit and push your work, update STATE, then start the successor yourself with t3_thread_launch (same project and model, explicit effort, full brief) and confirm it runs with t3_thread_list. Do not call t3_handoff_submit. Delegated child: hand off with t3_thread_launch; T3 makes the successor a sibling under your parent and forwards its result there. Do not report a partial result as final.";

const formatTokens = (tokens: number) => tokens.toLocaleString("en-US");

export const contextRolloverLimitText = (tokens: number) =>
  `This thread reached ${formatTokens(tokens)} context tokens. Do not compact or start another delegate. Hand off now: ${handOffSteps}`;

export const contextRolloverLimitMessage = contextRolloverLimitText(CONTEXT_ROLLOVER_LIMIT);

export function hasVoluntaryHandoffNudge(records: {
  readonly thread: { readonly activeProviderThreadId: string | null };
  readonly providerThreads: ReadonlyArray<OrchestrationV2ProviderThread>;
  readonly turnItems: ReadonlyArray<{ readonly id: TurnItemId }>;
}) {
  const provider = records.providerThreads.find(
    (p) => p.id === records.thread.activeProviderThreadId,
  );
  const id =
    provider === undefined ? undefined : contextRolloverNoticeId(provider, CONTEXT_HANDOFF_NUDGE);
  return id !== undefined && records.turnItems.some((item) => item.id === id);
}

export function contextRolloverInstructions(
  _capRunId: string | null,
  branch: string | null,
  tokens: number = CONTEXT_ROLLOVER_LIMIT,
) {
  return `${contextRolloverLimitText(tokens)} The successor uses branch ${JSON.stringify(branch)}.`;
}

export const contextHandoffNudgeText = (tokens: number) =>
  `This thread reached ${formatTokens(tokens)} context tokens. Do not compact. At the next natural break, hand off: ${handOffSteps}`;

export const contextHandoffNudgeMessage = contextHandoffNudgeText(CONTEXT_HANDOFF_NUDGE);

/**
 * A later turn on a context that already got its handoff notice, e.g. a handed-off thread that
 * someone wrote to again. It starts with the whole old context, so it is told before it works.
 */
export const contextReopenedNudgeText = (tokens: number) =>
  `This thread already got its handoff notice and is still above ${formatTokens(tokens)} context tokens. Do not compact. If it already handed off, send this message to its successor with t3_thread_send and stop here. Otherwise hand off at the next natural break: ${handOffSteps}`;

export function contextRolloverFollowupId(provider: OrchestrationV2ProviderThread) {
  const notice = contextRolloverNoticeId(provider, CONTEXT_ROLLOVER_LIMIT);
  return notice === undefined ? undefined : TurnItemId.make(`relay-forced-followup:${notice}`);
}
