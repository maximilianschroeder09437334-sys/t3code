import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { PREVIEW_STREAM_BASE_PATH } from "@t3tools/client-runtime/preview/server-browser-stream";
import { createPreviewEnvironmentAtoms } from "@t3tools/client-runtime/state/preview";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { connectionAtomRuntime } from "../connection/runtime";
import { browserOpenErrorMessage } from "../features/browser/browserTabs";
import { createPreviewTabsModel, EMPTY_TABS, type ThreadPreviewTabs } from "./previewTabsModel";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

export const previewEnvironment = createPreviewEnvironmentAtoms(connectionAtomRuntime);

const emptyTabsAtom = Atom.make(EMPTY_TABS).pipe(Atom.withLabel("mobile-preview-tabs:empty"));

const PREVIEW_TABS_IDLE_TTL_MS = 5 * 60_000;
const threadPreviewTabsAtom = Atom.family((threadKey: string) => {
  const ref = parseScopedThreadKey(threadKey);
  if (ref === null) return emptyTabsAtom;
  const listAtom = previewEnvironment.list({
    environmentId: ref.environmentId,
    input: { threadId: ref.threadId },
  });
  const eventsAtom = previewEnvironment.events({ environmentId: ref.environmentId, input: {} });
  return Atom.make((get) => {
    let disposed = false;
    let sawLiveList = false;
    let eventsDown = false;
    const model = createPreviewTabsModel();
    const publish = (next: ThreadPreviewTabs | null) => {
      if (next !== null) get.setSelf(next);
    };
    get.addFinalizer(() => {
      disposed = true;
    });
    get.subscribe(listAtom, (result) => {
      if (result.waiting && AsyncResult.isFailure(result)) {
        publish(model.retryList());
        return;
      }
      if (AsyncResult.isFailure(result)) {
        // An unreachable server must not leave the panel on "Connecting" forever.
        publish(model.failList(browserOpenErrorMessage(Cause.squash(result.cause))));
        return;
      }
      if (AsyncResult.isSuccess(result)) {
        sawLiveList = true;
        publish(model.applyList(result.value));
      }
    });
    get.subscribe(eventsAtom, (result) => {
      if (AsyncResult.isFailure(result)) {
        eventsDown = true;
        return;
      }
      if (!AsyncResult.isSuccess(result)) return;
      // Events sent while the stream was down are gone; only a fresh list restores them.
      if (eventsDown) {
        eventsDown = false;
        get.refresh(listAtom);
      }
      if (result.value.threadId !== ref.threadId) return;
      const applied = model.applyEvent(result.value);
      if (applied.needsList) get.refresh(listAtom);
      else publish(applied.tabs);
    });
    get.mount(listAtom);
    get.mount(eventsAtom);
    const cached = get.once(listAtom);
    if (AsyncResult.isSuccess(cached)) model.applyList(cached.value);
    if (!sawLiveList && !AsyncResult.isInitial(cached) && !cached.waiting) {
      queueMicrotask(() => {
        if (disposed || sawLiveList) return;
        const current = get.once(listAtom);
        if (!AsyncResult.isInitial(current) && !current.waiting) get.refresh(listAtom);
      });
    }
    return model.state;
  }).pipe(
    Atom.setIdleTTL(PREVIEW_TABS_IDLE_TTL_MS),
    Atom.withLabel(`mobile-preview-tabs:${threadKey}`),
  );
});

interface ServerBrowserTabs {
  readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
  readonly loaded: boolean;
  readonly listError: string | null;
}

const sameServerBrowserTabs = (previous: ServerBrowserTabs, next: ServerBrowserTabs) =>
  previous.loaded === next.loaded &&
  previous.listError === next.listError &&
  previous.tabs.length === next.tabs.length &&
  previous.tabs.every((tab, index) => tab === next.tabs[index]);

// A list or event that leaves the thread's server tabs as they were notifies no one, so the
// thread screen does not re-render each time it reads the list again.
export const serverBrowserTabsAtom = Atom.family((threadKey: string) =>
  Atom.make((get): ServerBrowserTabs => {
    const tabs = get(threadPreviewTabsAtom(threadKey));
    return {
      tabs: tabs.sessions.filter((session) => session.runtime === "server"),
      loaded: tabs.listed,
      listError: tabs.listError,
    };
  }).pipe(Atom.withEquality(sameServerBrowserTabs), Atom.setIdleTTL(1_000)),
);
const emptyServerBrowserTabsAtom = Atom.make<ServerBrowserTabs>({
  tabs: [],
  loaded: false,
  listError: null,
});
const serverBrowserTabCountAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => get(serverBrowserTabsAtom(threadKey)).tabs.length),
);
const noServerBrowserTabsAtom = Atom.make(0);

export function useThreadServerBrowserTabs(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
}): ServerBrowserTabs {
  return useAtomValue(
    input.enabled
      ? serverBrowserTabsAtom(
          scopedThreadKey({ environmentId: input.environmentId, threadId: input.threadId }),
        )
      : emptyServerBrowserTabsAtom,
  );
}

/** How many server browser tabs the thread has, for screens that only show the count. */
export function useThreadServerBrowserTabCount(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
}): number {
  return useAtomValue(
    input.enabled
      ? serverBrowserTabCountAtom(
          scopedThreadKey({ environmentId: input.environmentId, threadId: input.threadId }),
        )
      : noServerBrowserTabsAtom,
  );
}

/** Asks the server for this thread's tabs again, e.g. after an open or a failed first list. */
export function refreshThreadServerBrowserTabs(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  appAtomRegistry.refresh(
    previewEnvironment.list({
      environmentId: input.environmentId,
      input: { threadId: input.threadId },
    }),
  );
}

// The earliest time the next access request may go out.
const previewStreamNotBeforeAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(0).pipe(Atom.withLabel(`mobile-preview-stream-retry:${environmentId}`)),
);

const previewStreamAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      const notBefore = get(previewStreamNotBeforeAtom(environmentId));
      if (prepared === null) return Effect.never;
      const resolve = resolveDeviceHubAccess({ prepared, hubBasePath: PREVIEW_STREAM_BASE_PATH });
      // A recompute interrupts the wait, so only the newest retry resolves.
      const wait = notBefore - Date.now();
      return wait > 0 ? Effect.andThen(Effect.sleep(wait), resolve) : resolve;
    })
    .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`mobile-preview-stream-access:${environmentId}`)),
);

/** Resolves fresh stream access once `delayMs` has passed. */
function retryPreviewStreamAccess(environmentId: EnvironmentId, delayMs: number) {
  appAtomRegistry.set(previewStreamNotBeforeAtom(environmentId), Date.now() + delayMs);
}

export function usePreviewStreamAccess(environmentId: EnvironmentId) {
  const prepared = usePreparedConnection(environmentId);
  const query = useEnvironmentQuery(previewStreamAccessAtom(environmentId));
  const access = query.data && query.error === null && Option.isSome(prepared) ? query.data : null;
  return {
    access,
    error: query.error,
    refresh: query.refresh,
    retryAfter: (delayMs: number) => retryPreviewStreamAccess(environmentId, delayMs),
  };
}
