import type { HtmlRenderPageState } from "@t3tools/shared/htmlRender";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "t3code:html-page-state:v1";
const MAX_DOCUMENTS = 50;
const MAX_STATE_JSON_LENGTH = 256 * 1024;
/** All pages together; localStorage holds ~5 MB for the whole app. */
const MAX_TOTAL_JSON_LENGTH = 1024 * 1024;
const PERSIST_DEBOUNCE_MS = 500;

type StateStorage = Pick<Storage, "getItem" | "setItem">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isEmptyState = (state: HtmlRenderPageState) =>
  Object.keys(state.f).length === 0 && Object.keys(state.s).length === 0 && state.c === undefined;

/** One entry per HTML page, so the same page opened in chat and in a tab shares its state. */
export const htmlPageStateKey = (environmentId: string, attachmentId: string) =>
  `html:${environmentId}:${attachmentId}`;

export const isHtmlFilePath = (path: string) => /\.html?$/i.test(path);

/** A workspace file's page state; the path is relative to its workspace so projects stay apart. */
export function htmlFileStateKey(environmentId: string, workspaceRoot: string, path: string) {
  const root = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  const slashed = path.replaceAll("\\", "/");
  const relative = workspaceRelativeFilePath(slashed, root) ?? slashed.replace(/^(?:\.\/)+/, "");
  return `html-file:${environmentId}:${root}:${relative}`;
}

function loadDocuments(storage: StateStorage | null): Array<[string, HtmlRenderPageState]> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null");
    if (!isRecord(parsed) || parsed.v !== 1 || !Array.isArray(parsed.docs)) return [];
    const documents: Array<[string, HtmlRenderPageState]> = [];
    for (const entry of parsed.docs) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1])) continue;
      const { f, s, c, h } = entry[1];
      if (isRecord(f) && isRecord(s)) {
        documents.push([
          entry[0],
          {
            f,
            s,
            ...(c === undefined ? {} : { c }),
            ...(typeof h === "string" ? { h } : {}),
          },
        ]);
      }
    }
    return documents.slice(-MAX_DOCUMENTS);
  } catch {
    return [];
  }
}

/** Least recently used pages drop first; a page over the size cap loses its state instead. */
export function createHtmlPageStateStore(storage: StateStorage | null) {
  const documents = new Map<string, HtmlRenderPageState>();
  const sizes = new Map<string, number>();
  let totalSize = 0;
  const forget = (key: string) => {
    documents.delete(key);
    totalSize -= sizes.get(key) ?? 0;
    sizes.delete(key);
  };
  const remember = (key: string, state: HtmlRenderPageState, size: number) => {
    forget(key);
    documents.set(key, state);
    sizes.set(key, size);
    totalSize += size;
    for (const oldest of documents.keys()) {
      if (documents.size <= MAX_DOCUMENTS && totalSize <= MAX_TOTAL_JSON_LENGTH) break;
      forget(oldest);
    }
  };
  for (const [key, state] of loadDocuments(storage)) {
    remember(key, state, JSON.stringify(state).length);
  }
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
      remember(key, state, sizes.get(key) ?? 0);
      schedulePersist();
      return state;
    },
    write(key: string, state: HtmlRenderPageState) {
      forget(key);
      const size = isEmptyState(state) ? 0 : JSON.stringify(state).length;
      if (size > 0 && size <= MAX_STATE_JSON_LENGTH) remember(key, state, size);
      schedulePersist();
    },
    /** Forgets the page's state and tells its mounted frames to reload clean. */
    reset(key: string) {
      forget(key);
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
