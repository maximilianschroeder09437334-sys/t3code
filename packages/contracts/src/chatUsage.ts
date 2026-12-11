import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ChatUsageTotals = Schema.Struct({
  /** Includes cache reads and writes. */
  inputTokens: NonNegativeInt,
  cachedInputTokens: NonNegativeInt,
  /** Includes reasoning. */
  outputTokens: NonNegativeInt,
  totalTokens: NonNegativeInt,
  /** Provider turns that reported usage; turns with none are counted apart, not as zero. */
  turns: NonNegativeInt,
  unreportedTurns: NonNegativeInt,
  /** API list price of the models the rate table knows; absent when none is priced or from older servers. */
  costUsd: Schema.optional(Schema.Number),
});
export type ChatUsageTotals = typeof ChatUsageTotals.Type;

export const ChatUsageByThread = Schema.Struct({
  threadId: TrimmedNonEmptyString,
  projectId: TrimmedNonEmptyString,
  title: Schema.String,
  /** The chat was deleted; its past usage still counts. */
  deleted: Schema.optional(Schema.Boolean),
  totals: ChatUsageTotals,
});
export type ChatUsageByThread = typeof ChatUsageByThread.Type;

export const ChatUsageByProject = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  title: Schema.String,
  threads: NonNegativeInt,
  totals: ChatUsageTotals,
});
export type ChatUsageByProject = typeof ChatUsageByProject.Type;

export const ChatUsageByModel = Schema.Struct({
  provider: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  totals: ChatUsageTotals,
});
export type ChatUsageByModel = typeof ChatUsageByModel.Type;

/** Provider-ledger usage beyond the main agent, such as compaction and native subagents. */
export const ChatUsageOther = Schema.Struct({
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  totalTokens: NonNegativeInt,
});
export type ChatUsageOther = typeof ChatUsageOther.Type;

/** Turns are counted by their start time. Both bounds omitted means all time. */
export const ChatUsageInput = Schema.Struct({
  sinceTime: Schema.optional(TrimmedNonEmptyString),
  untilTime: Schema.optional(TrimmedNonEmptyString),
  /** Caps `threads` only; `projects` and `models` always list everything. */
  threadLimit: Schema.optional(NonNegativeInt),
  /** Counts only these threads; every total, `projects` and `models` included, covers just them. */
  threadIds: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type ChatUsageInput = typeof ChatUsageInput.Type;

export const ChatUsage = Schema.Struct({
  readAt: Schema.String,
  /** Sorted by cost, then total tokens, largest first. */
  threads: Schema.Array(ChatUsageByThread),
  /** All threads with usage, before `threadLimit`. */
  threadCount: NonNegativeInt,
  /** Not in any chat's totals. Absent when none was reported. */
  other: Schema.optional(ChatUsageOther),
  projects: Schema.Array(ChatUsageByProject),
  models: Schema.Array(ChatUsageByModel),
});
export type ChatUsage = typeof ChatUsage.Type;

export class ChatUsageReadError extends Schema.TaggedError<ChatUsageReadError>()(
  "ChatUsageReadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read per-chat usage.";
  }
}
