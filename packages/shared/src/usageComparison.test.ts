import type { UsageComparison } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  comparisonCostChart,
  formatUsageComparisonMetric,
  selectUsageComparisonMetrics,
} from "./usageComparison.ts";

const comparison = (
  overrides: Partial<UsageComparison["periodA"] & UsageComparison["periodB"]> = {},
) =>
  ({
    periodA: {
      sinceDay: "2026-01-01",
      untilDay: "2026-01-07",
      stats: { averageContextTokens: 0 },
      apiEquivalentCostUsd: 0,
      completedFeatures: 0,
      costPerFeatureUsd: null,
      handedOffThreads: 0,
      settledThreads: 0,
      rateLimitEncounters: null,
    },
    periodB: {
      sinceDay: "2026-01-08",
      untilDay: "2026-01-14",
      stats: { averageContextTokens: 20 },
      apiEquivalentCostUsd: 10,
      completedFeatures: 2,
      costPerFeatureUsd: 5,
      handedOffThreads: 1,
      settledThreads: 1,
      rateLimitEncounters: null,
      ...overrides,
    },
    days: [],
  }) as unknown as UsageComparison;

describe("selectUsageComparisonMetrics", () => {
  it("formats fractional cost per feature as currency", () => {
    expect(formatUsageComparisonMetric("costPerFeatureUsd", 0.25)).toBe("$0.25");
    expect(formatUsageComparisonMetric("costPerFeatureUsd", -0.25)).toContain("0.25");
    expect(formatUsageComparisonMetric("costPerFeatureUsd", 0)).toBe("$0.00");
    expect(formatUsageComparisonMetric("costPerFeatureUsd", null)).toBe("Not available");
  });
  it("reports absolute changes and leaves zero-baseline percentages unknown", () => {
    const metrics = selectUsageComparisonMetrics(comparison());
    expect(
      metrics.map(({ id, change, percentChange, direction }) => [
        id,
        change,
        percentChange,
        direction,
      ]),
    ).toEqual([
      ["completedFeatures", 2, null, "up"],
      ["averageContextTokens", 20, null, "down"],
      ["apiEquivalentCostUsd", 10, null, "down"],
      ["costPerFeatureUsd", null, null, "unknown"],
    ]);
  });

  it("keeps absent period values unknown and handles nonzero baselines", () => {
    const metrics = selectUsageComparisonMetrics(
      comparison({
        stats: null,
        completedFeatures: null,
        apiEquivalentCostUsd: null,
      }),
    );
    expect(
      metrics.map(({ change, percentChange, direction }) => [change, percentChange, direction]),
    ).toEqual([
      [null, null, "unknown"],
      [null, null, "unknown"],
      [null, null, "unknown"],
      [null, null, "unknown"],
    ]);
  });
});

describe("comparisonCostChart", () => {
  it("keeps day 30 and bounds long periods while preserving unknown costs", () => {
    const days = Array.from({ length: 365 }, (_, i) => ({
      periodADay: `A${i + 1}`,
      periodBDay: `B${i + 1}`,
      periodA: { costUsd: i === 29 ? 12 : 0 },
      periodB: { costUsd: i === 31 ? null : 0 },
    })) as unknown as UsageComparison["days"];
    const month = comparisonCostChart(days.slice(0, 30));
    expect(month.groups).toHaveLength(30);
    expect(month.groups[29]).toMatchObject({ periodAStart: "A30", periodA: 12 });
    expect(month.max).toBe(12);
    const year = comparisonCostChart(days);
    expect(year.groups.length).toBeLessThanOrEqual(30);
    expect(year.daysPerGroup).toBe(13);
    expect(year.groups[0]?.periodAStart).toBe("A1");
    expect(year.groups.at(-1)?.periodAEnd).toBe("A365");
    expect(year.groups[2]).toMatchObject({ periodA: 12, periodB: null });
  });
});
