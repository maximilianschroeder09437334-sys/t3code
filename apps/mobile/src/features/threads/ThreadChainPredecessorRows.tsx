import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  formatThreadHistoryLabel,
  sortThreadsByHistory,
} from "@t3tools/client-runtime/state/threadHistoryTime";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";

/**
 * A chain's earlier threads under its "N threads" toggle (D578): newest finish first, each with
 * its 12-hour date and time. Mounted only while the chain is open, so the minute clock lives here.
 */
export function ThreadChainPredecessorRows(props: {
  readonly predecessors: ReadonlyArray<EnvironmentThreadShell>;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const resolveMessage = useMessages();
  const now = new Date(useNowMinuteMs()).toISOString();
  const ordered = useMemo(() => sortThreadsByHistory(props.predecessors), [props.predecessors]);
  return ordered.map((previous) => {
    const when = formatThreadHistoryLabel(previous, now, undefined, resolveMessage);
    return (
      <Pressable
        key={previous.id}
        accessibilityRole="button"
        onPress={() => props.onSelectThread(previous)}
        className="px-2 py-1.5 active:opacity-70"
      >
        <View className="flex-row items-baseline gap-2">
          <Text numberOfLines={1} className="flex-1 text-xs text-foreground-muted">
            {previous.title}
          </Text>
          {when !== null ? (
            <Text
              numberOfLines={1}
              className="shrink-0 text-xs tabular-nums text-foreground-muted"
              testID="thread-chain-predecessor-time"
            >
              {when}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  });
}
