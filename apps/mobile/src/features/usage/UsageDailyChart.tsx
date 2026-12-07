import { useState } from "react";
import { Pressable, View } from "react-native";
import { Circle, Line, Path, Svg } from "react-native-svg";

import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { chartIndexAt, chartPointX } from "./usageChartGeometry";
import { useProviderColors } from "./usageProviders";
import { useGT } from "gt-react-native";

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
  /** The period whose details are open; tapping the graph picks one. */
  readonly selectedDay?: string | null;
  readonly onSelectDay?: (day: string) => void;
}

const PAD = 6;

/** A line graph of the period totals with one thin line per provider; a tap selects the nearest period. */
export function UsageDailyChart({
  days,
  daily,
  metric,
  height,
  selectedDay = null,
  onSelectDay,
}: UsageDailyChartProps) {
  const gt = useGT();
  const colors = useProviderColors();
  const [width, setWidth] = useState(0);
  const chartDays = buildChartDays(days, daily, metric);
  const max = chartDays.reduce((peak, day) => Math.max(peak, day.total), 0);
  const yOf = (value: number) =>
    max === 0 ? height - PAD : height - PAD - (value / max) * (height - PAD * 2);
  const line = (values: readonly number[]) =>
    values
      .map(
        (value, index) =>
          `${index === 0 ? "M" : "L"}${chartPointX(index, values.length, width)} ${yOf(value)}`,
      )
      .join(" ");
  const providers = chartDays[0]?.values.map((entry) => entry.provider) ?? [];
  const selectedIndex = chartDays.findIndex((day) => day.day === selectedDay);
  const totals = chartDays.map((day) => day.total);
  const lastX = chartPointX(totals.length - 1, totals.length, width);
  const firstX = chartPointX(0, totals.length, width);

  return (
    <Pressable
      accessibilityRole="adjustable"
      accessibilityLabel={gt`Usage graph. Tap a point for details.`}
      style={{ height }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onPress={(event) => {
        const index = chartIndexAt(event.nativeEvent.locationX, chartDays.length, width);
        const day = index === null ? undefined : chartDays[index]?.day;
        if (day !== undefined) onSelectDay?.(day);
      }}
    >
      <View pointerEvents="none" className="absolute inset-0">
        {width > 0 && totals.length > 0 ? (
          <Svg width={width} height={height}>
            <Path
              d={`${line(totals)} L${lastX} ${height - PAD} L${firstX} ${height - PAD} Z`}
              fill="#888888"
              opacity={0.14}
            />
            {providers.map((provider, providerIndex) => (
              <Path
                key={provider}
                d={line(chartDays.map((day) => day.values[providerIndex]?.value ?? 0))}
                stroke={colors[provider]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill="none"
              />
            ))}
            {selectedIndex >= 0 ? (
              <>
                <Line
                  x1={chartPointX(selectedIndex, totals.length, width)}
                  x2={chartPointX(selectedIndex, totals.length, width)}
                  y1={0}
                  y2={height}
                  stroke="#888888"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {providers.map((provider, providerIndex) => (
                  <Circle
                    key={provider}
                    cx={chartPointX(selectedIndex, totals.length, width)}
                    cy={yOf(chartDays[selectedIndex]?.values[providerIndex]?.value ?? 0)}
                    r={3.5}
                    fill={colors[provider]}
                  />
                ))}
              </>
            ) : null}
          </Svg>
        ) : null}
      </View>
    </Pressable>
  );
}
