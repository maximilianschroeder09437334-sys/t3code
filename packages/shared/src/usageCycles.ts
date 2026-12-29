// oxlint-disable effecttsgo/global-date -- Cycle boundaries are wall-clock instants bucketed via Intl.
/**
 * A cycle is one run of a limit window between resets, rebuilt from the recorded limit history.
 * Tokens and API-equivalent cost come from the daily usage totals, the same source as the Totals
 * and Cost sections, so no second pricing path exists.
 */
import type { UsageLimitHistoryEntry } from "@t3tools/contracts/usageLimitHistory";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { remainingPercent } from "./usageLimits.ts";
import type { DailyTotals } from "./usageMerge.ts";

/** Provider reset times drift by seconds between polls; a bigger forward move is a new window. */
const NEW_WINDOW_SHIFT_MS = 10 * 60_000;
const SESSION_WINDOW_MS = 5 * 60 * 60_000;
const WEEKLY_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Daily totals cannot be split inside a day, so shorter cycles get no tokens or cost. */
const DAY_MS = 24 * 60 * 60_000;
/** Days belong to the cycle holding their local midday, so adjacent cycles never both count one. */
const MIDDAY_HOUR = 12;

export interface UsageCycle {
  readonly key: string;
  readonly provider: string;
  readonly accountId: string;
  readonly windowId: string;
  readonly windowKind: UsageLimitHistoryEntry["windowKind"];
  readonly startMs: number;
  /** The reset, or the moment of an early reset. For an open cycle, its scheduled reset. */
  readonly endMs: number;
  /** Still running: its reset has not passed. */
  readonly current: boolean;
  /** The lowest balance recorded in the cycle, in percent of the window. */
  readonly lowestLeftPercent: number;
  readonly plan: string | undefined;
  /** The plan before this cycle, when it differs from the plan during it. */
  readonly previousPlan: string | undefined;
  readonly planChanged: boolean;
  /** A reset was used: the window reset before its scheduled time. */
  readonly endedEarly: boolean;
}

interface CycleUsage {
  readonly totalTokens: number;
  readonly costUsd: number;
}

function windowLengthMs(kind: UsageCycle["windowKind"]): number | null {
  if (kind === "session") return SESSION_WINDOW_MS;
  if (kind === "weekly") return WEEKLY_WINDOW_MS;
  return null;
}

function millis(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function startsNewCycle(previous: UsageLimitHistoryEntry, next: UsageLimitHistoryEntry): boolean {
  if (next.earlyReset) return true;
  const before = millis(previous.resetsAt);
  // A reading taken after the previous reset belongs to a new cycle, even without its own reset.
  const recorded = millis(next.recordedAt);
  if (before !== null && recorded !== null && recorded >= before) return true;
  const after = millis(next.resetsAt);
  return before !== null && after !== null && after - before > NEW_WINDOW_SHIFT_MS;
}

/** Cycles of one account window, newest first. `entries` are that window's history in any order. */
export function deriveUsageCycles(
  entries: readonly UsageLimitHistoryEntry[],
  nowMs: number,
): readonly UsageCycle[] {
  // Hermes lacks toSorted.
  const ordered = [...entries].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const runs: UsageLimitHistoryEntry[][] = [];
  for (const entry of ordered) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run === undefined || last === undefined || startsNewCycle(last, entry)) runs.push([entry]);
    else run.push(entry);
  }

  const cycles: UsageCycle[] = [];
  let previous: UsageCycle | undefined;
  runs.forEach((run, index) => {
    const first = run[0]!;
    const last = run.at(-1)!;
    const nextFirst = runs[index + 1]?.[0];
    const resetsAtMs = millis(last.resetsAt);
    const firstRecordedMs = millis(first.recordedAt) ?? 0;
    const length = windowLengthMs(first.windowKind);
    const firstResetMs = millis(first.resetsAt);
    const startMs = first.earlyReset
      ? firstRecordedMs
      : length !== null && firstResetMs !== null
        ? firstResetMs - length
        : (previous?.endMs ?? firstRecordedMs);
    const endedEarly = nextFirst?.earlyReset === true;
    const current = nextFirst === undefined && (resetsAtMs === null || resetsAtMs > nowMs);
    const endMs = endedEarly
      ? (millis(nextFirst.recordedAt) ?? nowMs)
      : (resetsAtMs ?? (nextFirst === undefined ? nowMs : (millis(nextFirst.recordedAt) ?? nowMs)));
    const plans = run.map((entry) => entry.plan);
    const plan = last.plan;
    const previousPlan =
      previous?.plan ?? plans.find((value) => value !== undefined && value !== plan);
    const planChanged =
      plan !== undefined &&
      ((previous?.plan !== undefined && previous.plan !== plan) ||
        plans.some((value) => value !== undefined && value !== plan));
    const cycle: UsageCycle = {
      key: `${first.provider}:${first.accountId}:${first.windowId}:${first.recordedAt}`,
      provider: first.provider,
      accountId: first.accountId,
      windowId: first.windowId,
      windowKind: first.windowKind,
      startMs,
      endMs,
      current,
      lowestLeftPercent: Math.min(...run.map(remainingPercent)),
      plan,
      previousPlan: planChanged ? previousPlan : undefined,
      planChanged,
      endedEarly,
    };
    cycles.push(cycle);
    previous = cycle;
  });
  return cycles.reverse();
}

/** The usage provider behind a limit driver; null when usage totals do not cover it. */
export function usageProviderOfDriver(driver: string): UsageProviderKind | null {
  switch (driver) {
    case "claudeAgent":
      return "claude";
    case "codex":
    case "grok":
    case "cursor":
    case "opencode":
    case "antigravity":
    case "pi":
    case "muse":
      return driver;
    default:
      return null;
  }
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function localDayAndHour(ms: number, timeZone: string): { day: string; hour: number } {
  let formatter = dayFormatters.get(timeZone);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
      });
    }
    dayFormatters.set(timeZone, formatter);
  }
  const parts = new Map(formatter.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    day: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
    hour: Number(parts.get("hour")),
  };
}

/**
 * Tokens and API-equivalent cost of one provider over a cycle, in whole days: each day counts
 * for the cycle holding its midday. Null when the provider has no usage totals, the cycle is
 * shorter than a day (a 5-hour window) or the cycle starts before the totals do.
 */
export function usageForCycle(
  cycle: UsageCycle,
  provider: UsageProviderKind | null,
  daily: readonly DailyTotals[],
  coverage: { readonly sinceDay: string; readonly timeZone: string },
): CycleUsage | null {
  if (provider === null) return null;
  if (cycle.windowKind === "session" || cycle.endMs - cycle.startMs < DAY_MS) return null;
  const start = localDayAndHour(cycle.startMs, coverage.timeZone);
  if (start.day < coverage.sinceDay) return null;
  const end = localDayAndHour(cycle.endMs, coverage.timeZone);
  let totalTokens = 0;
  let costUsd = 0;
  for (const day of daily) {
    const afterStart = day.day > start.day || (day.day === start.day && start.hour < MIDDAY_HOUR);
    const beforeEnd =
      cycle.current || day.day < end.day || (day.day === end.day && end.hour >= MIDDAY_HOUR);
    if (!afterStart || !beforeEnd) continue;
    const share = day.byProvider.get(provider);
    if (share === undefined) continue;
    totalTokens += share.totalTokens;
    costUsd += share.costUsd;
  }
  return { totalTokens, costUsd };
}
