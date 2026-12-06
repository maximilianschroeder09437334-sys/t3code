import {
  type ChatUsage as ChatUsageResult,
  type ChatUsageReadError,
  type ServerProvider,
  type UsageBudgetStatus,
  type UsageBudgetStatuses,
  type UsageBudgetStatusInput,
  UsageBudgetReadError,
} from "@t3tools/contracts";
import { ProviderDriverKind } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { budgetStatus, usageBudgetKey } from "@t3tools/shared/usageBudget";
import {
  currentWindowStart,
  detectPlan,
  type EstimateProvider,
  ESTIMATE_PROVIDERS,
  mainLimitWindow,
  resolvePlan,
} from "@t3tools/shared/usageEstimate";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ChatUsage from "./ChatUsage.ts";
import { buildThreadGraph, type ThreadGraph, type ThreadLink } from "./UsageBudgetChain.ts";
import * as UsageService from "./UsageService.ts";

const CACHE_TTL_MS = 60_000;
const WEEK_MS = 7 * 24 * 3_600_000;

const DRIVER_KIND = {
  claude: ProviderDriverKind.make("claudeAgent"),
  codex: ProviderDriverKind.make("codex"),
} as const satisfies Record<EstimateProvider, ProviderDriverKind>;

export class UsageBudgetService extends Context.Service<
  UsageBudgetService,
  {
    readonly status: (
      input: UsageBudgetStatusInput,
    ) => Effect.Effect<UsageBudgetStatuses, UsageBudgetReadError>;
  }
>()("t3/usage/UsageBudgetService") {}

interface ProviderWeekly {
  /** API-priced USD that fills 100% of the weekly limit. */
  readonly usdPerWindow: number;
  /** Start of the weekly window now open; a week back when the provider did not report a reset. */
  readonly windowStartMs: number;
  readonly resetsAt: string | undefined;
}

/**
 * Weekly limit per provider from the live reading's plan and reset time. The size of the limit is
 * the public plan figure: the server has no account-calibrated rate, so shares are estimates.
 */
export function weeklyLimits(
  providers: ReadonlyArray<ServerProvider>,
  nowMs: number,
): ReadonlyMap<EstimateProvider, ProviderWeekly> {
  const limits = new Map<EstimateProvider, ProviderWeekly>();
  for (const provider of ESTIMATE_PROVIDERS) {
    const entries = providers.filter(
      (entry) => entry.driver === DRIVER_KIND[provider] && entry.enabled,
    );
    const live = entries.find(
      (entry) =>
        entry.usageLimits !== undefined &&
        mainLimitWindow(entry.usageLimits.windows, "weekly") !== undefined,
    );
    const entry = live ?? entries[0];
    if (entry === undefined) continue;
    const plan = resolvePlan(provider, undefined, detectPlan(provider, entry.auth)).plan;
    if (plan.weeklyUsd === null) continue;
    const window =
      live?.usageLimits === undefined
        ? undefined
        : mainLimitWindow(live.usageLimits.windows, "weekly");
    const start = window === undefined ? null : currentWindowStart(window, "weekly", nowMs);
    limits.set(provider, {
      usdPerWindow: plan.weeklyUsd,
      windowStartMs: start ?? nowMs - WEEK_MS,
      resetsAt: start === null ? undefined : window?.resetsAt,
    });
  }
  return limits;
}

interface Measured {
  readonly byProvider: ReadonlyArray<{ readonly provider: string; readonly usedPercent: number }>;
  readonly threadCount: number;
  readonly windowResetAt: string | undefined;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chatUsage = yield* ChatUsage.ChatUsage;
  const usage = yield* UsageService.UsageService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;

  const readLinks = sql<{
    readonly thread_id: string;
    readonly project_id: string;
    readonly created_at: string;
    readonly superseded_by: string | null;
    readonly succeeds: string | null;
    readonly delegated_by: string | null;
  }>`
    SELECT thread_id, project_id, created_at,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.supersededBy.threadId') END AS superseded_by,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.succeeds.threadId') END AS succeeds,
      CASE WHEN json_valid(payload_json) THEN COALESCE(
        json_extract(payload_json, '$.ownership.ownerThreadId'),
        CASE WHEN json_extract(payload_json, '$.lineage.relationshipToParent') = 'subagent'
          THEN json_extract(payload_json, '$.lineage.parentThreadId') END
      ) END AS delegated_by
    FROM orchestration_v2_projection_threads
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) =>
      rows.map((row): ThreadLink => ({
        threadId: row.thread_id,
        projectId: row.project_id,
        createdAt: row.created_at,
        supersededBy: row.superseded_by,
        succeeds: row.succeeds,
        delegatedBy: row.delegated_by,
      })),
    ),
  );

  /** Share of each provider's weekly limit these threads used: all time, or since that provider's window opened. */
  const measure = Effect.fn("UsageBudgetService.measure")(function* (
    threadIds: ReadonlyArray<string>,
    limits: ReadonlyMap<EstimateProvider, ProviderWeekly>,
    windowed: boolean,
  ) {
    const reads = new Map<number | null, ChatUsageResult>();
    const byProvider: Array<{ provider: string; usedPercent: number }> = [];
    let windowResetAt: string | undefined;
    for (const [provider, limit] of limits) {
      const since = windowed ? limit.windowStartMs : null;
      let read = reads.get(since);
      if (read === undefined) {
        read = yield* chatUsage.read({
          threadIds,
          ...(since === null ? {} : { sinceTime: DateTime.formatIso(DateTime.makeUnsafe(since)) }),
        });
        reads.set(since, read);
      }
      const driver = DRIVER_KIND[provider];
      const costUsd = yield* usage.estimateCostUsd(
        read.models
          .filter((row) => row.provider === driver)
          .map((row) => ({
            model: row.model,
            inputTokens: row.totals.inputTokens,
            cachedInputTokens: row.totals.cachedInputTokens,
            outputTokens: row.totals.outputTokens,
          })),
      );
      byProvider.push({ provider, usedPercent: round2((costUsd / limit.usdPerWindow) * 100) });
    }
    byProvider.sort((a, b) => b.usedPercent - a.usedPercent);
    const lead = byProvider[0];
    if (windowed && lead !== undefined)
      windowResetAt = limits.get(lead.provider as EstimateProvider)?.resetsAt;
    return { byProvider, threadCount: threadIds.length, windowResetAt } satisfies Measured;
  });

  const cache = new Map<string, { readonly at: number; readonly value: Measured }>();
  const cached = Effect.fn("UsageBudgetService.cached")(function* (
    key: string,
    compute: Effect.Effect<Measured, ChatUsageReadError>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const hit = cache.get(key);
    if (hit !== undefined && now - hit.at < CACHE_TTL_MS) return hit.value;
    const value = yield* compute;
    cache.set(key, { at: now, value });
    if (cache.size > 1_000) cache.delete(cache.keys().next().value!);
    return value;
  });

  const toStatus = (
    key: string,
    scope: "thread" | "project",
    id: string,
    limitPercent: number | undefined,
    measured: Measured,
  ): UsageBudgetStatus => {
    const lead = measured.byProvider[0];
    const level =
      limitPercent === undefined || lead === undefined
        ? undefined
        : budgetStatus(lead.usedPercent, limitPercent).level;
    return {
      key,
      scope,
      id,
      ...(limitPercent === undefined ? {} : { limitPercent }),
      usedPercent: lead?.usedPercent ?? null,
      ...(level === undefined ? {} : { level }),
      ...(lead === undefined ? {} : { provider: lead.provider }),
      byProvider: measured.byProvider,
      ...(measured.windowResetAt === undefined ? {} : { windowResetAt: measured.windowResetAt }),
      threadCount: measured.threadCount,
    };
  };

  const status = Effect.fn("UsageBudgetService.status")(
    function* (input: UsageBudgetStatusInput) {
      const now = yield* Clock.currentTimeMillis;
      const [links, providers, current] = yield* Effect.all([
        readLinks,
        registry.getProviders,
        settings.getSettings,
      ]);
      const graph: ThreadGraph = buildThreadGraph(links);
      const limits = weeklyLimits(providers, now);
      // The cache key carries the minute's limits, so a changed plan or window is picked up within one TTL.
      const stamp = [...limits]
        .map(([provider, limit]) => `${provider}:${limit.windowStartMs}`)
        .join(",");

      const chainStatus = Effect.fn("UsageBudgetService.chainStatus")(function* (
        rootId: string,
        limitPercent: number | undefined,
      ) {
        const root = graph.rootOf(rootId) ?? rootId;
        const threadIds = graph.budgetThreadIds(rootId);
        const measured = yield* cached(
          `thread:${root}:${stamp}`,
          measure(threadIds, limits, false),
        );
        return toStatus(usageBudgetKey("thread", root), "thread", root, limitPercent, measured);
      });
      const projectStatus = Effect.fn("UsageBudgetService.projectStatus")(function* (
        projectId: string,
        limitPercent: number | undefined,
      ) {
        const threadIds = links
          .filter((link) => link.projectId === projectId)
          .map((l) => l.threadId);
        const measured = yield* cached(
          `project:${projectId}:${stamp}`,
          measure(threadIds, limits, true),
        );
        return toStatus(
          usageBudgetKey("project", projectId),
          "project",
          projectId,
          limitPercent,
          measured,
        );
      });

      const budgets: UsageBudgetStatus[] = [];
      for (const [key, budget] of Object.entries(current.usageBudgets)) {
        const separator = key.indexOf(":");
        const scope = key.slice(0, separator);
        const id = key.slice(separator + 1);
        if (scope === "thread") budgets.push(yield* chainStatus(id, budget.limitPercent));
        else if (scope === "project") budgets.push(yield* projectStatus(id, budget.limitPercent));
      }

      let thread: UsageBudgetStatus | undefined;
      if (input.threadId !== undefined) {
        const root = graph.rootOf(input.threadId) ?? input.threadId;
        const stored = current.usageBudgets[usageBudgetKey("thread", root)];
        thread = yield* chainStatus(root, stored?.limitPercent);
      }
      const project =
        input.projectId === undefined
          ? undefined
          : yield* projectStatus(
              input.projectId,
              current.usageBudgets[usageBudgetKey("project", input.projectId)]?.limitPercent,
            );
      return {
        budgets,
        ...(thread === undefined ? {} : { thread }),
        ...(project === undefined ? {} : { project }),
      } satisfies UsageBudgetStatuses;
    },
    Effect.mapError((cause) => new UsageBudgetReadError({ cause })),
  );

  return UsageBudgetService.of({ status });
});

export const layer = Layer.effect(UsageBudgetService, make);
