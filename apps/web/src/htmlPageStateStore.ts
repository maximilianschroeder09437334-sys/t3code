import type { HtmlRenderPageState } from "@t3tools/shared/htmlRender";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "t3code:html-page-state:v1";
const MAX_DOCUMENTS = 50;
const MAX_STATE_JSON_LENGTH = 256 * 1024;
const PERSIST_DEBOUNCE_MS = 500;

type StateStorage = Pick<Storage, "getItem" | "setItem">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isEmptyState = (state: HtmlRenderPageState) =>
  Object.keys(state.f).length === 0 && Object.keys(state.s).length === 0 && state.c === undefined;

/** One entry per HTML page, so the same page opened in chat and in a tab shares its state. */
export const htmlPageStateKey = (environmentId: string, attachmentId: string) =>
  `html:${environmentId}:${attachmentId}`;

function loadDocuments(storage: StateStorage | null): Array<[string, HtmlRenderPageState]> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null");
    if (!isRecord(parsed) || parsed.v !== 1 || !Array.isArray(parsed.docs)) return [];
    const documents: Array<[string, HtmlRenderPageState]> = [];
    for (const entry of parsed.docs) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1])) continue;
      const { f, s, c } = entry[1];
      if (isRecord(f) && isRecord(s))
        documents.push([entry[0], c === undefined ? { f, s } : { f, s, c }]);
    }
    return documents.slice(-MAX_DOCUMENTS);
  } catch {
    return [];
  }
}

/** Least recently used pages drop first; a page over the size cap loses its state instead. */
export function createHtmlPageStateStore(storage: StateStorage | null) {
  const documents = new Map(loadDocuments(storage));
  const resets = new Map<string, number>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, docs: [...documents] }));
    } catch {
      // Storage may be full or blocked; the state still lives for this session.
    }
  };
  const schedulePersist = () => {
    timer ??= setTimeout(flush, PERSIST_DEBOUNCE_MS);
  };

  return {
    flush,
    has: (key: string) => documents.has(key),
    read(key: string): HtmlRenderPageState | undefined {
      const state = documents.get(key);
      if (state === undefined) return undefined;
      documents.delete(key);
      documents.set(key, state);
      schedulePersist();
      return state;
    },
    write(key: string, state: HtmlRenderPageState) {
      documents.delete(key);
      if (!isEmptyState(state) && JSON.stringify(state).length <= MAX_STATE_JSON_LENGTH) {
        documents.set(key, state);
        for (const oldest of documents.keys()) {
          if (documents.size <= MAX_DOCUMENTS) break;
          documents.delete(oldest);
        }
      }
      schedulePersist();
    },
    /** Forgets the page's state and tells its mounted frames to reload clean. */
    reset(key: string) {
      documents.delete(key);
      resets.set(key, (resets.get(key) ?? 0) + 1);
      schedulePersist();
      for (const listener of listeners) listener();
    },
    resetCount: (key: string) => resets.get(key) ?? 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function browserStorage(): StateStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const store = createHtmlPageStateStore(browserStorage());
if (typeof window !== "undefined") window.addEventListener("pagehide", store.flush);

export const readHtmlPageState = store.read;
export const writeHtmlPageState = store.write;
export const hasHtmlPageState = store.has;
export const resetHtmlPageState = store.reset;

/** Changes when the page's state is reset, so a frame keyed on it remounts clean. */
export function useHtmlPageStateReset(key: string | undefined): number {
  return useSyncExternalStore(store.subscribe, () =>
    key === undefined ? 0 : store.resetCount(key),
  );
}
