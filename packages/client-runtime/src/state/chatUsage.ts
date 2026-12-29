import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ChatUsage, ChatUsageInput, ChatUsageTotals } from "@t3tools/contracts/chatUsage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import type { UsageBudgetScope } from "@t3tools/shared/usageBudget";
import { mSource, msg, part, plural, type M } from "gt-i18n";
import type { createServerEnvironmentAtoms } from "./server.ts";

export const CHAT_USAGE_PREVIEW_ROWS = 8;
const CHAT_USAGE_THREAD_LIMIT = 50;

export interface ChatUsageRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly totals: ChatUsageTotals;
  /** Fraction of the period's priced cost, across every environment; null when this row is unpriced. */
  readonly share: number | null;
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
  // oxlint-disable-next-line effecttsgo/global-date -- wall-clock Date for display, comparison or a fixed instant
  const dayAfterLast = new Date(`${window.untilDay}T00:00:00`);
  dayAfterLast.setDate(dayAfterLast.getDate() + 1);
  return {
    // oxlint-disable-next-line effecttsgo/global-date -- wall-clock Date for display, comparison or a fixed instant
    sinceTime: window.sinceTime ?? new Date(`${window.sinceDay}T00:00:00`).toISOString(),
    untilTime: window.untilTime ?? dayAfterLast.toISOString(),
    threadLimit: CHAT_USAGE_THREAD_LIMIT,
  };
}

/** Merges environments into one list, largest first; names the environment only when several report. */
export function chatUsageRows(
  parts: readonly EnvironmentChatUsage[],
  by: "chat" | "project",
  resolve: M = mSource,
): readonly ChatUsageRow[] {
  const multiple = parts.length > 1;
  // Projects list every chat, unlike the capped threads, so they sum to the period's cost.
  const totalCostUsd = parts.reduce(
    (sum, { usage }) =>
      usage.projects.reduce((inner, project) => inner + (project.totals.costUsd ?? 0), sum),
    0,
  );
  const shareOf = (totals: ChatUsageTotals) =>
    totals.costUsd === undefined || totalCostUsd <= 0 ? null : totals.costUsd / totalCostUsd;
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
        share: shareOf(project.totals),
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
      share: shareOf(thread.totals),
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
            share: null,
            deleted: false,
            other: true,
            budget: null,
          },
        ],
  );
  rows.push(...otherRows);
  // Hermes lacks toSorted.
  return [...rows].sort(
    (a, b) =>
      (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) ||
      b.totals.totalTokens - a.totals.totalTokens,
  );
}

/** Says how many chats the per-chat list leaves out; the server caps it. */
export function chatUsageHint(
  parts: readonly EnvironmentChatUsage[],
  resolve: M = mSource,
): string | null {
  const total = parts.reduce((sum, { usage }) => sum + usage.threadCount, 0);
  const shown = parts.reduce((sum, { usage }) => sum + usage.threads.length, 0);
  if (total <= shown) return null;
  // Servers that price chats rank them by cost; older ones by tokens.
  return parts.some(({ usage }) =>
    usage.threads.some((thread) => thread.totals.costUsd !== undefined),
  )
    ? resolve(msg`Showing top ${{ shown }} of ${{ total }} chats by cost.`)
    : resolve(msg`Showing top ${{ shown }} of ${{ total }} chats by tokens.`);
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
