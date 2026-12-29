import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ChatUsage from "./ChatUsage.ts";
import * as UsageBudgetService from "./UsageBudgetService.ts";
import * as UsageService from "./UsageService.ts";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type UsageSummary,
  type UsageSummaryInput,
  USAGE_CONTRACT_VERSION,
} from "@t3tools/contracts/usage";
import { assert, it } from "@effect/vitest";
import { estimateServerLimits, weeklyLimits } from "./UsageBudgetService.ts";

const NOW = Date.parse("2026-12-06T12:00:00.000Z");

const claude = (windows: ServerProvider["usageLimits"], label = "claude_max_5x_subscription") =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude",
    enabled: true,
    auth: { status: "authenticated", type: "subscription", label, email: "a@example.com" },
    usageLimits: windows,
  }) as unknown as ServerProvider;

const weeklyWindow = {
  checkedAt: "2026-12-06T11:59:00.000Z",
  windows: [
    {
      id: "weekly",
      kind: "weekly" as const,
      label: "Weekly",
      usedPercent: 40,
      resetsAt: "2026-12-09T12:00:00.000Z",
      windowDurationMins: 7 * 24 * 60,
    },
  ],
};

/** Prices 1000 tokens at $1, so 12 500 tokens fill 1% of Claude Max 5x's $1250 week. */
const layerUsage = Layer.mock(UsageService.UsageService)({
  priceModelTokens: (rows) =>
    Effect.succeed(rows.map((row) => (row.inputTokens + row.outputTokens) / 1000)),
});

const layerFor = (
  budgets: Record<string, { limitPercent: number }>,
  usageLayer: Layer.Layer<UsageService.UsageService> = layerUsage,
  usageEstimatePlans: Record<string, string> = {},
) =>
  UsageBudgetService.layer.pipe(
    Layer.provideMerge(ChatUsage.layer),
    Layer.provideMerge(usageLayer),
    Layer.provideMerge(
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed([claude(weeklyWindow)]),
      }),
    ),
    Layer.provideMerge(ServerSettings.layerTest({ usageBudgets: budgets, usageEstimatePlans })),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );

const seedThread = (
  id: string,
  projectId: string,
  payload: Record<string, unknown>,
  createdAt = "2026-12-01T00:00:00.000Z",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (${id}, ${projectId}, ${id}, 'claudeAgent', 'full-access', 'default',
        ${createdAt}, ${createdAt}, ${JSON.stringify(payload)})
    `;
  });

let turnOrdinal = 0;
const seedTurn = (
  threadId: string,
  startedAt: string,
  inputTokens: number,
  driver = "claudeAgent",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    turnOrdinal += 1;
    const id = `turn-${turnOrdinal}`;
    const payload = JSON.stringify({
      nativeTurnRef: { driver, nativeId: id, strength: "strong" },
      model: "opus",
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens,
        cachedInputTokens: 0,
        outputTokens: 0,
      },
    });
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_turns (
        provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, started_at, payload_json
      ) VALUES (${id}, ${threadId}, ${`pt-${id}`}, 'node', ${turnOrdinal}, 'completed', ${startedAt}, ${payload})
    `;
  });

const seedProject = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
      VALUES (${id}, ${id}, ${`/work/${id}`}, '[]', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    `;
  });

it.layer(layerFor({ "thread:a": { limitPercent: 10 }, "project:p1": { limitPercent: 20 } }))(
  "UsageBudgetService",
  (it) => {
    it.effect("shares one budget across a chain of three and its delegated child", () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* seedProject("p1");
        yield* seedThread("a", "p1", { supersededBy: { threadId: "b" } });
        yield* seedThread("b", "p1", {
          succeeds: { threadId: "a" },
          supersededBy: { threadId: "c" },
        });
        yield* seedThread("c", "p1", { succeeds: { threadId: "b" } });
        yield* seedThread("k", "p1", { ownership: { ownerThreadId: "b" } });
        yield* seedThread("z", "p1", {});
        // Chain turns are old and new alike: a chain counts its whole life, a project only this week.
        yield* seedTurn("a", "2026-11-20T10:00:00.000Z", 25_000);
        yield* seedTurn("b", "2026-12-03T10:00:00.000Z", 25_000);
        yield* seedTurn("c", "2026-12-05T10:00:00.000Z", 25_000);
        yield* seedTurn("k", "2026-12-05T11:00:00.000Z", 12_500);
        yield* seedTurn("z", "2026-12-05T12:00:00.000Z", 125_000);
        // Codex work has no Codex limit on this server, so it is not priced.
        yield* seedTurn("z", "2026-12-05T13:00:00.000Z", 999_000, "codex");

        const service = yield* UsageBudgetService.UsageBudgetService;
        const { budgets, thread } = yield* service.status({ threadId: "c" });

        assert.strictEqual(thread?.key, "thread:a");
        assert.strictEqual(thread?.id, "a");
        assert.strictEqual(thread?.threadCount, 4);
        assert.strictEqual(thread?.limitPercent, 10);
        assert.strictEqual(thread?.usedPercent, 7);
        assert.strictEqual(thread?.level, "ok");
        assert.strictEqual(thread?.provider, "claude");

        const chain = budgets.find((budget) => budget.key === "thread:a");
        assert.deepStrictEqual(chain, thread);

        // The week opened 2026-12-02 12:00, so a's turn of 11-20 stays out: 25k+25k+12.5k+125k.
        const project = budgets.find((budget) => budget.key === "project:p1");
        assert.strictEqual(project?.usedPercent, 15);
        assert.strictEqual(project?.level, "ok");
        assert.strictEqual(project?.windowResetAt, "2026-12-09T12:00:00.000Z");
        assert.strictEqual(project?.threadCount, 5);
        assert.strictEqual(project?.costUsd, 187.5 + 999);
      }),
    );

    it.effect("answers for a chain with no budget, without a level", () =>
      Effect.gen(function* () {
        const service = yield* UsageBudgetService.UsageBudgetService;
        const { thread } = yield* service.status({ threadId: "z" });
        assert.strictEqual(thread?.key, "thread:z");
        assert.isUndefined(thread?.limitPercent);
        assert.isUndefined(thread?.level);
        assert.strictEqual(thread?.usedPercent, 10);
        // The cost is all the work, so it also holds the $999 of Codex the share leaves out.
        assert.strictEqual(thread?.costUsd, 1124);
      }),
    );
  },
);

const seedChain = Effect.gen(function* () {
  yield* TestClock.setTime(NOW);
  yield* seedProject("p1");
  yield* seedThread("a", "p1", { supersededBy: { threadId: "b" } });
  yield* seedThread("b", "p1", { succeeds: { threadId: "a" }, supersededBy: { threadId: "c" } });
  yield* seedThread("c", "p1", { succeeds: { threadId: "b" } });
  yield* seedTurn("c", "2026-12-05T10:00:00.000Z", 125_000);
});

it.layer(layerFor({ "thread:b": { limitPercent: 10 } }))(
  "a budget saved under a chain member",
  (it) => {
    it.effect("is found from any member, listed once, and names every key that holds it", () =>
      Effect.gen(function* () {
        yield* seedChain;
        const service = yield* UsageBudgetService.UsageBudgetService;
        const { budgets, thread } = yield* service.status({ threadId: "c" });
        assert.strictEqual(thread?.key, "thread:a");
        assert.strictEqual(thread?.limitPercent, 10);
        assert.deepStrictEqual(thread?.storedKeys, ["thread:b"]);
        assert.strictEqual(thread?.headThreadId, "c");
        assert.deepStrictEqual(
          budgets.map((budget) => budget.key),
          ["thread:a"],
        );
      }),
    );
  },
);

it.layer(layerFor({ "thread:b": { limitPercent: 10 }, "thread:a": { limitPercent: 20 } }))(
  "a chain budget under several keys",
  (it) => {
    it.effect("takes the root's and still reports every key for Clear", () =>
      Effect.gen(function* () {
        yield* seedChain;
        const service = yield* UsageBudgetService.UsageBudgetService;
        const { budgets, thread } = yield* service.status({ threadId: "b" });
        assert.strictEqual(thread?.limitPercent, 20);
        assert.sameMembers([...(thread?.storedKeys ?? [])], ["thread:a", "thread:b"]);
        assert.strictEqual(budgets.length, 1);
      }),
    );
  },
);

it.layer(layerFor({}, layerUsage, { claude: "claude-ultra" }))("a chosen plan", (it) => {
  it.effect("sizes the share by that plan and marks it an estimate", () =>
    Effect.gen(function* () {
      yield* seedChain;
      const service = yield* UsageBudgetService.UsageBudgetService;
      const { thread } = yield* service.status({ threadId: "c" });
      // $125 of API cost against Ultra's $1600 week, not Max 5x's $1250.
      assert.strictEqual(thread?.usedPercent, 7.81);
      assert.strictEqual(thread?.estimate, "plan");
    }),
  );
});

const DAY = 24 * 3_600_000;
const WINDOWS: { daily: UsageSummaryInput; hourly: UsageSummaryInput } = {
  daily: {
    sinceDay: "2026-11-28" as UsageSummaryInput["sinceDay"],
    untilDay: "2026-12-06" as UsageSummaryInput["untilDay"],
    timeZone: "UTC",
    resolution: "day",
  },
  hourly: {
    sinceDay: "2026-12-05" as UsageSummaryInput["sinceDay"],
    untilDay: "2026-12-06" as UsageSummaryInput["untilDay"],
    timeZone: "UTC",
    resolution: "hour",
    sinceTime: DateTime.formatIso(DateTime.makeUnsafe(NOW - DAY)),
    untilTime: DateTime.formatIso(DateTime.makeUnsafe(NOW)),
  },
};

/** Full days of $100 on the 3rd to 5th, so $300 fill the 40% the reading shows for the week. */
const claudeSummary = (): UsageSummary => ({
  contractVersion: USAGE_CONTRACT_VERSION,
  readAt: "2026-12-06T12:00:00.000Z",
  timeZone: "UTC",
  sinceDay: WINDOWS.daily.sinceDay,
  untilDay: WINDOWS.daily.untilDay,
  buckets: ["2026-12-03", "2026-12-04", "2026-12-05"].map((day) => ({
    day: day as UsageSummary["sinceDay"],
    provider: "claude",
    model: "opus",
    sourcePath: "/home/.claude",
    totals: {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
    costUsd: 100,
    cacheSavingsUsd: 0,
    costSource: "modelPriced",
    records: 1,
    unpricedRecords: 0,
    sessions: 1,
  })),
  sources: [
    {
      fingerprint: {
        hostId: "local",
        provider: "claude",
        resolvedHomePath: "/home/.claude",
        volumeId: "local",
      },
      status: "ok",
      scannedFiles: 1,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 1,
      message: null,
    },
  ],
  pricing: { status: "fresh", source: "test", fetchedAt: null, knownModels: 1 },
  scanDurationMs: 0,
});

const estimates = (
  providers: ReadonlyArray<ServerProvider>,
  options: {
    planSettings?: { claude?: string };
    summary?: UsageSummary | null;
    firstSeenMs?: number;
  } = {},
) =>
  estimateServerLimits({
    providers,
    planSettings: options.planSettings ?? {},
    windows: WINDOWS,
    daily: options.summary ?? null,
    hourly: null,
    firstSeenMs: () => options.firstSeenMs,
    nowMs: NOW,
  });

it("prices each provider at its plan's weekly figure and falls back to a week back without a reset", () => {
  const max = weeklyLimits([claude(weeklyWindow)], NOW, estimates([claude(weeklyWindow)])).get(
    "claude",
  );
  assert.strictEqual(max?.usdPerWindow, 1250);
  assert.strictEqual(max?.estimate, "plan");
  assert.strictEqual(max?.windowStartMs, Date.parse("2026-12-02T12:00:00.000Z"));
  assert.strictEqual(max?.resetsAt, "2026-12-09T12:00:00.000Z");

  const pro = [claude(undefined, "claude_pro_subscription")];
  const proLimit = weeklyLimits(pro, NOW, estimates(pro)).get("claude");
  assert.strictEqual(proLimit?.usdPerWindow, 165);
  assert.strictEqual(proLimit?.windowStartMs, NOW - 7 * DAY);
  assert.isUndefined(proLimit?.resetsAt);

  assert.isFalse(weeklyLimits([], NOW, estimates([])).has("codex"));
});

it("sizes the limit by the plan Maxi chose, not the detected one", () => {
  const providers = [claude(weeklyWindow)];
  const chosen = weeklyLimits(
    providers,
    NOW,
    estimates(providers, { planSettings: { claude: "claude-ultra" } }),
  ).get("claude");
  assert.strictEqual(chosen?.usdPerWindow, 1600);
});

it("calibrates the limit from the provider's reading and the cost history, as the Usage page does", () => {
  const providers = [claude(weeklyWindow)];
  const calibrated = weeklyLimits(
    providers,
    NOW,
    estimates(providers, {
      summary: claudeSummary(),
      firstSeenMs: Date.parse("2026-11-01T00:00:00.000Z"),
    }),
  ).get("claude");
  // $300 of API cost filled 40% of the week.
  assert.strictEqual(calibrated?.estimate, "calibrated");
  assert.strictEqual(calibrated?.usdPerWindow, 750);

  // Seen only since the window opened, the account's earlier cost may be another's: the plan stands.
  const unsure = weeklyLimits(
    providers,
    NOW,
    estimates(providers, {
      summary: claudeSummary(),
      firstSeenMs: Date.parse("2026-12-04T00:00:00.000Z"),
    }),
  ).get("claude");
  assert.strictEqual(unsure?.estimate, "plan");
  assert.strictEqual(unsure?.usdPerWindow, 1250);
});

let pricedCalls = 0;
const countingUsage = Layer.mock(UsageService.UsageService)({
  priceModelTokens: (rows) => {
    pricedCalls += 1;
    return Effect.succeed(rows.map((row) => (row.inputTokens + row.outputTokens) / 1000));
  },
});

it.layer(layerFor({}, countingUsage))("one priced scan per window", (it) => {
  it.effect("answers many project rows from one priced scan", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const projectIds = ["p1", "p2", "p3", "p4"];
      for (const projectId of projectIds) {
        yield* seedProject(projectId);
        yield* seedThread(`t-${projectId}`, projectId, {});
        yield* seedTurn(`t-${projectId}`, "2026-12-05T12:00:00.000Z", 125_000);
      }
      pricedCalls = 0;
      const service = yield* UsageBudgetService.UsageBudgetService;
      const results = yield* Effect.forEach(
        projectIds,
        (projectId) => service.status({ projectId }),
        { concurrency: "unbounded" },
      );
      for (const result of results) {
        assert.strictEqual(result.project?.usedPercent, 10);
        assert.strictEqual(result.project?.threadCount, 1);
      }
      assert.strictEqual(pricedCalls, 1);
    }),
  );
});
