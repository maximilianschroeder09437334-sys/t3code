import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useEffect } from "react";

import { useBrowserPointerStore } from "../browser/browserPointerStore";
import { useThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { readEnvironmentSupportsServerBrowser } from "../state/entities";

/**
 * A handoff successor opens with copies of its predecessor's side panels. The server clones the
 * browser tabs when it links the threads; this copies the layout around them, once, and never over
 * panels the successor already has.
 */
export function useInheritedPanels(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly predecessorThreadId: ThreadId | null;
}) {
  const { threadRef, predecessorThreadId } = input;
  const preview = useThreadPreviewState(threadRef);
  const awaitingTabList =
    threadRef !== null &&
    readEnvironmentSupportsServerBrowser(threadRef.environmentId) &&
    !preview.listLoaded;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- copies the predecessor's panel layout into the right panel store once the cloned tabs are known
  useEffect(() => {
    if (threadRef === null || predecessorThreadId === null || awaitingTabList) return;
    const predecessorRef = scopeThreadRef(threadRef.environmentId, predecessorThreadId);
    const clonedTabIds: Record<string, string> = {};
    for (const session of Object.values(preview.sessions)) {
      if (session.clonedFrom?.threadId === predecessorThreadId) {
        clonedTabIds[session.clonedFrom.tabId] = session.tabId;
      }
    }
    useRightPanelStore.getState().inheritFrom(predecessorRef, threadRef, clonedTabIds);
    const pointers = useBrowserPointerStore.getState();
    for (const [sourceTabId, clonedTabId] of Object.entries(clonedTabIds)) {
      const pointer = pointers.byTabId[sourceTabId];
      if (pointer !== undefined && pointers.byTabId[clonedTabId] === undefined) {
        pointers.apply({ ...pointer, tabId: clonedTabId, phase: "move" });
      }
    }
  }, [awaitingTabList, predecessorThreadId, preview.sessions, threadRef]);
}
