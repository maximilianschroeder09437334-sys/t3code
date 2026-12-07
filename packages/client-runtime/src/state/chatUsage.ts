import type {
  ChatUsage,
  ChatUsageInput,
  ChatUsageTotals,
  EnvironmentId,
  UsageSummaryInput,
} from "@t3tools/contracts";
import type { UsageBudgetScope } from "@t3tools/shared/usageBudget";
import { Atom } from "effect/reactivity";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mFallback, msg, part, plural, type M } from "gt-i18n";

import type { createServerEnvironmentAtoms } from "./server.ts";

export const CHAT_USAGE_PREVIEW_ROWS = 8;
const CHAT_USAGE_THREAD_LIMIT = 50;

export interface ChatUsageRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly totals: ChatUsageTotals;
  /** The chat was deleted. */
  readonly deleted: boolean;
  /** Usage beyond the main agent that no chat's totals include. */
  readonly other: boolean;
  /** What a budget on this row is keyed by; null for the usage no chat includes. */
  readonly budget: {
    readonly environmentId: EnvironmentId;
    readonly scope: UsageBudgetScope;
    readonly id: string;
  } | null;
}

const OTHER_USAGE_TITLE = "Other (compaction, subagents)";

export interface EnvironmentChatUsage {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly usage: ChatUsage;
}

export interface ChatUsageEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/** The period matches the page's: its hour window, else local midnight of its first day up to local midnight after its last day. */
export function chatUsageInput(window: UsageSummaryInput): ChatUsageInput {
  // @effect-diagnostics-next-line globalDate:off
  const dayAfterLast = new Date(`${window.untilDay}T00:00:00`);
  dayAfterLast.setDate(dayAfterLast.getDate() + 1);
  return {
    // @effect-diagnostics-next-line globalDate:off
    sinceTime: window.sinceTime ?? new Date(`${window.sinceDay}T00:00:00`).toISOString(),
    untilTime: window.untilTime ?? dayAfterLast.toISOString(),
    threadLimit: CHAT_USAGE_THREAD_LIMIT,
  };
}

/** Merges environments into one list, largest first; names the environment only when several report. */
export function chatUsageRows(
  parts: readonly EnvironmentChatUsage[],
  by: "chat" | "project",
  resolve: M = mFallback,
): readonly ChatUsageRow[] {
  const multiple = parts.length > 1;
  const rows = parts.flatMap(({ environmentId, label, usage }): ChatUsageRow[] => {
    const environmentDetail = multiple ? [label] : [];
    if (by === "project") {
      return usage.projects.map((project) => ({
        key: `${environmentId}:${project.projectId}`,
        title: project.title || resolve(msg("Untitled project")),
        detail: [
          resolve(
            msg`${plural(
              { count: project.threads },
              {
                one: part`${{ count: project.threads }} chat`,
                other: part`${{ count: project.threads }} chats`,
              },
            )}`,
          ),
          ...environmentDetail,
        ].join(" · "),
        totals: project.totals,
        deleted: false,
        other: false,
        budget: { environmentId, scope: "project", id: project.projectId },
      }));
    }
    const projectTitles = new Map(
      usage.projects.map((project) => [project.projectId, project.title]),
    );
    return usage.threads.map((thread) => ({
      key: `${environmentId}:${thread.threadId}`,
      title: thread.title || resolve(msg("Untitled chat")),
      detail: [projectTitles.get(thread.projectId) ?? "", ...environmentDetail]
        .filter((part) => part !== "")
        .join(" · "),
      totals: thread.totals,
      deleted: thread.deleted === true,
      other: false,
      budget: { environmentId, scope: "thread", id: thread.threadId },
    }));
  });
  const otherRows = parts.flatMap(({ environmentId, label, usage }): ChatUsageRow[] =>
    usage.other === undefined
      ? []
      : [
          {
            key: `${environmentId}:other`,
            title: OTHER_USAGE_TITLE,
            detail: multiple ? label : "",
            totals: {
              inputTokens: usage.other.inputTokens,
              cachedInputTokens: 0,
              outputTokens: usage.other.outputTokens,
              totalTokens: usage.other.totalTokens,
              turns: 0,
              unreportedTurns: 0,
            },
            deleted: false,
            other: true,
            budget: null,
          },
        ],
  );
  rows.push(...otherRows);
  // Hermes lacks toSorted.
  return [...rows].sort((a, b) => b.totals.totalTokens - a.totals.totalTokens);
}

/** Says how many chats the per-chat list leaves out; the server caps it. */
export function chatUsageHint(
  parts: readonly EnvironmentChatUsage[],
  resolve: M = mFallback,
): string | null {
  const total = parts.reduce((sum, { usage }) => sum + usage.threadCount, 0);
  const shown = parts.reduce((sum, { usage }) => sum + usage.threads.length, 0);
  return total > shown
    ? resolve(msg`Showing top ${{ shown }} of ${{ total }} chats by tokens.`)
    : null;
}

/** Per-environment chat usage for one period; the key is the JSON of `{ environments, input }`. */
export function createChatUsageAtom(
  server: Pick<ReturnType<typeof createServerEnvironmentAtoms>, "chatUsage">,
) {
  return Atom.family((key: string) =>
    Atom.make((get) => {
      const { environments, input } = JSON.parse(key) as {
        environments: readonly ChatUsageEnvironment[];
        input: ChatUsageInput;
      };
      const parts: EnvironmentChatUsage[] = [];
      let waiting = false;
      let failed = false;
      for (const { environmentId, label } of environments) {
        const result = get(server.chatUsage({ environmentId, input }));
        waiting ||= result.waiting;
        failed ||= result._tag === "Failure";
        const usage = AsyncResult.getOrElse(result, () => null);
        if (usage !== null) parts.push({ environmentId, label, usage });
      }
      return { parts, waiting, failed };
    }),
  );
}

export function chatUsageKey(
  environments: readonly ChatUsageEnvironment[],
  window: UsageSummaryInput,
): string {
  return JSON.stringify({
    environments: environments.map(({ environmentId, label }) => ({ environmentId, label })),
    input: chatUsageInput(window),
  });
}
