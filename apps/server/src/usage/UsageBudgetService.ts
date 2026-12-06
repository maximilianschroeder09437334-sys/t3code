import {
  type ChatUsage as ChatUsageResult,
  type ChatUsageReadError,
  type ServerProvider,
  type UsageBudgetStatus,
  type UsageBudgetStatuses,
  type UsageBudgetStatusInput,
  type UsageSummary,
  EnvironmentId,
  ProviderDriverKind,
  UsageBudgetReadError,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { budgetStatus, usageBudgetKey } from "@t3tools/shared/usageBudget";
import {
  currentWindowStart,
  type EstimateProvider,
  ESTIMATE_PROVIDERS,
  mainLimitWindow,
  type ProviderLimitEstimate,
} from "@t3tools/shared/usageEstimate";
import {
  calibrationWindows,
  estimateLimits,
  ledgerFromFirstSeen,
  type EnvironmentUsageStatus,
} from "@t3tools/shared/usageLimitCalibration";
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
const LOCAL_ENVIRONMENT = EnvironmentId.make("local");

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
  /** calibrated: sized from the provider's own used% reading, as the Usage page does; plan: the public plan figure. */
  readonly estimate: "calibrated" | "plan";
  /** Start of the weekly window now open; a week back when the provider did not report a reset. */
  readonly windowStartMs: number;
  readonly resetsAt: string | undefined;
}

type PlanSettings = { readonly [P in EstimateProvider]?: string | undefined };

/**
 * Each provider's limit estimate computed with the Usage page's own functions, over this server
 * as the one environment. It sees the account since the server first recorded its limits, and
 * calibrates only when that history and the cost scan settle; otherwise the plan figure stands.
 */
export function estimateServerLimits(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly planSettings: PlanSettings;
  readonly windows: ReturnType<typeof calibrationWindows>;
  readonly daily: UsageSummary | null;
  readonly hourly: UsageSummary | null;
  readonly firstSeenMs: (server: ServerProvider) => number | undefined;
  readonly nowMs: number;
}): ReadonlyArray<ProviderLimitEstimate> {
  const status = (summary: UsageSummary | null): ReadonlyArray<EnvironmentUsageStatus> => [
    {
      environmentId: LOCAL_ENVIRONMENT,
      label: "This server",
      isPending: false,
      canReadDiagnostics: true,
      error: summary === null ? "Usage could not be read." : null,
      summary,
    },
  ];
  return estimateLimits({
    providers: ESTIMATE_PROVIDERS,
    environments: [{ environmentId: LOCAL_ENVIRONMENT, providers: input.providers }],
    selectedEnvironmentIds: null,
    daily: { window: input.windows.daily, statuses: status(input.daily) },
    hourly: { window: input.windows.hourly, statuses: status(input.hourly) },
    planSettings: input.planSettings,
    // The server keeps no remembered figures: an uncalibrated week is sized by the plan.
    remembered: {},
    accounts: ledgerFromFirstSeen(LOCAL_ENVIRONMENT, input.providers, input.firstSeenMs),
    nowMs: input.nowMs,
  });
}

/** Weekly limit per provider from the estimates and the live reading's reset time. */
export function weeklyLimits(
  providers: ReadonlyArray<ServerProvider>,
  nowMs: number,
  estimates: ReadonlyArray<ProviderLimitEstimate>,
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
    if ((live ?? entries[0]) === undefined) continue;
    const rate = estimates.find((estimate) => estimate.provider === provider)?.rates.weekly;
    if (rate?.usdPerWindow === null || rate?.usdPerWindow === undefined) continue;
    const window =
      live?.usageLimits === undefined
        ? undefined
        : mainLimitWindow(live.usageLimits.windows, "weekly");
    const start = window === undefined ? null : currentWindowStart(window, "weekly", nowMs);
    limits.set(provider, {
      usdPerWindow: rate.usdPerWindow,
      estimate: rate.basis === "calibrated" ? "calibrated" : "plan",
      windowStartMs: start ?? nowMs - WEEK_MS,
      resetsAt: start === null ? undefined : window?.resetsAt,
    });
  }
  return limits;
}

interface Measured {
  readonly byProvider: ReadonlyArray<{
    readonly provider: string;
    readonly usedPercent: number;
    readonly estimate: "calibrated" | "plan";
  }>;
  readonly threadCount: number;
  readonly windowResetAt: string | undefined;
}

/** One scan of threads, plan and limits, shared by every status for a minute. */
interface World {
  readonly at: number;
  readonly planKey: string;
  readonly links: ReadonlyArray<ThreadLink>;
  readonly graph: ThreadGraph;
  readonly limits: ReadonlyMap<EstimateProvider, ProviderWeekly>;
  readonly measured: Map<string, Measured>;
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

  /** Since when the limit history has seen each account, keyed like the history records it. */
  const readFirstSeen = sql<{
    readonly provider: string;
    readonly account_id: string;
    readonly account_label: string | null;
    readonly since: string;
  }>`
    SELECT provider, account_id, account_label, MIN(recorded_at) AS since
    FROM usage_limit_history GROUP BY provider, account_id, account_label
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map(
      (rows) =>
        new Map(
          rows.map((row) => [
            `${row.provider}|${row.account_id}|${row.account_label ?? ""}`,
            Date.parse(row.since),
          ]),
        ),
    ),
    Effect.orElseSucceed(() => new Map<string, number>()),
  );

  const readSummary = (
    window: Parameters<UsageService.UsageService["Service"]["readSummary"]>[0],
  ) =>
    Effect.suspend(() => usage.readSummary(window)).pipe(
      Effect.catchCause(() => Effect.succeed(null)),
    );

  /** Share of each provider's weekly limit these threads used: all time, or since that provider's window opened. */
  const measure = Effect.fn("UsageBudgetService.measure")(function* (
    threadIds: ReadonlyArray<string>,
    limits: ReadonlyMap<EstimateProvider, ProviderWeekly>,
    windowed: boolean,
  ) {
    const reads = new Map<number | null, ChatUsageResult>();
    const byProvider: Array<Measured["byProvider"][number]> = [];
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
      byProvider.push({
        provider,
        usedPercent: round2((costUsd / limit.usdPerWindow) * 100),
        estimate: limit.estimate,
      });
    }
    byProvider.sort((a, b) => b.usedPercent - a.usedPercent);
    const lead = byProvider[0];
    if (windowed && lead !== undefined)
      windowResetAt = limits.get(lead.provider as EstimateProvider)?.resetsAt;
    return { byProvider, threadCount: threadIds.length, windowResetAt } satisfies Measured;
  });

  let world: World | undefined;
  const readWorld = Effect.fn("UsageBudgetService.readWorld")(function* (
    now: number,
    planSettings: PlanSettings,
  ) {
    const planKey = `${planSettings.claude ?? ""}|${planSettings.codex ?? ""}`;
    if (world !== undefined && world.planKey === planKey && now - world.at < CACHE_TTL_MS) {
      return world;
    }
    const [links, providers, firstSeen] = yield* Effect.all([
      readLinks,
      registry.getProviders,
      readFirstSeen,
    ]);
    const windows = calibrationWindows(DateTime.toDateUtc(DateTime.makeUnsafe(now)));
    const [daily, hourly] = yield* Effect.all(
      [readSummary(windows.daily), readSummary(windows.hourly)],
      { concurrency: 2 },
    );
    const estimates = estimateServerLimits({
      providers,
      planSettings,
      windows,
      daily,
      hourly,
      firstSeenMs: (server) =>
        firstSeen.get(
          `${server.driver}|${server.instanceId}|${server.auth.email ?? server.displayName}`,
        ),
      nowMs: now,
    });
    world = {
      at: now,
      planKey,
      links,
      graph: buildThreadGraph(links),
      limits: weeklyLimits(providers, now, estimates),
      measured: new Map(),
    };
    return world;
  });

  const cached = Effect.fn("UsageBudgetService.cached")(function* (
    current: World,
    key: string,
    compute: Effect.Effect<Measured, ChatUsageReadError>,
  ) {
    const hit = current.measured.get(key);
    if (hit !== undefined) return hit;
    const value = yield* compute;
    current.measured.set(key, value);
    if (current.measured.size > 1_000)
      current.measured.delete(current.measured.keys().next().value!);
    return value;
  });

  const toStatus = (
    key: string,
    scope: "thread" | "project",
    id: string,
    limitPercent: number | undefined,
    measured: Measured,
    extra: Pick<UsageBudgetStatus, "headThreadId" | "storedKeys"> = {},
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
      ...extra,
      ...(limitPercent === undefined ? {} : { limitPercent }),
      usedPercent: lead?.usedPercent ?? null,
      ...(level === undefined ? {} : { level }),
      ...(lead === undefined ? {} : { provider: lead.provider, estimate: lead.estimate }),
      byProvider: measured.byProvider.map(({ provider, usedPercent }) => ({
        provider,
        usedPercent,
      })),
      ...(measured.windowResetAt === undefined ? {} : { windowResetAt: measured.windowResetAt }),
      threadCount: measured.threadCount,
    };
  };

  const status = Effect.fn("UsageBudgetService.status")(
    function* (input: UsageBudgetStatusInput) {
      const now = yield* Clock.currentTimeMillis;
      const { usageBudgets, usageEstimatePlans } = yield* settings.getSettings;
      const current = yield* readWorld(now, {
        claude: usageEstimatePlans.claude,
        codex: usageEstimatePlans.codex,
      });
      const { links, graph, limits } = current;

      /** A chain's budget: its root's, else the one saved under the member edited last. */
      const chainBudget = (rootId: string) => {
        const members = new Set(graph.chainOf(rootId).map((id) => usageBudgetKey("thread", id)));
        const storedKeys = Object.keys(usageBudgets).filter((key) => members.has(key));
        const holder =
          usageBudgets[usageBudgetKey("thread", rootId)] ?? usageBudgets[storedKeys.at(-1) ?? ""];
        return { limitPercent: holder?.limitPercent, storedKeys };
      };
      const chainStatus = Effect.fn("UsageBudgetService.chainStatus")(function* (rootId: string) {
        const root = graph.rootOf(rootId) ?? rootId;
        const measured = yield* cached(
          current,
          `thread:${root}`,
          measure(graph.budgetThreadIds(rootId), limits, false),
        );
        const { limitPercent, storedKeys } = chainBudget(root);
        const head = graph.headOf(root);
        return toStatus(usageBudgetKey("thread", root), "thread", root, limitPercent, measured, {
          ...(head === null ? {} : { headThreadId: head }),
          storedKeys,
        });
      });
      const projectStatus = Effect.fn("UsageBudgetService.projectStatus")(function* (
        projectId: string,
        limitPercent: number | undefined,
      ) {
        const threadIds = links
          .filter((link) => link.projectId === projectId)
          .map((l) => l.threadId);
        const measured = yield* cached(
          current,
          `project:${projectId}`,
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
      const chains = new Set<string>();
      for (const [key, budget] of Object.entries(usageBudgets)) {
        const separator = key.indexOf(":");
        const scope = key.slice(0, separator);
        const id = key.slice(separator + 1);
        if (scope === "thread") {
          // A chain's budget may sit under any member; it is one budget.
          const root = graph.rootOf(id) ?? id;
          if (chains.has(root)) continue;
          chains.add(root);
          budgets.push(yield* chainStatus(root));
        } else if (scope === "project") {
          budgets.push(yield* projectStatus(id, budget.limitPercent));
        }
      }

      const thread = input.threadId === undefined ? undefined : yield* chainStatus(input.threadId);
      const project =
        input.projectId === undefined
          ? undefined
          : yield* projectStatus(
              input.projectId,
              usageBudgets[usageBudgetKey("project", input.projectId)]?.limitPercent,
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
