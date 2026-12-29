import type {
  PreviewEvent,
  PreviewListResult,
  PreviewSessionSnapshot,
} from "@t3tools/contracts/preview";

export interface ThreadPreviewTabs {
  readonly serverEpoch: string | null;
  readonly revision: number;
  readonly sessions: ReadonlyArray<PreviewSessionSnapshot>;
  readonly listed: boolean;
  /** Why the latest tab list failed; cleared by the next successful list. */
  readonly listError: string | null;
}

export const EMPTY_TABS: ThreadPreviewTabs = {
  serverEpoch: null,
  revision: 0,
  sessions: [],
  listed: false,
  listError: null,
};

const MAX_REPLAY_EVENTS = 200;

export function applyPreviewEvent(
  current: ThreadPreviewTabs,
  event: PreviewEvent,
): ThreadPreviewTabs {
  if (event.revision <= current.revision) return current;
  const index = current.sessions.findIndex((session) => session.tabId === event.tabId);
  const sessions = [...current.sessions];
  if (event.type === "closed") {
    if (index !== -1) sessions.splice(index, 1);
  } else if (event.type === "failed") {
    const existing = sessions[index];
    if (existing) {
      sessions[index] = {
        ...existing,
        navStatus: {
          _tag: "LoadFailed",
          url: event.url,
          title: event.title,
          code: event.code,
          description: event.description,
        },
        canGoBack: event.canGoBack ?? existing.canGoBack,
        canGoForward: event.canGoForward ?? existing.canGoForward,
        updatedAt: event.createdAt,
      };
    }
  } else {
    sessions[index === -1 ? sessions.length : index] = event.snapshot;
  }
  return { ...current, serverEpoch: event.serverEpoch, revision: event.revision, sessions };
}

/**
 * Keeps one thread's browser tabs in step with the server: a list is the baseline and every
 * later event (opened, navigated, closed on any device) is applied on top of it. Each method
 * returns the new tabs when they changed, or null when nothing did.
 */
export function createPreviewTabsModel() {
  let state = EMPTY_TABS;
  // Lists can land after events they predate; replay newer events on each list.
  let list: PreviewListResult | null = null;
  let events: ReadonlyArray<PreviewEvent> = [];
  const set = (next: ThreadPreviewTabs) => {
    if (next === state) return null;
    state = next;
    return next;
  };
  return {
    get state() {
      return state;
    },
    applyList(result: PreviewListResult) {
      if (list?.serverEpoch === result.serverEpoch && result.revision < list.revision) return null;
      list = result;
      events = events.filter(
        (event) => event.serverEpoch === result.serverEpoch && event.revision > result.revision,
      );
      return set(
        events.reduce<ThreadPreviewTabs>(applyPreviewEvent, {
          ...result,
          listed: true,
          listError: null,
        }),
      );
    },
    /** `needsList` means the event came from a restarted server, so only a fresh list is right. */
    applyEvent(event: PreviewEvent): {
      readonly tabs: ThreadPreviewTabs | null;
      readonly needsList: boolean;
    } {
      if (list?.serverEpoch === event.serverEpoch && event.revision <= list.revision) {
        return { tabs: null, needsList: false };
      }
      events = [...events.slice(1 - MAX_REPLAY_EVENTS), event];
      if (state.serverEpoch !== null && event.serverEpoch !== state.serverEpoch) {
        return { tabs: null, needsList: true };
      }
      return { tabs: set(applyPreviewEvent(state, event)), needsList: false };
    },
    failList(message: string) {
      return set({ ...state, listError: message });
    },
    /** A new list request is in flight; drop the old error so the UI shows progress again. */
    retryList() {
      return state.listError === null ? null : set({ ...state, listError: null });
    },
  };
}
