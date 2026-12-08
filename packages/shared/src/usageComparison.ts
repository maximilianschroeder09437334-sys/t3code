import type { UsageComparison } from "@t3tools/contracts";
import { formatCount, formatTokens, formatUsd } from "./usageFormat.ts";

export type UsageComparisonMetricId =
  | "completedFeatures"
  | "averageContextTokens"
  | "apiEquivalentCostUsd"
  | "costPerFeatureUsd";

export interface UsageComparisonMetric {
  readonly id: UsageComparisonMetricId;
  readonly periodA: number | null;
  readonly periodB: number | null;
  readonly change: number | null;
  readonly percentChange: number | null;
  readonly direction: "up" | "down" | "flat" | "unknown";
}

function metric(
  id: UsageComparisonMetricId,
  periodA: number | null,
  periodB: number | null,
  higherIsBetter: boolean,
): UsageComparisonMetric {
  const change = periodA === null || periodB === null ? null : periodB - periodA;
  const percentChange =
    change === null || periodA === null || periodA === 0
      ? null
      : (change / Math.abs(periodA)) * 100;
  const direction =
    change === null
      ? "unknown"
      : change === 0
        ? "flat"
        : change > 0 === higherIsBetter
          ? "up"
          : "down";
  return { id, periodA, periodB, change, percentChange, direction };
}

/** Shared P4 headline selectors; missing values and zero baselines never become fabricated deltas. */
export function selectUsageComparisonMetrics(
  comparison: UsageComparison,
): readonly UsageComparisonMetric[] {
  return [
    metric(
      "completedFeatures",
      comparison.periodA.completedFeatures,
      comparison.periodB.completedFeatures,
      true,
    ),
    metric(
      "averageContextTokens",
      comparison.periodA.stats?.averageContextTokens ?? null,
      comparison.periodB.stats?.averageContextTokens ?? null,
      false,
    ),
    metric(
      "apiEquivalentCostUsd",
      comparison.periodA.apiEquivalentCostUsd,
      comparison.periodB.apiEquivalentCostUsd,
      false,
    ),
    metric(
      "costPerFeatureUsd",
      comparison.periodA.costPerFeatureUsd,
      comparison.periodB.costPerFeatureUsd,
      false,
    ),
  ];
}

export function formatUsageComparisonMetric(
  id: UsageComparisonMetricId,
  value: number | null,
): string {
  if (value === null) return "Not available";
  switch (id) {
    case "apiEquivalentCostUsd":
    case "costPerFeatureUsd":
      return formatUsd(value);
    case "completedFeatures":
      return `${formatCount(value)} features`;
    case "averageContextTokens":
      return formatTokens(value);
  }
}

export function comparisonCostChart(days: UsageComparison["days"]) {
  const size = Math.max(1, Math.ceil(days.length / 30));
  const groups: {
    periodAStart: string;
    periodAEnd: string;
    periodBStart: string;
    periodBEnd: string;
    periodA: number | null;
    periodB: number | null;
  }[] = [];
  let max = 0;
  for (let index = 0; index < days.length; index += size) {
    const slice = days.slice(index, index + size);
    const first = slice[0]!;
    const last = slice[slice.length - 1]!;
    let periodA: number | null = 0;
    let periodB: number | null = 0;
    for (const day of slice) {
      const a = day.periodA?.costUsd;
      const b = day.periodB?.costUsd;
      periodA = periodA === null || a == null ? null : periodA + a;
      periodB = periodB === null || b == null ? null : periodB + b;
    }
    max = Math.max(max, periodA ?? 0, periodB ?? 0);
    groups.push({
      periodAStart: first.periodADay,
      periodAEnd: last.periodADay,
      periodBStart: first.periodBDay,
      periodBEnd: last.periodBDay,
      periodA,
      periodB,
    });
  }
  return { groups, max, daysPerGroup: size };
}
