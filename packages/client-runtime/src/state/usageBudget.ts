import { mFallback, msg, type M } from "gt-i18n";
import type {
  UsageBudgetStatus,
  UsageBudgetStatuses,
  UsageBudgetStatusInput,
} from "@t3tools/contracts";
import {
  budgetStatus,
  formatBudgetPercent,
  type UsageBudgetLevel,
  type UsageBudgetScope,
} from "@t3tools/shared/usageBudget";

/** The status read for one budget row: a thread's chain, or a project's weekly cycle. */
export const usageBudgetStatusInput = (
  scope: UsageBudgetScope,
  id: string,
): UsageBudgetStatusInput => (scope === "thread" ? { threadId: id } : { projectId: id });

export const pickUsageBudgetStatus = (
  statuses: UsageBudgetStatuses | null,
  scope: UsageBudgetScope,
): UsageBudgetStatus | null => (scope === "thread" ? statuses?.thread : statuses?.project) ?? null;

/** A budget's limit as the settings hold it: the chain root's, else one saved under a member before the root was known. */
export function usageBudgetLimit(
  budgets: { readonly [key: string]: { readonly limitPercent: number } | undefined },
  key: string,
  status: UsageBudgetStatus | null,
): number | null {
  for (const candidate of [key, ...(status?.storedKeys ?? [])]) {
    const limit = budgets[candidate]?.limitPercent;
    if (limit !== undefined) return limit;
  }
  return null;
}

/** The settings patch that saves a budget under the chain root and clears the keys it was saved under before. */
export function usageBudgetPatch(
  key: string,
  limitPercent: number | null,
  status: UsageBudgetStatus | null,
): { readonly [key: string]: { readonly limitPercent: number } | null } {
  return {
    ...Object.fromEntries((status?.storedKeys ?? []).map((stored) => [stored, null] as const)),
    [key]: limitPercent === null ? null : { limitPercent },
  };
}

/** Whether a chain with a budget has this thread as its live head, where a list shows the chain's meter once. */
export const holdsChainBudget = (statuses: UsageBudgetStatuses | null, threadId: string): boolean =>
  statuses?.budgets.some(
    (budget) => budget.scope === "thread" && budget.headThreadId === threadId,
  ) ?? false;

export interface UsageBudgetSummary {
  /** "4.2% of 10% weekly", or "Used 4.2% of weekly" while no budget is set; "…" while reading. */
  readonly text: string;
  /** "chain of 3 threads" or "this week", when there is something to add. */
  readonly detail: string | null;
  /** Share of the limit used (1 = at the limit); null without a limit or a reading. */
  readonly ratio: number | null;
  readonly level: UsageBudgetLevel | null;
}

/**
 * What a budget bar says. The limit comes from settings so an edit shows at once; the used share
 * comes from the server status, which is shared by every thread of the chain.
 */
export function usageBudgetSummary(
  scope: UsageBudgetScope,
  status: UsageBudgetStatus | null,
  limitPercent: number | null,
  resolve: M = mFallback,
): UsageBudgetSummary {
  const used = status?.usedPercent ?? null;
  const detail =
    status === null
      ? null
      : scope === "project"
        ? resolve(msg("this week"))
        : status.threadCount > 1
          ? resolve(msg`chain of ${{ threads: status.threadCount }} threads`)
          : null;
  const estimated = status?.estimate === "plan";
  if (used === null) {
    return {
      text: status === null ? "…" : resolve(msg("No weekly limit to measure against")),
      detail: null,
      ratio: null,
      level: null,
    };
  }
  if (limitPercent === null) {
    return {
      text: estimated
        ? resolve(msg`Used ${{ used: formatBudgetPercent(used) }} of weekly (estimate)`)
        : resolve(msg`Used ${{ used: formatBudgetPercent(used) }} of weekly`),
      detail,
      ratio: null,
      level: null,
    };
  }
  const { ratio, level } = budgetStatus(used, limitPercent);
  return {
    text: estimated
      ? resolve(
          msg`${{ used: formatBudgetPercent(used) }} of ${{ limit: formatBudgetPercent(limitPercent) }} weekly (estimate)`,
        )
      : resolve(
          msg`${{ used: formatBudgetPercent(used) }} of ${{ limit: formatBudgetPercent(limitPercent) }} weekly`,
        ),
    detail,
    ratio,
    level,
  };
}
