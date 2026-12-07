import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { homeStepSegments, type HomeStepState } from "./homeOnePageRows";
import { useGT } from "gt-react-native";

const SEGMENT_COLOR: Record<HomeStepState, string> = {
  done: "bg-adaptive-emerald-600-400",
  now: "bg-adaptive-sky-600-400",
  pending: "bg-subtle-strong",
};

/** One coloured segment per plan step; a long press (or tap) shows the step's name under the bar. */
export function HomeStepBar(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const segments = homeStepSegments(props.thread);
  const [shown, setShown] = useState<string | null>(null);
  if (segments.length === 0) return null;
  const shownSegment = segments.find((segment) => segment.key === shown);
  const toggle = (key: string) => setShown((current) => (current === key ? null : key));
  return (
    <View className="gap-0.5">
      <View accessibilityRole="list" accessibilityLabel={gt`Plan steps`} className="flex-row gap-1">
        {segments.map((segment) => (
          <Pressable
            key={segment.key}
            accessibilityRole="button"
            accessibilityLabel={gt`Step ${{ label: segment.label }}`}
            accessibilityState={{ selected: shown === segment.key }}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => toggle(segment.key)}
            onLongPress={() => setShown(segment.key)}
            className="h-4 min-w-0 flex-1 justify-center"
          >
            <View
              className={cn(
                "h-1.5 w-full rounded-full",
                SEGMENT_COLOR[segment.state],
                shown === segment.key && "opacity-80",
              )}
            />
          </Pressable>
        ))}
      </View>
      {shownSegment ? (
        <Text numberOfLines={2} className="text-xs text-foreground-secondary">
          {shownSegment.label}
        </Text>
      ) : null}
    </View>
  );
}
