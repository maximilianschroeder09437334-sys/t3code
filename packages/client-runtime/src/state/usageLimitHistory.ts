import type {
  EnvironmentId,
  UsageLimitHistory,
  UsageLimitHistoryEntry,
  UsageLimitHistoryInput,
  UsageSummaryInput,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as AsyncResult from "effect/reactivity/AsyncResult";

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

export interface UsageLimitHistoryGroup {
  readonly key: string;
  readonly title: string;
  /** Newest first. */
  readonly entries: readonly UsageLimitHistoryEntry[];
}

/** The period is the page's, like the chat usage list. */
function usageLimitHistoryInput(window: UsageSummaryInput): UsageLimitHistoryInput {
  const { sinceTime, untilTime } = chatUsageInput(window);
  return { sinceTime, untilTime, limit: USAGE_LIMIT_HISTORY_LIMIT };
}

/** One group per account window, the most recently changed first; names the environment only when several report. */
export function usageLimitHistoryGroups(
  parts: readonly EnvironmentUsageLimitHistory[],
): readonly UsageLimitHistoryGroup[] {
  const multiple = parts.length > 1;
  const groups = new Map<string, { title: string; entries: UsageLimitHistoryEntry[] }>();
  for (const { environmentId, label, history } of parts) {
    for (const entry of history.entries) {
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
      group.entries.push(entry);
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
