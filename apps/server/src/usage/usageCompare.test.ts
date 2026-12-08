import { describe, expect, it } from "vite-plus/test";
import type { ActivityEvent, UsageComparisonInput, UsageSummary } from "@t3tools/contracts";

import { buildUsageComparison, comparisonWindows, eventsInPeriod } from "./usageCompare.ts";

const input: UsageComparisonInput = {
  periodB: {
    sinceDay: "2026-08-03" as UsageSummary["sinceDay"],
    untilDay: "2026-08-09" as UsageSummary["untilDay"],
    timeZone: "UTC",
  },
};

const summary = (
  sinceDay: string,
  untilDay: string,
  costUsd: number,
  contextDays: UsageSummary["contextDays"],
) =>
  ({
    sinceDay,
    untilDay,
    buckets: [{ costUsd }],
    sources: [{ status: "ok", malformedRecords: 0 }],
    contextDays: contextDays ?? [],
    contextStats: {
      requests: 0,
      sessions: 0,
      contextTokens: 0,
      cacheReadTokens: 0,
      averageContextTokens: 0,
      peakContextTokens: { p50: 0, p90: 0, max: 0 },
      compactionDrops: 0,
      coldCacheMisses: 0,
      coldCacheMissTokens: 0,
      contextBuckets: [],
    },
  }) as unknown as UsageSummary;

const event = (kind: "done" | "handoff" | "settled", threadId: string, featureKey?: string) =>
  ({ kind, threadId, featureKey }) as ActivityEvent;

describe("usage comparison", () => {
  it("uses an equal preceding period or an explicit rollout start without inventing one", () => {
    expect(comparisonWindows(input)).toMatchObject({
      periodA: { sinceDay: "2026-07-27", untilDay: "2026-08-02" },
      periodB: { sinceDay: "2026-08-03", untilDay: "2026-08-09" },
    });
    expect(
      comparisonWindows({ ...input, rolloutSinceDay: "2026-01-01" as UsageSummary["sinceDay"] }),
    ).toMatchObject({
      periodB: { sinceDay: "2026-01-01", untilDay: "2026-08-09" },
      periodA: { sinceDay: "2025-05-25", untilDay: "2025-12-31" },
    });
  });

  it("joins distinct completed features and threads, and keeps unsupported rate limits unknown", () => {
    const a = summary("2026-07-27", "2026-08-02", 30, undefined);
    const b = summary("2026-08-03", "2026-08-09", 40, [
      {
        day: "2026-08-03" as UsageSummary["sinceDay"],
        requests: 2,
        averageContextTokens: 50,
        cacheReadTokens: 10,
        costUsd: 20,
      },
    ]);
    const result = buildUsageComparison(
      a,
      b,
      [event("done", "thread-1", "feature-1"), event("done", "thread-2", "feature-1")],
      [
        event("done", "thread-3", "feature-2"),
        event("handoff", "thread-3"),
        event("settled", "thread-3"),
      ],
    );
    expect(result.periodA).toMatchObject({ completedFeatures: 1, costPerFeatureUsd: 30 });
    expect(result.periodB).toMatchObject({
      completedFeatures: 1,
      costPerFeatureUsd: 40,
      handedOffThreads: 1,
      settledThreads: 1,
      rateLimitEncounters: null,
    });
    expect(result.days[0]).toMatchObject({ periodA: { costUsd: 0 }, periodB: { costUsd: 20 } });
  });

  it("keeps unpriced fallback daily costs unknown in either bucket order", () => {
    for (const buckets of [
      [{ day: "2026-07-27", costUsd: 0, unpricedRecords: 1 }],
      [
        { day: "2026-07-27", costUsd: 0, unpricedRecords: 1 },
        { day: "2026-07-27", costUsd: 2, unpricedRecords: 0 },
      ],
      [
        { day: "2026-07-27", costUsd: 2, unpricedRecords: 0 },
        { day: "2026-07-27", costUsd: 0, unpricedRecords: 1 },
      ],
    ]) {
      const period = {
        ...summary("2026-07-27", "2026-08-02", 0, []),
        buckets,
      } as unknown as UsageSummary;
      const result = buildUsageComparison(period, period, [], []);
      expect(result.days[0]?.periodA?.costUsd).toBeNull();
      expect(result.days[1]?.periodA?.costUsd).toBe(0);
    }
  });

  it("keeps feature cost unavailable when the period has no completed features", () => {
    const period = summary("2026-07-27", "2026-08-02", 30, undefined);
    expect(buildUsageComparison(period, period, [], []).periodA).toMatchObject({
      completedFeatures: 0,
      costPerFeatureUsd: null,
      rateLimitEncounters: null,
    });
  });

  it("keeps missing usage sources unknown instead of presenting zero usage", () => {
    const missing = {
      ...summary("2026-07-27", "2026-08-02", 0, undefined),
      sources: [{ status: "missing", malformedRecords: 0 }],
    } as unknown as UsageSummary;
    expect(buildUsageComparison(missing, missing, [], []).periodA).toMatchObject({
      stats: null,
      apiEquivalentCostUsd: null,
      costPerFeatureUsd: null,
    });
    expect(buildUsageComparison(missing, missing, [], []).days[0]).toMatchObject({
      periodA: null,
      periodB: null,
    });
  });

  it("uses the requested time zone at both inclusive daily boundaries", () => {
    const events = [
      { ...event("done", "before"), at: "2026-08-03T06:59:59.999Z" },
      { ...event("done", "first"), at: "2026-08-03T07:00:00.000Z" },
      { ...event("done", "last"), at: "2026-08-10T06:59:59.999Z" },
      { ...event("done", "after"), at: "2026-08-10T07:00:00.000Z" },
    ] as ActivityEvent[];
    expect(eventsInPeriod(events, "America/Los_Angeles", "2026-08-03", "2026-08-09")).toEqual([
      events[1],
      events[2],
    ]);
  });

  it("marks cached while refreshing usage as incomplete", () => {
    const refreshing = {
      ...summary("2026-08-03", "2026-08-09", 10, []),
      sources: [{ status: "ok", malformedRecords: 0, refreshing: true }],
    } as unknown as UsageSummary;
    expect(buildUsageComparison(refreshing, refreshing, [], []).periodB).toMatchObject({
      stats: null,
      apiEquivalentCostUsd: null,
    });
  });
});
