import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ChatUsage from "./ChatUsage.ts";
import * as UsageService from "./UsageService.ts";

/** Prices "gpt" at $1 per 1000 tokens and leaves every other model unpriced. */
const layer = ChatUsage.layer.pipe(
  Layer.provideMerge(
    Layer.mock(UsageService.UsageService)({
      priceModelTokens: (rows) =>
        Effect.succeed(
          rows.map((row) =>
            row.model === "gpt" ? (row.inputTokens + row.outputTokens) / 1000 : null,
          ),
        ),
    }),
  ),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

interface SeedTurn {
  readonly id: string;
  readonly nativeId?: string;
  readonly threadId: string;
  readonly startedAt: string | null;
  readonly driver?: string;
  readonly model?: string;
  readonly usage?: Record<string, unknown>;
}

const seed = Effect.fn("seed")(function* (input: {
  readonly projects: ReadonlyArray<readonly [id: string, title: string]>;
  readonly threads: ReadonlyArray<readonly [id: string, projectId: string, title: string]>;
  readonly turns: ReadonlyArray<SeedTurn>;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const [id, title] of input.projects) {
    yield* sql`
      INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
      VALUES (${id}, ${title}, ${`/work/${id}`}, '[]', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    `;
  }
  for (const [id, projectId, title] of input.threads) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (${id}, ${projectId}, ${title}, 'codex', 'full-access', 'default',
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '{}')
    `;
  }
  let ordinal = 0;
  for (const turn of input.turns) {
    ordinal += 1;
    const payload = JSON.stringify({
      ...(turn.driver === undefined
        ? {}
        : {
            nativeTurnRef: {
              driver: turn.driver,
              nativeId: turn.nativeId ?? turn.id,
              strength: "strong",
            },
          }),
      ...(turn.model === undefined ? {} : { model: turn.model }),
      ...(turn.usage === undefined ? {} : { turnTokenUsage: turn.usage }),
    });
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_turns (
        provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, started_at, payload_json
      ) VALUES (${turn.id}, ${turn.threadId}, ${`pt-${turn.id}`}, 'node', ${ordinal}, 'completed',
        ${turn.startedAt}, ${payload})
    `;
  }
});

const complete = (inputTokens: number, cachedInputTokens: number, outputTokens: number) => ({
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens,
  cachedInputTokens,
  outputTokens,
});

it.layer(layer)("ChatUsage", (it) => {
  it.effect("sums turns per chat and project, splits models, and filters by time", () =>
    Effect.gen(function* () {
      yield* seed({
        projects: [
          ["p1", "Alpha"],
          ["p2", "Beta"],
        ],
        threads: [
          ["t1", "p1", "Refactor"],
          ["t2", "p1", "Docs"],
          ["t3", "p2", "Bugfix"],
        ],
        turns: [
          {
            id: "a",
            threadId: "t1",
            startedAt: "2026-12-02T10:00:00.000Z",
            driver: "claude",
            model: "opus",
            usage: complete(1000, 400, 200),
          },
          {
            id: "b",
            threadId: "t1",
            startedAt: "2026-12-04T10:00:00.000Z",
            driver: "claude",
            model: "opus",
            usage: complete(500, 100, 100),
          },
          {
            id: "c",
            threadId: "t1",
            startedAt: "2026-12-04T11:00:00.000Z",
            driver: "codex",
            model: "gpt",
            usage: complete(300, 0, 50),
          },
          {
            id: "d",
            threadId: "t2",
            startedAt: "2026-12-04T12:00:00.000Z",
            driver: "codex",
            model: "gpt",
            usage: {
              ...complete(100, 0, 10),
              otherUsage: { inputTokens: 40, outputTokens: 2 },
            },
          },
          // A turn without reported usage is counted apart, never as zero tokens.
          {
            id: "e",
            threadId: "t3",
            startedAt: "2026-12-04T13:00:00.000Z",
            driver: "codex",
            model: "gpt",
            usage: { usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false },
          },
          // Local commands are not model work.
          {
            id: "f",
            threadId: "t3",
            startedAt: "2026-12-04T14:00:00.000Z",
            driver: "claude",
            model: "opus",
            usage: { ...complete(9999, 0, 9999), localCommand: true },
          },
          { id: "g", threadId: "t3", startedAt: "2026-12-04T15:00:00.000Z" },
        ],
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-12-04T18:00:00.000Z' WHERE thread_id = 't2'`;
      const usage = yield* ChatUsage.ChatUsage;

      const all = yield* usage.read({});
      // Compaction and subagent counts stay out of every chat's totals and are reported once.
      assert.deepStrictEqual(all.other, { inputTokens: 40, outputTokens: 2, totalTokens: 42 });
      assert.deepStrictEqual(
        all.threads.map((thread) => [thread.threadId, thread.deleted ?? false]),
        [
          ["t1", false],
          ["t2", true],
          ["t3", false],
        ],
      );
      assert.deepStrictEqual(
        all.threads.map((thread) => [thread.threadId, thread.totals.totalTokens]),
        [
          ["t1", 2150],
          ["t2", 110],
          ["t3", 0],
        ],
      );
      assert.deepStrictEqual(all.threads[0]?.totals, {
        inputTokens: 1800,
        cachedInputTokens: 500,
        outputTokens: 350,
        totalTokens: 2150,
        turns: 3,
        unreportedTurns: 0,
        // Only the priced model counts toward cost; the unpriced one adds nothing.
        costUsd: 0.35,
      });
      assert.strictEqual(all.threads[2]?.totals.unreportedTurns, 2);
      assert.closeTo(all.projects[0]?.totals.costUsd ?? 0, 0.46, 1e-9);
      assert.isUndefined(all.models.find((model) => model.model === "opus")?.totals.costUsd);
      assert.strictEqual(all.threadCount, 3);
      assert.deepStrictEqual(
        all.projects.map((project) => [project.title, project.threads, project.totals.totalTokens]),
        [
          ["Alpha", 2, 2260],
          ["Beta", 1, 0],
        ],
      );
      assert.deepStrictEqual(
        all.models.map((model) => [model.provider, model.model, model.totals.totalTokens]),
        // Cost ranks first, so the priced model leads the larger unpriced one.
        [
          ["codex", "gpt", 460],
          ["claude", "opus", 1800],
          ["codex", "unknown", 0],
        ],
      );

      const lastDay = yield* usage.read({ sinceTime: "2026-12-04T00:00:00Z" });
      assert.strictEqual(lastDay.threads.find((t) => t.threadId === "t1")?.totals.totalTokens, 950);

      const early = yield* usage.read({ untilTime: "2026-12-03T00:00:00.000Z", threadLimit: 1 });
      assert.deepStrictEqual(
        early.threads.map((thread) => thread.threadId),
        ["t1"],
      );
      assert.strictEqual(early.threads[0]?.totals.totalTokens, 1200);
      assert.strictEqual(early.projects.length, 1);
      assert.isUndefined(early.other);

      // Only the named chats count, after fork de-duplication, so a budget read stays one chat wide.
      const one = yield* usage.read({ threadIds: ["t1"] });
      assert.deepStrictEqual(
        one.threads.map((thread) => [thread.threadId, thread.totals.totalTokens]),
        [["t1", 2150]],
      );
      assert.deepStrictEqual(
        one.projects.map((project) => [project.title, project.totals.totalTokens]),
        [["Alpha", 2150]],
      );
      assert.isUndefined(one.other);
      assert.strictEqual((yield* usage.read({ threadIds: [] })).threadCount, 0);
    }),
  );

  it.effect("counts a native turn copied into a fork once", () =>
    Effect.gen(function* () {
      yield* seed({
        projects: [["pf", "Forked"]],
        threads: [
          ["orig", "pf", "Original"],
          ["fork", "pf", "Fork"],
        ],
        turns: [
          {
            id: "fa",
            threadId: "orig",
            startedAt: "2026-12-04T10:00:00.000Z",
            driver: "claude",
            usage: complete(100, 0, 10),
          },
          {
            id: "fa-copy",
            nativeId: "fa",
            threadId: "fork",
            startedAt: "2026-12-04T10:00:00.000Z",
            driver: "claude",
            usage: complete(100, 0, 10),
          },
          {
            id: "fb",
            threadId: "fork",
            startedAt: "2026-12-04T11:00:00.000Z",
            driver: "claude",
            usage: complete(5, 0, 5),
          },
        ],
      });
      const usage = yield* ChatUsage.ChatUsage;
      const all = yield* usage.read({});
      assert.deepStrictEqual(
        all.threads
          .filter((thread) => thread.projectId === "pf")
          .map((thread) => [thread.threadId, thread.totals.totalTokens]),
        [
          ["orig", 110],
          ["fork", 10],
        ],
      );
      assert.strictEqual(
        all.projects.find((project) => project.projectId === "pf")?.totals.totalTokens,
        120,
      );
    }),
  );

  it.effect("rejects a time it cannot parse", () =>
    Effect.gen(function* () {
      const usage = yield* ChatUsage.ChatUsage;
      const failure = yield* usage.read({ sinceTime: "yesterday" }).pipe(Effect.flip);
      assert.strictEqual(failure._tag, "ChatUsageReadError");
    }),
  );
});
