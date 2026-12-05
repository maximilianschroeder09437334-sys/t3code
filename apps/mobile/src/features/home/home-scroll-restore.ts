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
  useSearchScrollRestoration(workspace?.state.tabs.threads.searchMode, () => {
    const saved = workspace?.state.tabs.threads.scrollOffset;
    if (saved !== undefined) scrollToSaved(saved, contentHeight.current);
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
        if (restoredInitial.current || height <= 0) return;
        restoredInitial.current = true;
        if (initialOffset > 0) scrollToSaved(initialOffset, height);
      },
    },
  ] as const;
}
