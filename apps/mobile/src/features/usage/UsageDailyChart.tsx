import { AppText as Text } from "../../components/ui/AppText";
import { comparisonCostChart } from "@t3tools/shared/usageComparison";
import { formatUsd } from "@t3tools/shared/usageFormat";
import { View } from "react-native";

import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { useProviderColors } from "./usageProviders";

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
}

export function UsageDailyChart({ days, daily, metric, height }: UsageDailyChartProps) {
  const colors = useProviderColors();
  const chartDays = buildChartDays(days, daily, metric);
  const max = chartDays.reduce((peak, day) => Math.max(peak, day.total), 0);

  return (
    <View style={{ height }} className="flex-row items-end gap-px">
      {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
      {chartDays.map((day) => (
        <View
          key={day.day}
          style={{ height: max === 0 ? 0 : (day.total / max) * height }}
          className="flex-1 flex-col-reverse overflow-hidden rounded-t-sm"
        >
          {day.values.map((entry) => (
            <View
              key={entry.provider}
              style={{
                height: max === 0 ? 0 : (entry.value / max) * height,
                backgroundColor: colors[entry.provider],
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

export function UsageComparisonCostChart({
  days,
}: {
  readonly days: import("@t3tools/contracts").UsageComparison["days"];
}) {
  const { groups, max, daysPerGroup } = comparisonCostChart(days);
  return (
    <View
      className="gap-2 border-t border-border-subtle pt-3"
      accessibilityLabel="API-equivalent cost comparison"
    >
      <Text className="text-xs text-foreground-muted">
        {daysPerGroup === 1
          ? "Daily costs"
          : `Costs summed in groups of up to ${daysPerGroup} days; unknown days make the group unavailable.`}
      </Text>
      {groups.map((group) => (
        <View key={group.periodBStart} className="gap-1">
          <Text className="text-xs tabular-nums text-foreground-muted">
            A {group.periodAStart}–{group.periodAEnd} / B {group.periodBStart}–{group.periodBEnd}
          </Text>
          {(["A", "B"] as const).map((period) => {
            const cost = period === "A" ? group.periodA : group.periodB;
            return (
              <View key={period} className="flex-row items-center gap-2">
                <Text className="w-3 text-xs text-foreground-muted">{period}</Text>
                <View className="h-1.5 flex-1 overflow-hidden rounded bg-fill-subtle">
                  {cost === null ? null : (
                    <View
                      className={`h-full rounded ${period === "A" ? "bg-foreground-muted" : "bg-primary"}`}
                      style={{ width: `${max === 0 ? 0 : (cost / max) * 100}%` }}
                    />
                  )}
                </View>
                <Text className="w-20 text-right text-xs tabular-nums text-foreground-muted">
                  {cost === null ? "Not available" : formatUsd(cost)}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}
