import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { PREVIEW_STREAM_BASE_PATH } from "@t3tools/client-runtime/preview/server-browser-stream";
import { createPreviewEnvironmentAtoms } from "@t3tools/client-runtime/state/preview";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { browserOpenErrorMessage } from "../features/browser/browserTabs";
import { createPreviewTabsModel, EMPTY_TABS, type ThreadPreviewTabs } from "./previewTabsModel";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

export const previewEnvironment = createPreviewEnvironmentAtoms(connectionAtomRuntime);

const emptyTabsAtom = Atom.make(EMPTY_TABS).pipe(Atom.withLabel("mobile-preview-tabs:empty"));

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
      if (AsyncResult.isSuccess(result)) publish(model.applyList(result.value));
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
    queueMicrotask(() => {
      if (!disposed) get.refresh(listAtom);
    });
    return model.state;
  }).pipe(Atom.setIdleTTL(1_000), Atom.withLabel(`mobile-preview-tabs:${threadKey}`));
});

export function useThreadServerBrowserTabs(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
}) {
  const tabs = useAtomValue(
    input.enabled
      ? threadPreviewTabsAtom(
          scopedThreadKey({ environmentId: input.environmentId, threadId: input.threadId }),
        )
      : emptyTabsAtom,
  );
  const sessions = tabs.sessions.filter((session) => session.runtime === "server");
  return { tabs: sessions, loaded: tabs.listed, listError: tabs.listError };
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
