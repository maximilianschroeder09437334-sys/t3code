import {
  formatResetMarkerLabel,
  resetTickOffset,
  type ResetMarkers,
} from "@t3tools/shared/usageLimits";
import { announcedResetLabel } from "@t3tools/shared/usageLimitsCopy";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function ResetMarker({ marker }: { readonly marker: ResetMarkers }) {
  const m = useMessages();
  return (
    <View pointerEvents="none" className="absolute inset-0 z-10">
      {(["planned", "announced"] as const).map((kind) => {
        const point = marker[kind];
        if (!point) return null;
        const announced = kind === "announced";
        const color = announced ? "bg-orange-400" : "bg-red-500";
        return (
          <View
            key={kind}
            testID={announced ? "announced-reset-marker" : "reset-marker"}
            className="absolute inset-0"
          >
            <View
              className={`absolute -top-1 -bottom-1 w-1 rounded-sm ${color}`}
              style={{ left: `${point.percent}%`, marginLeft: resetTickOffset(marker, kind) - 2 }}
            />
            <View
              className={`absolute top-full max-w-full rounded-md px-1.5 py-0.5 ${color}`}
              style={{
                marginTop: announced && marker.both ? 26 : 6,
                ...(point.percent > 50 ? { right: 0 } : { left: 0 }),
              }}
            >
              <Text
                className={`text-[10px] leading-3 font-t3-bold tabular-nums ${announced ? "text-black" : "text-white"}`}
              >
                {announced ? announcedResetLabel(point.at, m) : formatResetMarkerLabel(point.at)}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
