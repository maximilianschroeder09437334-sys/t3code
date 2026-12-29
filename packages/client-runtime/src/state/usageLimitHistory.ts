import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  UsageLimitHistory,
  UsageLimitHistoryEntry,
  UsageLimitHistoryInput,
} from "@t3tools/contracts/usageLimitHistory";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import { deriveUsageCycles, type UsageCycle } from "@t3tools/shared/usageCycles";
import { isModelWeeklyWindow, remainingPercent } from "@t3tools/shared/usageLimits";
import { chatUsageInput } from "./chatUsage.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";

export const USAGE_LIMIT_HISTORY_PREVIEW_ROWS = 6;
const USAGE_LIMIT_HISTORY_LIMIT = 500;

export interface UsageLimitHistoryEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export interface EnvironmentUsageLimitHistory extends UsageLimitHistoryEnvironment {
  readonly history: UsageLimitHistory;
}

/** A recorded reading with the balance it left, the figure clients show. */
export interface UsageLimitHistoryRow extends UsageLimitHistoryEntry {
  readonly leftPercent: number;
}

export interface UsageLimitHistoryGroup {
  readonly key: string;
  readonly title: string;
  /** Newest first. */
  readonly entries: readonly UsageLimitHistoryRow[];
}

/** The period is the page's, like the chat usage list. */
function usageLimitHistoryInput(window: UsageSummaryInput): UsageLimitHistoryInput {
  const { sinceTime, untilTime } = chatUsageInput(window);
  return { sinceTime, untilTime, limit: USAGE_LIMIT_HISTORY_LIMIT };
}

/** One group per account window, the most recently changed first; names the environment only when several report. */
export function usageLimitHistoryGroups(
  parts: readonly EnvironmentUsageLimitHistory[],
  /** False leaves out 5-hour windows while no 5-hour limit is running. */
  showFiveHour = true,
): readonly UsageLimitHistoryGroup[] {
  const multiple = parts.length > 1;
  const groups = new Map<string, { title: string; entries: UsageLimitHistoryRow[] }>();
  for (const { environmentId, label, history } of parts) {
    for (const entry of history.entries) {
      if (entry.windowKind === "session" && !showFiveHour) continue;
      const key = `${environmentId}:${entry.provider}:${entry.accountId}:${entry.windowId}`;
      const group = groups.get(key) ?? {
        title: [
          entry.accountLabel ?? entry.provider,
          entry.windowLabel,
          ...(multiple ? [label] : []),
        ]
          .filter((part) => part !== "")
          .join(" · "),
        entries: [],
      };
      groups.set(key, group);
      group.entries.push({ ...entry, leftPercent: remainingPercent(entry) });
    }
  }
  return [...groups.entries()]
    .map(([key, group]) => ({
      key,
      title: group.title,
      entries: [...group.entries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)),
    }))
    .sort((a, b) => b.entries[0]!.recordedAt.localeCompare(a.entries[0]!.recordedAt));
}

/** Per-environment limit history for one period; the key is the JSON of `{ environments, input }`. */
export function createUsageLimitHistoryAtom(
  server: Pick<ReturnType<typeof createServerEnvironmentAtoms>, "usageLimitHistory">,
) {
  return Atom.family((key: string) =>
    Atom.make((get) => {
      const { environments, input } = JSON.parse(key) as {
        environments: readonly UsageLimitHistoryEnvironment[];
        input: UsageLimitHistoryInput;
      };
      const parts: EnvironmentUsageLimitHistory[] = [];
      let waiting = false;
      let failed = false;
      for (const { environmentId, label } of environments) {
        const result = get(server.usageLimitHistory({ environmentId, input }));
        waiting ||= result.waiting;
        failed ||= result._tag === "Failure";
        const history = AsyncResult.getOrElse(result, () => null);
        if (history !== null) parts.push({ environmentId, label, history });
      }
      return { parts, waiting, failed };
    }),
  );
}

export function usageLimitHistoryKey(
  environments: readonly UsageLimitHistoryEnvironment[],
  window: UsageSummaryInput,
): string {
  return JSON.stringify({
    environments: environments.map(({ environmentId, label }) => ({ environmentId, label })),
    input: usageLimitHistoryInput(window),
  });
}

/**
 * Cycles need the whole retained history, not the page's period. The cap is per account window
 * so a busy session window cannot push the older weekly cycles out (a weekly window records at
 * most ~100 rows a cycle). Servers without `limitPerWindow` fall back to the total cap.
 */
const USAGE_CYCLE_HISTORY_LIMIT_PER_WINDOW = 2000;
const USAGE_CYCLE_HISTORY_LIMIT = 20_000;

export type UsageCycleKind = "weekly" | "session" | "other";

interface UsageCycleGroup {
  readonly key: string;
  readonly title: string;
  readonly provider: string;
  readonly kind: UsageCycleKind;
  /**
   * The only account of its provider in view. Daily totals are per provider, so with several
   * accounts, environments or a model-specific allowance they cannot be attributed to one cycle.
   */
  readonly ownsProviderTotals: boolean;
  /** Newest first. */
  readonly cycles: readonly UsageCycle[];
}

function usageCycleKind(windowKind: UsageLimitHistoryEntry["windowKind"]): UsageCycleKind {
  return windowKind === "weekly" || windowKind === "session" ? windowKind : "other";
}

/** Per-environment history for cycles; read it with the same atom as the limit history. */
export function usageCycleHistoryKey(
  environments: readonly UsageLimitHistoryEnvironment[],
): string {
  return JSON.stringify({
    environments: environments.map(({ environmentId, label }) => ({ environmentId, label })),
    input: {
      limit: USAGE_CYCLE_HISTORY_LIMIT,
      limitPerWindow: USAGE_CYCLE_HISTORY_LIMIT_PER_WINDOW,
    } satisfies UsageLimitHistoryInput,
  });
}

/** One group per account window with its cycles, the most recently changed first. */
export function usageCycleGroups(
  parts: readonly EnvironmentUsageLimitHistory[],
  nowMs: number,
): readonly UsageCycleGroup[] {
  const groups = usageLimitHistoryGroups(parts);
  const accountsByProvider = new Map<string, Set<string>>();
  for (const group of groups) {
    const first = group.entries[0]!;
    // The group key is environment:provider:account:window; drop the window.
    const account = group.key.slice(0, group.key.length - first.windowId.length - 1);
    const accounts = accountsByProvider.get(first.provider) ?? new Set<string>();
    accounts.add(account);
    accountsByProvider.set(first.provider, accounts);
  }
  return groups.map((group) => {
    const first = group.entries[0]!;
    return {
      key: group.key,
      title: group.title,
      provider: first.provider,
      kind: usageCycleKind(first.windowKind),
      ownsProviderTotals:
        accountsByProvider.get(first.provider)?.size === 1 &&
        !(
          first.provider === "claudeAgent" &&
          isModelWeeklyWindow({
            id: first.windowId,
            kind: first.windowKind,
            label: first.windowLabel,
          })
        ),
      cycles: deriveUsageCycles(group.entries, nowMs),
    };
  });
}
