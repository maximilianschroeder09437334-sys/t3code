import type { ChatUsage, ChatUsageInput } from "@t3tools/contracts";

export type UsageBudgetScope = "thread" | "project";
export type UsageBudgetLevel = "ok" | "near" | "over";

const USAGE_BUDGET_NEAR_RATIO = 0.8;
const USAGE_BUDGET_OVER_RATIO = 1;
export const MAX_USAGE_BUDGETS = 500;
const HOUR_MS = 3_600_000;
/** A project budget counts the last 7 days of turns. */
const PROJECT_WINDOW_MS = 7 * 24 * HOUR_MS;

/** Limits offered as one-tap presets next to the number input. */
export const USAGE_BUDGET_PRESETS = ["500k", "1M", "5M", "20M"] as const;

export const usageBudgetKey = (scope: UsageBudgetScope, id: string) => `${scope}:${id}`;

export function budgetStatus(
  totalTokens: number,
  limitTokens: number,
): { readonly ratio: number; readonly level: UsageBudgetLevel } {
  const ratio = limitTokens > 0 ? totalTokens / limitTokens : 0;
  return {
    ratio,
    level:
      ratio >= USAGE_BUDGET_OVER_RATIO ? "over" : ratio >= USAGE_BUDGET_NEAR_RATIO ? "near" : "ok",
  };
}

/** Reads "250000", "500k" or "1.5M" as a whole token count; null when it is not a positive amount. */
export function parseTokenLimit(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*([kKmM]?)$/.exec(text.trim().replaceAll(",", ""));
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const tokens = Math.round(
    Number(match[1]) * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1),
  );
  return Number.isSafeInteger(tokens) && tokens >= 1 ? tokens : null;
}

/**
 * The usage read that holds a budget's total: a thread's all-time turns, or a project's last 7 days.
 * The project window start is floored to the hour so every row shares one cached read.
 */
export function usageBudgetInput(
  scope: UsageBudgetScope,
  id: string,
  nowMs: number,
): ChatUsageInput {
  if (scope === "thread") return { threadIds: [id] };
  // @effect-diagnostics-next-line globalDate:off
  const since = new Date(Math.floor((nowMs - PROJECT_WINDOW_MS) / HOUR_MS) * HOUR_MS);
  return { sinceTime: since.toISOString() };
}

export function usageBudgetTotal(usage: ChatUsage, scope: UsageBudgetScope, id: string): number {
  return scope === "thread"
    ? (usage.threads.find((thread) => thread.threadId === id)?.totals.totalTokens ?? 0)
    : (usage.projects.find((project) => project.projectId === id)?.totals.totalTokens ?? 0);
}
