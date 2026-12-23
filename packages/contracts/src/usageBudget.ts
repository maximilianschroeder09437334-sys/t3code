import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Percent of the weekly provider limit, above 0 and at most 100. */
export const UsageBudgetLimitPercent = Schema.Number.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(100),
);

/** A warning-only budget as a share of the weekly limit. Nothing is ever blocked. */
export const UsageBudget = Schema.Struct({ limitPercent: UsageBudgetLimitPercent });
export type UsageBudget = typeof UsageBudget.Type;
const isUsageBudget = Schema.is(UsageBudget);

/** Stored budgets by key. Entries that no longer decode (the earlier token-based shape) are dropped, not fatal. */
export const StoredUsageBudgets = Schema.Record(Schema.String, Schema.Unknown).pipe(
  Schema.decodeTo(
    Schema.Record(Schema.String, UsageBudget),
    SchemaTransformation.transform<
      { readonly [key: string]: UsageBudget },
      { readonly [key: string]: unknown }
    >({
      decode: (stored) =>
        Object.fromEntries(Object.entries(stored).filter(([, entry]) => isUsageBudget(entry))) as {
          readonly [key: string]: UsageBudget;
        },
      encode: (budgets) => budgets,
    }),
  ),
);

export const UsageBudgetScope = Schema.Literals(["thread", "project"]);
export type UsageBudgetScope = typeof UsageBudgetScope.Type;

export const UsageBudgetLevel = Schema.Literals(["ok", "near", "over"]);
export type UsageBudgetLevel = typeof UsageBudgetLevel.Type;

/** Weekly-limit share of one provider's work, 0-100. */
export const UsageBudgetProviderShare = Schema.Struct({
  provider: TrimmedNonEmptyString,
  usedPercent: Schema.Number,
});
export type UsageBudgetProviderShare = typeof UsageBudgetProviderShare.Type;

export const UsageBudgetStatus = Schema.Struct({
  /** `thread:<root thread id>` or `project:<project id>`; the key the budget is stored under. */
  key: TrimmedNonEmptyString,
  scope: UsageBudgetScope,
  /** The chain's root thread id, or the project id. */
  id: TrimmedNonEmptyString,
  /** A chain's live head: the member no other thread took over from. Absent for projects. */
  headThreadId: Schema.optional(TrimmedNonEmptyString),
  /** Every key a chain's budget is stored under: the root's, and any member's saved before the root was known. */
  storedKeys: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  /** Absent while no budget is set. */
  limitPercent: Schema.optional(UsageBudgetLimitPercent),
  /** Share of the weekly limit used; null when no provider's limit could be priced. */
  usedPercent: Schema.NullOr(Schema.Number),
  /** Absent while no budget is set or nothing could be priced. */
  level: Schema.optional(UsageBudgetLevel),
  /** The provider whose share is `usedPercent`: the larger one when several worked. */
  provider: Schema.optional(TrimmedNonEmptyString),
  /** How that provider's weekly limit was sized: calibrated against its own reading as the Usage page does, or the public plan figure. Absent on older servers. */
  estimate: Schema.optional(Schema.Literals(["calibrated", "plan"])),
  /** API-priced cost of all the counted work: the whole chain, or the project since its weekly window opened. Absent on older servers. */
  costUsd: Schema.optional(Schema.Number),
  byProvider: Schema.Array(UsageBudgetProviderShare),
  /** When the weekly window the project figure counts ends, if the provider reported it. */
  windowResetAt: Schema.optional(Schema.String),
  /** Threads counted: a chain's members and delegated descendants, or a project's threads. */
  threadCount: NonNegativeInt,
});
export type UsageBudgetStatus = typeof UsageBudgetStatus.Type;

export const UsageBudgetStatusInput = Schema.Struct({
  /** Also answers for this thread's chain when no budget is set on it. */
  threadId: Schema.optional(TrimmedNonEmptyString),
  /** Also answers for this project's current weekly cycle when no budget is set on it. */
  projectId: Schema.optional(TrimmedNonEmptyString),
});
export type UsageBudgetStatusInput = typeof UsageBudgetStatusInput.Type;

export const UsageBudgetStatuses = Schema.Struct({
  /** Every stored budget. */
  budgets: Schema.Array(UsageBudgetStatus),
  /** The chain of the requested thread, whether or not it has a budget. */
  thread: Schema.optional(UsageBudgetStatus),
  /** The requested project, whether or not it has a budget. */
  project: Schema.optional(UsageBudgetStatus),
});
export type UsageBudgetStatuses = typeof UsageBudgetStatuses.Type;

export class UsageBudgetReadError extends Schema.TaggedError<UsageBudgetReadError>()(
  "UsageBudgetReadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read usage budgets.";
  }
}
