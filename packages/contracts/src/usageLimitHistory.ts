import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ServerProviderUsageWindow } from "./providerUsageLimits.ts";

/** Both bounds omitted means all retained history. */
export const UsageLimitHistoryInput = Schema.Struct({
  sinceTime: Schema.optional(TrimmedNonEmptyString),
  untilTime: Schema.optional(TrimmedNonEmptyString),
  /** Keeps the newest entries. */
  limit: Schema.optional(NonNegativeInt),
  /** Keeps the newest entries of each account window; applied before `limit`. */
  limitPerWindow: Schema.optional(NonNegativeInt),
});
export type UsageLimitHistoryInput = typeof UsageLimitHistoryInput.Type;

/** One recorded change of an account's window: its plan, reset time or used percentage moved. */
export const UsageLimitHistoryEntry = Schema.Struct({
  recordedAt: Schema.String,
  provider: TrimmedNonEmptyString,
  accountId: TrimmedNonEmptyString,
  accountLabel: Schema.optional(TrimmedNonEmptyString),
  windowId: TrimmedNonEmptyString,
  windowKind: ServerProviderUsageWindow.fields.kind,
  windowLabel: TrimmedNonEmptyString,
  plan: Schema.optional(TrimmedNonEmptyString),
  usedPercent: Schema.Number,
  resetsAt: Schema.optional(Schema.String),
  /** The window reset before its recorded reset time. */
  earlyReset: Schema.Boolean,
});
export type UsageLimitHistoryEntry = typeof UsageLimitHistoryEntry.Type;

export const UsageLimitHistory = Schema.Struct({
  readAt: Schema.String,
  /** Newest first. */
  entries: Schema.Array(UsageLimitHistoryEntry),
});
export type UsageLimitHistory = typeof UsageLimitHistory.Type;

export class UsageLimitHistoryReadError extends Schema.TaggedError<UsageLimitHistoryReadError>()(
  "UsageLimitHistoryReadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read the usage limit history.";
  }
}
