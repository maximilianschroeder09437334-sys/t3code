import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitHistory from "./UsageLimitHistory.ts";

const layer = UsageLimitHistory.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerSettings.layerTest()),
);

const reading = (
  accountId: string,
  checkedAt: string,
  window: { readonly usedPercent: number; readonly resetsAt?: string },
  plan: string | undefined = "Pro",
): UsageLimitHistory.UsageLimitAccountReading => ({
  provider: "codex",
  accountId,
  plan,
  limits: {
    checkedAt,
    windows: [{ id: "weekly", kind: "weekly", label: "Weekly", ...window }],
  },
});

const rows = (history: UsageLimitHistory.UsageLimitHistory["Service"], accountId: string) =>
  history
    .read({})
    .pipe(Effect.map(({ entries }) => entries.filter((entry) => entry.accountId === accountId)));

it.layer(layer)("UsageLimitHistory", (it) => {
  it.effect("records a row only when plan, reset time or used percent change", () =>
    Effect.gen(function* () {
      const history = yield* UsageLimitHistory.UsageLimitHistory;
      yield* TestClock.setTime(Date.parse("2026-12-05T00:00:00.000Z"));
      const resetsAt = "2026-12-08T00:00:00.000Z";
      const steps = [
        reading("dedupe", "2026-12-04T10:00:00.000Z", { usedPercent: 10, resetsAt }),
        reading("dedupe", "2026-12-04T10:05:00.000Z", { usedPercent: 10, resetsAt }),
        reading("dedupe", "2026-12-04T10:10:00.000Z", { usedPercent: 10.9, resetsAt }),
        reading("dedupe", "2026-12-04T10:15:00.000Z", {
          usedPercent: 10,
          resetsAt: "2026-12-08T00:00:30.000Z",
        }),
        reading("dedupe", "2026-12-04T10:20:00.000Z", { usedPercent: 11, resetsAt }),
        reading("dedupe", "2026-12-04T10:25:00.000Z", { usedPercent: 11, resetsAt }, "Plus"),
        reading(
          "dedupe",
          "2026-12-04T10:30:00.000Z",
          { usedPercent: 11, resetsAt: "2026-12-08T00:05:00.000Z" },
          "Plus",
        ),
      ];
      for (const step of steps) yield* history.record([step]);
      const entries = yield* rows(history, "dedupe");
      assert.deepStrictEqual(
        entries.map((entry) => [entry.recordedAt, entry.usedPercent, entry.plan, entry.earlyReset]),
        [
          ["2026-12-04T10:30:00.000Z", 11, "Plus", false],
          ["2026-12-04T10:25:00.000Z", 11, "Plus", false],
          ["2026-12-04T10:20:00.000Z", 11, "Pro", false],
          ["2026-12-04T10:00:00.000Z", 10, "Pro", false],
        ],
      );
    }),
  );

  it.effect("flags a window that resets before its recorded reset time", () =>
    Effect.gen(function* () {
      const history = yield* UsageLimitHistory.UsageLimitHistory;
      yield* TestClock.setTime(Date.parse("2026-12-05T00:00:00.000Z"));
      const resetsAt = "2026-12-08T00:00:00.000Z";
      const flagged = Effect.fn("flagged")(function* (
        accountId: string,
        before: number,
        next: { readonly usedPercent: number; readonly resetsAt?: string },
        checkedAt = "2026-12-04T11:00:00.000Z",
      ) {
        yield* history.record([
          reading(accountId, "2026-12-04T10:00:00.000Z", { usedPercent: before, resetsAt }),
        ]);
        yield* history.record([reading(accountId, checkedAt, next)]);
        return (yield* rows(history, accountId)).map((entry) => entry.earlyReset).toReversed();
      });

      assert.deepStrictEqual(yield* flagged("drop-to-floor", 60, { usedPercent: 4, resetsAt }), [
        false,
        true,
      ]);
      assert.deepStrictEqual(yield* flagged("drop-30", 80, { usedPercent: 50, resetsAt }), [
        false,
        true,
      ]);
      assert.deepStrictEqual(yield* flagged("small-drop", 80, { usedPercent: 60, resetsAt }), [
        false,
        false,
      ]);
      assert.deepStrictEqual(yield* flagged("tiny-usage", 4, { usedPercent: 1, resetsAt }), [
        false,
        false,
      ]);
      assert.deepStrictEqual(
        yield* flagged(
          "natural-reset",
          90,
          { usedPercent: 2, resetsAt: "2026-12-15T00:00:00.000Z" },
          "2026-12-08T00:10:00.000Z",
        ),
        [false, false],
      );
      assert.deepStrictEqual(
        yield* flagged(
          "on-time-reset-drift",
          90,
          { usedPercent: 1, resetsAt: "2026-12-15T00:00:00.000Z" },
          "2026-12-07T23:59:30.000Z",
        ),
        [false, false],
      );
      assert.deepStrictEqual(
        yield* flagged("moved-earlier", 40, {
          usedPercent: 40,
          resetsAt: "2026-12-07T22:30:00.000Z",
        }),
        [false, true],
      );
      assert.deepStrictEqual(
        yield* flagged("moved-slightly", 40, {
          usedPercent: 40.5,
          resetsAt: "2026-12-07T23:30:00.000Z",
        }),
        [false, false],
      );
    }),
  );

  it.effect(
    "prunes rows older than the 180-day default when it inserts, and skips unavailable limits",
    () =>
      Effect.gen(function* () {
        const history = yield* UsageLimitHistory.UsageLimitHistory;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-12-05T00:00:00.000Z"));
        yield* sql`
        INSERT INTO usage_limit_history (
          recorded_at, provider, account_id, window_id, window_kind, window_label, used_percent, early_reset
        ) VALUES
          ('2026-06-07T00:00:00.000Z', 'codex', 'prune', 'weekly', 'weekly', 'Weekly', 10, 0),
          ('2026-06-09T00:00:00.000Z', 'codex', 'prune', 'weekly', 'weekly', 'Weekly', 20, 0)
      `;
        yield* history.record([
          {
            ...reading("prune", "2026-12-04T10:00:00.000Z", { usedPercent: 30 }),
            limits: {
              checkedAt: "2026-12-04T10:00:00.000Z",
              windows: [],
              unavailable: { reason: "probeFailed" },
            },
          },
        ]);
        assert.strictEqual((yield* rows(history, "prune")).length, 2);
        yield* history.record([reading("prune", "2026-12-04T10:00:00.000Z", { usedPercent: 30 })]);
        assert.deepStrictEqual(
          (yield* rows(history, "prune")).map((entry) => entry.usedPercent),
          [30, 20],
        );
      }),
  );

  it.effect("reads newest first within the requested range and limit", () =>
    Effect.gen(function* () {
      const history = yield* UsageLimitHistory.UsageLimitHistory;
      yield* TestClock.setTime(Date.parse("2026-12-05T00:00:00.000Z"));
      for (const [at, used] of [
        ["2026-12-01T00:00:00.000Z", 10],
        ["2026-12-02T00:00:00.000Z", 20],
        ["2026-12-03T00:00:00.000Z", 30],
      ] as const) {
        yield* history.record([reading("ranged", at, { usedPercent: used })]);
      }
      const range = yield* history.read({
        sinceTime: "2026-12-02T00:00:00.000Z",
        untilTime: "2026-12-03T00:00:00.000Z",
      });
      assert.deepStrictEqual(
        range.entries.filter((entry) => entry.accountId === "ranged").map((e) => e.usedPercent),
        [20],
      );
      const newest = yield* history.read({ limit: 1 });
      assert.strictEqual(newest.entries.length, 1);
      yield* history.record([reading("quiet", "2026-11-20T00:00:00.000Z", { usedPercent: 5 })]);
      const perWindow = yield* history.read({ limitPerWindow: 2 });
      const percents = (accountId: string) =>
        perWindow.entries.filter((e) => e.accountId === accountId).map((e) => e.usedPercent);
      // The busy window keeps only its newest two rows; the older, quieter window still shows.
      assert.deepStrictEqual(percents("ranged"), [30, 20]);
      assert.deepStrictEqual(percents("quiet"), [5]);
      const capped = yield* history.read({ limitPerWindow: 2, limit: 1 });
      assert.strictEqual(capped.entries.length, 1);
      const invalid = yield* history.read({ sinceTime: "yesterday-ish" }).pipe(Effect.flip);
      assert.strictEqual(invalid._tag, "UsageLimitHistoryReadError");
    }),
  );
});
