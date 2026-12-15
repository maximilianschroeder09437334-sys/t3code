import type { ThreadId } from "@t3tools/contracts";
import { homeChainEntryText } from "@t3tools/client-runtime/state/homeDashboard";
import { formatHistoryTimeLabel } from "@t3tools/client-runtime/state/threadHistoryTime";
import {
  filterPredecessorEntries,
  NO_PREDECESSORS_LABEL,
  PREDECESSOR_FILTER_MIN,
  type ThreadPredecessorEntry,
} from "@t3tools/client-runtime/state/thread-predecessors";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";

/**
 * The header's earlier-threads list (D578): newest handoff first, each with its date and 12-hour
 * time. Mounted only while the popover is open, so the minute clock and filter live here.
 */
export function ThreadPredecessorList(props: {
  readonly predecessors: ReadonlyArray<ThreadPredecessorEntry>;
  readonly onPick: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const nowMinute = useNowMinute();
  const now = `${nowMinute}:00.000Z`;
  const [query, setQuery] = useState("");
  const visible = filterPredecessorEntries(props.predecessors, query);
  return (
    <>
      {props.predecessors.length > PREDECESSOR_FILTER_MIN ? (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={gt`Find an earlier thread`}
          aria-label={gt`Find an earlier thread`}
          data-testid="thread-predecessors-filter"
          className="mb-1 w-full rounded-sm border border-input bg-background px-1.5 py-1 text-sm outline-hidden placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      ) : null}
      <ul
        aria-label={gt`Earlier threads`}
        className="flex max-h-96 w-full flex-col overflow-y-auto text-sm"
      >
        {props.predecessors.length === 0 ? (
          <li className="px-1 py-1 text-muted-foreground">{NO_PREDECESSORS_LABEL}</li>
        ) : visible.length === 0 ? (
          <li className="px-1 py-1 text-muted-foreground">
            <T>No earlier thread matches</T>
          </li>
        ) : (
          visible.map((entry) => {
            const when = formatHistoryTimeLabel(entry.history, now, undefined, resolveMessage);
            return (
              <li key={entry.threadId}>
                <button
                  type="button"
                  className="block w-full rounded-sm px-1 py-1 text-left hover:bg-accent hover:text-accent-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => props.onPick(entry.threadId)}
                >
                  <span className="block truncate">
                    {homeChainEntryText(entry.title, entry.finishing, resolveMessage)}
                  </span>
                  {when !== null ? (
                    <span
                      className="block truncate text-xs text-muted-foreground"
                      data-testid="thread-predecessor-time"
                    >
                      {when}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </>
  );
}
