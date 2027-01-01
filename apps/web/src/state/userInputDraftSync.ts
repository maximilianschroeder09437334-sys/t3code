import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import {
  onThreadRequestsResolved,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { UserInputDraftSyncPorts } from "@t3tools/client-runtime/state/user-input-draft-sync";
import { createUserInputDraftSyncClient } from "@t3tools/client-runtime/state/user-input-drafts";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftsSnapshot } from "@t3tools/contracts/userInputDrafts";
import { useEffect } from "react";
import { connectionAtomRuntime } from "../connection/runtime";
import { isInstalledWebApp } from "../lib/installedWebApp";
import { randomUUID } from "../lib/utils";
import { usePendingUserInputAnswers } from "../questionAttachments";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useServerConfigs } from "./entities";

const NO_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<UserInputDraftsSnapshot, never>()).pipe(
  Atom.withLabel("web:user-input-draft-sync:no-snapshot"),
);

const requestKeyOf = (target: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId: string;
}) => userInputDraftKey(target.environmentId, target.threadId, target.requestId);

export function createWebUserInputDraftSyncClient(
  portOverrides?: Partial<UserInputDraftSyncPorts>,
) {
  return createUserInputDraftSyncClient(connectionAtomRuntime, {
    registry: appAtomRegistry,
    sourceId: randomUUID(),
    readLocal: (target) =>
      usePendingUserInputAnswers.getState()[requestKeyOf(target)]?.[target.questionId],
    writeLocal: (target, answer) => {
      const requestKey = requestKeyOf(target);
      usePendingUserInputAnswers.setState((existing) => ({
        ...existing,
        [requestKey]: { ...existing[requestKey], [target.questionId]: answer },
      }));
    },
    ...(portOverrides ? { portOverrides } : {}),
  });
}

/**
 * An app window can be ended by the system and loses its session storage with it. Browser tabs
 * would overwrite each other's edits in one shared place, so each keeps its own.
 */
export const unsentEditStorage = (): Storage =>
  window.desktopBridge || isInstalledWebApp() ? window.localStorage : window.sessionStorage;

/** This tab's link to the environment's shared answer drafts. */
const userInputDraftClient = createWebUserInputDraftSyncClient({ storage: unsentEditStorage });
const userInputDraftAtoms = userInputDraftClient.atoms;
export const userInputDraftSync = userInputDraftClient.sync;

// Resolution can come from any device; each client clears what it sees resolve.
onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds, resolvedRequestIds }) =>
  userInputDraftSync.requestsResolved(
    environmentId,
    threadId,
    pendingRequestIds,
    resolvedRequestIds,
  ),
);

/** Keeps this tab's drafts level with the environment while a question composer is mounted. */
export function useUserInputDraftSyncMount(environmentId: EnvironmentId): void {
  const capabilities = useServerConfigs().get(environmentId)?.environment.capabilities;
  const supported = capabilities?.userInputDraftSync === true;
  const ordering = capabilities?.userInputDraftOrdering === true;
  const snapshot = useAtomValue(
    supported ? userInputDraftAtoms.snapshot({ environmentId, input: {} }) : NO_SNAPSHOT_ATOM,
  );
  const value = AsyncResult.getOrElse(snapshot, () => null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a server stream to local drafts
  useEffect(() => {
    userInputDraftSync.setEnabled(environmentId, supported, ordering);
    if (supported && value) userInputDraftSync.receive(environmentId, value);
  }, [environmentId, supported, ordering, value]);
}
