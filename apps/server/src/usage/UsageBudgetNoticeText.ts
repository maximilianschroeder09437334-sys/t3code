import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import { budgetStatus, formatBudgetPercent } from "@t3tools/shared/usageBudget";
import { formatUsd } from "@t3tools/shared/usageFormat";

const NOTICE_ID_PREFIX = "usage-budget:";

/** One notice per chain and share of its budget, so a share is told once. */
export const usageBudgetNoticeId = (chainRootId: string, threshold: number) =>
  TurnItemId.make(`${NOTICE_ID_PREFIX}${chainRootId}:${threshold}`);

export const isUsageBudgetNotice = (itemId: string) => itemId.startsWith(NOTICE_ID_PREFIX);

/** What the thread reads, on screen and at the start of its next turn. */
export function usageBudgetNoticeMessage(input: {
  readonly usedPercent: number;
  readonly limitPercent: number;
  readonly threadCount: number;
  readonly estimate: "calibrated" | "plan" | undefined;
  readonly threshold: number;
}) {
  const threads = input.threadCount === 1 ? "1 thread" : `${input.threadCount} threads`;
  const estimate = input.estimate === undefined ? "" : `; ${input.estimate} estimate`;
  const over = input.threshold >= 100;
  return [
    `Usage budget: this chain has ${budgetLeftText(input.usedPercent, input.limitPercent)} weekly budget left (${threads} incl. subagents${estimate}).`,
    "Check what spent it. A one-time planning/review burst is fine; otherwise slow down: cheaper models (Sonnet/Haiku instead of Fable/Opus), lower effort, fewer review rounds, smaller packets. Budgets warn; nothing is blocked.",
    ...(over
      ? ["You are over budget: finish the current step economically and report to the human."]
      : []),
  ].join(" ");
}

/** Whole percent of the budget left, 0 once it is spent. */
export const budgetLeftPercent = (usedPercent: number, limitPercent: number) =>
  Math.max(0, 100 - Math.round(budgetStatus(usedPercent, limitPercent).ratio * 100));

/** "1.8% of its 4.0%": what is left of the budget, both in percent of the weekly limit. */
/**
 * A budget status as agents read it: only what is left of the budget, as a share of the budget and
 * of the weekly limit. Without a budget there is nothing left to report, so no percentage goes out.
 */
export function usageBudgetToolStatus(status: UsageBudgetStatus) {
  const { usedPercent, byProvider, ...rest } = status;
  const left = (used: number | null) =>
    used === null || status.limitPercent === undefined
      ? {}
      : {
          budgetLeftPercent: budgetLeftPercent(used, status.limitPercent),
          budgetLeftWeeklyPercent: Math.round(Math.max(0, status.limitPercent - used) * 100) / 100,
        };
  return {
    ...rest,
    ...left(usedPercent),
    byProvider: byProvider.map((share) => ({
      provider: share.provider,
      ...left(share.usedPercent),
    })),
  };
}

const budgetLeftText = (usedPercent: number, limitPercent: number) =>
  `${formatBudgetPercent(Math.max(0, limitPercent - usedPercent))} of its ${formatBudgetPercent(limitPercent)}`;

/** One line for an agent reading its chain's budget: what is left of it, or the cost without one. */
export function usageBudgetSummary(status: UsageBudgetStatus) {
  const threads = status.threadCount === 1 ? "1 thread" : `${status.threadCount} threads`;
  const estimate = status.estimate === undefined ? "" : `, ${status.estimate} estimate`;
  if (status.usedPercent === null)
    return `No usage could be priced for this chain yet (${threads}).`;
  if (status.limitPercent === undefined)
    return status.costUsd === undefined
      ? `No budget set (${threads} incl. subagents).`
      : `No budget set. This chain's work cost ${formatUsd(status.costUsd)} at API prices (${threads} incl. subagents).`;
  return `This chain has ${budgetLeftText(status.usedPercent, status.limitPercent)} weekly budget left, ${budgetLeftPercent(status.usedPercent, status.limitPercent)}% of it (${threads} incl. subagents${estimate}). Budgets warn; nothing is blocked.`;
}
