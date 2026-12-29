import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";
import { useBrowserPointerStore } from "../browser/browserPointerStore";
import { useThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { readEnvironmentSupportsServerBrowser } from "../state/entities";

/** How long a successor waits for the server's browser-tab clones before copying the rest. */
const CLONE_WAIT_MS = 5_000;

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
  const [cloneWaitOver, setCloneWaitOver] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds the wait for browser clones the server may never send (skipped or failed clone)
  useEffect(() => {
    if (predecessorThreadId === null) return;
    const timer = setTimeout(() => setCloneWaitOver(true), CLONE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [predecessorThreadId]);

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
    // The clone lands after the thread link commits; copying before it would drop the browser tabs for good.
    const sourceHasBrowserTabs =
      useRightPanelStore
        .getState()
        .byThreadKey[scopedThreadKey(predecessorRef)]?.surfaces.some(
          (surface) => surface.kind === "preview" && surface.resourceId !== null,
        ) ?? false;
    if (sourceHasBrowserTabs && Object.keys(clonedTabIds).length === 0 && !cloneWaitOver) return;
    useRightPanelStore.getState().inheritFrom(predecessorRef, threadRef, clonedTabIds);
    const pointers = useBrowserPointerStore.getState();
    for (const [sourceTabId, clonedTabId] of Object.entries(clonedTabIds)) {
      const pointer = pointers.byTabId[sourceTabId];
      if (pointer !== undefined && pointers.byTabId[clonedTabId] === undefined) {
        pointers.apply({ ...pointer, tabId: clonedTabId, phase: "move" });
      }
    }
  }, [awaitingTabList, cloneWaitOver, predecessorThreadId, preview.sessions, threadRef]);
}
