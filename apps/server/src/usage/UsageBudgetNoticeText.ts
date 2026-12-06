import { TurnItemId, type UsageBudgetStatus } from "@t3tools/contracts";
import { budgetStatus, formatBudgetPercent } from "@t3tools/shared/usageBudget";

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
    `Usage budget: this chain has used ${formatBudgetPercent(input.usedPercent)} of its ${formatBudgetPercent(input.limitPercent)} weekly budget (${threads} incl. subagents${estimate}).`,
    "Check what spent it. A one-time planning/review burst is fine; otherwise slow down: cheaper models (Sonnet/Haiku instead of Fable/Opus), lower effort, fewer review rounds, smaller packets. Budgets warn; nothing is blocked.",
    ...(over
      ? ["You are over budget: finish the current step economically and report to the human."]
      : []),
  ].join(" ");
}

/** One line for an agent reading its chain's budget: used share, budget and how much of it is spent. */
export function usageBudgetSummary(status: UsageBudgetStatus) {
  const threads = status.threadCount === 1 ? "1 thread" : `${status.threadCount} threads`;
  const estimate = status.estimate === undefined ? "" : `, ${status.estimate} estimate`;
  if (status.usedPercent === null)
    return `No usage could be priced for this chain yet (${threads}).`;
  const used = formatBudgetPercent(status.usedPercent);
  if (status.limitPercent === undefined)
    return `No budget set. This chain has used ${used} of the weekly limit (${threads} incl. subagents${estimate}).`;
  const ratio = Math.round(budgetStatus(status.usedPercent, status.limitPercent).ratio * 100);
  return `This chain has used ${used} of its ${formatBudgetPercent(status.limitPercent)} weekly budget, ${ratio}% of it (${threads} incl. subagents${estimate}). Budgets warn; nothing is blocked.`;
}
