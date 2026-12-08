import { describe, expect, it } from "vite-plus/test";

import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import { UsageContextCollector } from "./usageContextStats.ts";

const record = (
  timestampMs: number,
  uncachedInputTokens: number,
  cachedInputTokens = 0,
  cacheCreationTokens = 0,
): UsageRecord => ({
  provider: "claude",
  timestampMs,
  model: "claude-sonnet",
  sessionId: "session-1",
  totals: {
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens: 1,
    reasoningTokens: 0,
  },
  reportedCostUsd: null,
  speed: "standard",
  dedupeKey: null,
});

describe("UsageContextCollector", () => {
  it("counts cache reads, large-context drops and cold misses within the requested period", () => {
    const collector = new UsageContextCollector("UTC", [
      { sinceDay: "2026-01-02", untilDay: "2026-01-02" },
    ]);
    collector.add(record(Date.parse("2026-01-02T01:00:00Z"), 120_000), "session.jsonl");
    collector.add(record(Date.parse("2026-01-02T02:00:00Z"), 50_000), "session.jsonl");
    collector.add(record(Date.parse("2026-01-02T03:00:00Z"), 60_000, 40_000), "session.jsonl");
    collector.add(
      record(Date.parse("2026-01-02T04:00:00Z"), 20_000, 30_000, 60_000),
      "session.jsonl",
    );
    collector.add(record(Date.parse("2026-01-03T00:00:00Z"), 200_000), "session.jsonl");

    const result = collector.finish()[0]!;
    const { stats, days } = result;
    expect(stats).toMatchObject({
      requests: 4,
      sessions: 1,
      contextTokens: 380_000,
      cacheReadTokens: 70_000,
      averageContextTokens: 95_000,
      peakContextTokens: { p50: 120_000, p90: 120_000, max: 120_000 },
      compactionDrops: 1,
      coldCacheMisses: 2,
      coldCacheMissTokens: 180_000,
    });
    expect(days.get("2026-01-02")).toEqual({
      requests: 4,
      averageContextTokens: 95_000,
      cacheReadTokens: 70_000,
    });
  });

  it("applies strict cold-miss thresholds to first and sidechain requests", () => {
    const collector = new UsageContextCollector("UTC", [
      { sinceDay: "2026-01-02", untilDay: "2026-01-02" },
    ]);
    const time = Date.parse("2026-01-02T01:00:00Z");
    collector.add(record(time, 60_000), "exact-context.jsonl");
    collector.add(record(time, 30_001, 30_001), "exact-half.jsonl");
    collector.add(record(time, 60_001), "first.jsonl");
    collector.add(record(time, 40_001, 20_000), "subagents/child.jsonl");
    expect(collector.finish()[0]?.stats).toMatchObject({
      requests: 4,
      coldCacheMisses: 2,
      coldCacheMissTokens: 100_002,
    });
  });
  it("requires both a previous context above 60k and a drop greater than half", () => {
    const collector = new UsageContextCollector("UTC", [
      { sinceDay: "2026-01-02", untilDay: "2026-01-02" },
    ]);
    const time = Date.parse("2026-01-02T01:00:00Z");
    collector.add(record(time, 60_000), "exact-context.jsonl");
    collector.add(record(time + 1, 29_999), "exact-context.jsonl");
    collector.add(record(time, 80_000), "exact-half.jsonl");
    collector.add(record(time + 1, 40_000), "exact-half.jsonl");
    collector.add(record(time, 80_000), "over-half.jsonl");
    collector.add(record(time + 1, 39_999), "over-half.jsonl");
    expect(collector.finish()[0]?.stats.compactionDrops).toBe(1);
  });
  it("keeps sidechain context out of main-session peaks and reports empty denominators as zero", () => {
    const empty = new UsageContextCollector("UTC", [
      { sinceDay: "2026-01-02", untilDay: "2026-01-02" },
    ]).finish()[0]!;
    expect(empty.stats).toMatchObject({ requests: 0, sessions: 0, averageContextTokens: 0 });

    const collector = new UsageContextCollector("UTC", [
      { sinceDay: "2026-01-02", untilDay: "2026-01-02" },
    ]);
    collector.add(record(Date.parse("2026-01-02T01:00:00Z"), 10_000), "session.jsonl");
    collector.add(record(Date.parse("2026-01-02T02:00:00Z"), 200_000), "subagents/child.jsonl");
    expect(collector.finish()[0]?.stats).toMatchObject({
      requests: 2,
      sessions: 2,
      peakContextTokens: { max: 200_000 },
    });
  });
});
