import { homeChainEntryText } from "@t3tools/client-runtime/state/homeDashboard";
import {
  filterPredecessorEntries,
  NO_PREDECESSORS_LABEL,
  PREDECESSOR_FILTER_MIN,
  type ThreadPredecessorEntry,
} from "@t3tools/client-runtime/state/thread-predecessors";
import { formatHistoryTimeLabel } from "@t3tools/client-runtime/state/threadHistoryTime";
import { T, useGT, useMessages } from "gt-react-native";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { type TextInputInstance, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SearchField } from "../../components/ui/SearchField";
import { useNowMinuteMs } from "../../lib/clock";

/**
 * The header's "Earlier threads" sheet (D578): newest handoff first, each row with its 12-hour date
 * and time, and a title filter once the chain is long. Mounted only while the sheet shows it.
 */
export function ThreadPredecessorSheetList(props: {
  readonly predecessors: ReadonlyArray<ThreadPredecessorEntry>;
  readonly renderRow: (label: string, detail: string | undefined, onPress: () => void) => ReactNode;
  readonly onPick: (entry: ThreadPredecessorEntry) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const now = new Date(useNowMinuteMs()).toISOString();
  const searchRef = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState("");
  const visible = useMemo(
    () => filterPredecessorEntries(props.predecessors, query),
    [props.predecessors, query],
  );
  if (props.predecessors.length === 0) {
    return (
      <AppText className="px-4 py-6 text-center text-sm text-foreground-muted">
        {NO_PREDECESSORS_LABEL}
      </AppText>
    );
  }
  return (
    <>
      {props.predecessors.length > PREDECESSOR_FILTER_MIN ? (
        <View className="flex-row px-4 pb-2">
          <SearchField
            inputRef={searchRef}
            autoFocus={false}
            accessibilityLabel={gt`Find an earlier thread`}
            clearAccessibilityLabel={gt`Clear earlier thread search`}
            placeholder={gt`Find an earlier thread`}
            value={query}
            onChangeText={setQuery}
          />
        </View>
      ) : null}
      {visible.length === 0 ? (
        <AppText className="px-4 py-6 text-center text-sm text-foreground-muted">
          <T>No earlier thread matches</T>
        </AppText>
      ) : (
        // Keyed by thread: successive chain threads often share a title.
        visible.map((entry) => (
          <Fragment key={`${entry.environmentId}:${entry.threadId}`}>
            {props.renderRow(
              homeChainEntryText(entry.title, entry.finishing, resolveMessage),
              formatHistoryTimeLabel(entry.history, now, undefined, resolveMessage) ?? undefined,
              () => props.onPick(entry),
            )}
          </Fragment>
        ))
      )}
    </>
  );
}
