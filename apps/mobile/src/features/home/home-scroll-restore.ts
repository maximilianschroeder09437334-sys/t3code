import { useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from "react-native";

import { clampHomeScrollOffset } from "./home-scroll-offset";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";

/**
 * Keeps Home's scroll position across the workspace's tab state: the position is recorded as it
 * scrolls, restored when Home is mounted again, and put back when a search is cancelled, as the
 * Chats list did through the same workspace tab.
 */
export function useHomeScrollRestore() {
  const workspace = useWorkspaceTabs();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [initialOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const restoredInitial = useRef(false);
  const viewportHeight = useRef(0);
  const scrollToSaved = (saved: number, contentHeight: number) => {
    scrollRef.current?.scrollTo({
      y: clampHomeScrollOffset({ saved, contentHeight, viewportHeight: viewportHeight.current }),
      animated: false,
    });
  };
  const contentHeight = useRef(0);
  // Cancelling a search restores the offset while the short results are still laid out, which
  // would clamp it to the top; the offset is applied again once the full list has grown back.
  const pendingSearchRestore = useRef<number | null>(null);
  const restorePendingSearchOffset = () => {
    const saved = pendingSearchRestore.current;
    if (saved === null) return;
    scrollToSaved(saved, contentHeight.current);
    if (contentHeight.current - viewportHeight.current >= saved)
      pendingSearchRestore.current = null;
  };
  useSearchScrollRestoration(workspace?.state.tabs.threads.searchMode, () => {
    const saved = workspace?.state.tabs.threads.scrollOffset;
    if (saved === undefined) return;
    pendingSearchRestore.current = saved;
    restorePendingSearchOffset();
  });
  // The ref comes first and apart from the handlers, which read it only when they run.
  return [
    scrollRef,
    {
      onLayout: (height: number) => {
        viewportHeight.current = height;
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        workspace?.recordScrollOffset("threads", Math.max(0, event.nativeEvent.contentOffset.y));
      },
      onContentSizeChange: (height: number) => {
        contentHeight.current = height;
        // One retry only, so later list growth never moves a list the user has scrolled since.
        if (pendingSearchRestore.current !== null && height > 0) {
          restorePendingSearchOffset();
          pendingSearchRestore.current = null;
        }
        if (restoredInitial.current || height <= 0) return;
        restoredInitial.current = true;
        if (initialOffset > 0) scrollToSaved(initialOffset, height);
      },
    },
  ] as const;
}
