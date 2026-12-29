import type { LegendListRef } from "@legendapp/list/react";
import { useEffect, useRef, type RefObject } from "react";

import { resolveTimelineItemReveal, type MessagesTimelineRow } from "./MessagesTimeline.logic";

const ITEM_REVEAL_VIEW_OFFSET = 96;

/** Scrolls an `?item=` link's row into view once per list and item, paging in history first. */
export function useTimelineItemReveal(input: {
  readonly itemId: string | null;
  readonly listKey: string;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly entries: ReadonlyArray<{ readonly id: string }>;
  readonly listReady: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly historyControls?:
    | {
        readonly hasMoreHistory: boolean;
        readonly loading: boolean;
        readonly error: string | null;
        readonly onLoadEarlier: (throughEntryId?: string) => void;
      }
    | undefined;
}) {
  const { itemId, listKey, rows, entries, listReady, listRef, historyControls } = input;
  const revealRef = useRef<{
    listKey: string;
    itemId: string;
    revealed: boolean;
    cursors: Set<string>;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list to an ?item= link's row after commit, paging in earlier history until it loads
  useEffect(() => {
    if (itemId === null) {
      // Settings and Usage drop ?item= while open; only an unfinished reveal may start over.
      if (revealRef.current?.revealed !== true) revealRef.current = null;
      return;
    }
    if (revealRef.current?.listKey !== listKey || revealRef.current.itemId !== itemId) {
      revealRef.current = { listKey, itemId, revealed: false, cursors: new Set() };
    }
    const reveal = revealRef.current;
    if (reveal.revealed) return;
    const step = resolveTimelineItemReveal({
      itemId,
      rows,
      entries,
      listReady,
      history: historyControls,
    });
    if (step.kind === "scroll") {
      reveal.revealed = true;
      void listRef.current?.scrollToIndex({
        index: step.index,
        animated: false,
        viewOffset: ITEM_REVEAL_VIEW_OFFSET,
      });
      return;
    }
    if (step.kind !== "load-earlier" || historyControls === undefined) return;
    const cursor = entries[0]?.id ?? "first";
    if (reveal.cursors.has(cursor)) return;
    reveal.cursors.add(cursor);
    historyControls.onLoadEarlier(itemId);
  }, [itemId, listKey, rows, entries, listReady, listRef, historyControls]);
}
