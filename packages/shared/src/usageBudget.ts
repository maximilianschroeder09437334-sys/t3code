export type UsageBudgetScope = "thread" | "project";
export type UsageBudgetLevel = "ok" | "near" | "over";

const USAGE_BUDGET_NEAR_RATIO = 0.8;
const USAGE_BUDGET_OVER_RATIO = 1;
export const MAX_USAGE_BUDGETS = 500;

/** Limits offered as one-tap presets next to the number input. */
export const USAGE_BUDGET_PRESETS = ["1%", "3%", "5%", "10%", "25%"] as const;

/** A thread budget is stored on the chain's root thread, so every successor finds the same one. */
export const usageBudgetKey = (scope: UsageBudgetScope, id: string) => `${scope}:${id}`;

export function budgetStatus(
  usedPercent: number,
  limitPercent: number,
): { readonly ratio: number; readonly level: UsageBudgetLevel } {
  const ratio = limitPercent > 0 ? usedPercent / limitPercent : 0;
  return {
    ratio,
    level:
      ratio >= USAGE_BUDGET_OVER_RATIO ? "over" : ratio >= USAGE_BUDGET_NEAR_RATIO ? "near" : "ok",
  };
}

/** Shares of a budget that raise a notice: 50%, 80%, 100%, then every further 25%. */
const USAGE_BUDGET_NOTICE_STEPS = [50, 80] as const;
const USAGE_BUDGET_OVER_STEP = 25;

/** The highest notice share of the budget used so far, or null while below the first. */
export function usageBudgetNoticeThreshold(
  usedPercent: number,
  limitPercent: number,
): number | null {
  if (!(limitPercent > 0) || !(usedPercent > 0)) return null;
  const share = Math.floor((usedPercent / limitPercent) * 100 + 1e-9);
  if (share >= 100)
    return 100 + Math.floor((share - 100) / USAGE_BUDGET_OVER_STEP) * USAGE_BUDGET_OVER_STEP;
  return USAGE_BUDGET_NOTICE_STEPS.findLast((step) => share >= step) ?? null;
}

/** Reads "10", "10%" or "2.5" as a percent of the weekly limit, one decimal; null unless above 0 and at most 100. */
export function parsePercentLimit(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*%?$/.exec(text.trim());
  if (!match) return null;
  const percent = Math.round(Number(match[1]) * 10) / 10;
  return percent > 0 && percent <= 100 ? percent : null;
}

/** The editor's starting text. */
export function percentLimitInputText(limitPercent: number): string {
  return `${limitPercent}%`;
}

/** "4.2%": one decimal, whole numbers from 10 up, and "<0.1%" for a trace. */
export function formatBudgetPercent(percent: number): string {
  if (percent > 0 && percent < 0.1) return "<0.1%";
  return `${percent.toFixed(percent >= 10 ? 0 : 1)}%`;
}
