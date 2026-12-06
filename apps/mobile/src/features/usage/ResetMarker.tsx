import type { ServerProviderResetCredits, ServerProviderUsageWindow } from "@t3tools/contracts";
import type { UsageResetPlan } from "@t3tools/contracts";
import {
  formatResetMarkerLabel,
  plannedPaceRemainingPercent,
  plannedResetAt,
} from "@t3tools/shared/usageLimits";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export interface ResetMarkerSpec {
  readonly at: number;
  readonly percent: number;
  readonly label: string;
}

/** Where a scheduled reset marks this window, or null when the plan does not reset this limit. */
export function resetMarkerFor(
  window: ServerProviderUsageWindow,
  plan: UsageResetPlan | undefined,
  credits: ServerProviderResetCredits | undefined,
  now: number,
): ResetMarkerSpec | null {
  const at = plannedResetAt(window, plan, now, credits);
  if (at === null) return null;
  const percent = plannedPaceRemainingPercent(window, at, now);
  return percent === null ? null : { at, percent, label: formatResetMarkerLabel(at) };
}

/**
 * The red scheduled-reset marker: a line across the bar and a "Reset Tue 09:00" label under it.
 * The parent must be positioned and as wide as the bar; the label hangs below the parent.
 */
export function ResetMarker(props: { readonly percent: number; readonly label: string }) {
  const at = Math.max(0, Math.min(100, props.percent));
  const alignEnd = at > 70;
  return (
    <View pointerEvents="none" testID="reset-marker" className="absolute inset-0 z-10">
      <View
        className="absolute -top-1 -bottom-1 w-1 rounded-sm bg-red-500"
        style={{ left: `${at}%`, marginLeft: -2 }}
      />
      <View
        className="absolute top-full mt-1.5"
        style={alignEnd ? { right: 0 } : { left: `${at}%`, marginLeft: at < 14 ? 0 : -12 }}
      >
        <View className="rounded-md bg-red-500 px-1.5 py-0.5">
          <Text className="text-[10px] leading-3 font-t3-bold tabular-nums text-white">
            {props.label}
          </Text>
        </View>
      </View>
    </View>
  );
}
