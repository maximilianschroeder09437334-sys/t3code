import type { ServerProvider } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ChatUsage from "./ChatUsage.ts";
import * as UsageBudgetService from "./UsageBudgetService.ts";
import { weeklyLimits } from "./UsageBudgetService.ts";
import * as UsageService from "./UsageService.ts";

const NOW = Date.parse("2026-12-06T12:00:00.000Z");

const claude = (windows: ServerProvider["usageLimits"], label = "claude_max_5x_subscription") =>
  ({
    driver: "claudeAgent",
    enabled: true,
    auth: { type: "subscription", label },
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
  estimateCostUsd: (rows) =>
    Effect.succeed(rows.reduce((sum, row) => sum + (row.inputTokens + row.outputTokens) / 1000, 0)),
});

const layerFor = (budgets: Record<string, { limitPercent: number }>) =>
  UsageBudgetService.layer.pipe(
    Layer.provideMerge(layerUsage),
    Layer.provideMerge(ChatUsage.layer),
    Layer.provideMerge(
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed([claude(weeklyWindow)]),
      }),
    ),
    Layer.provideMerge(ServerSettings.layerTest({ usageBudgets: budgets })),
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
      }),
    );
  },
);

it("prices each provider at its plan's weekly figure and falls back to a week back without a reset", () => {
  const limits = weeklyLimits(
    [claude(weeklyWindow), claude(undefined, "claude_pro_subscription")].slice(0, 1),
    NOW,
  );
  const max = limits.get("claude");
  assert.strictEqual(max?.usdPerWindow, 1250);
  assert.strictEqual(max?.windowStartMs, Date.parse("2026-12-02T12:00:00.000Z"));
  assert.strictEqual(max?.resetsAt, "2026-12-09T12:00:00.000Z");

  const pro = weeklyLimits([claude(undefined, "claude_pro_subscription")], NOW).get("claude");
  assert.strictEqual(pro?.usdPerWindow, 165);
  assert.strictEqual(pro?.windowStartMs, NOW - 7 * 24 * 3_600_000);
  assert.isUndefined(pro?.resetsAt);

  assert.isFalse(weeklyLimits([], NOW).has("codex"));
});
