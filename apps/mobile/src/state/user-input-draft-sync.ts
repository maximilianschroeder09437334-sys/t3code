import { useAtomValue } from "@effect/atom-react";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { createUserInputDraftSyncClient } from "@t3tools/client-runtime/state/user-input-drafts";
import type { UserInputDraftSyncPorts } from "@t3tools/client-runtime/state/user-input-draft-sync";
import type { EnvironmentId, UserInputDraftsSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentServerConfig } from "./entities";
import { useEnvironmentConnection } from "./presentation";
import { userInputDraftsByRequestKeyAtom } from "./user-input-drafts";

const NO_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<UserInputDraftsSnapshot, never>()).pipe(
  Atom.withLabel("mobile:user-input-draft-sync:no-snapshot"),
);

const requestKeyOf = (target: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId: string;
}) => userInputDraftKey(target.environmentId, target.threadId, target.requestId);

export function createMobileUserInputDraftSyncClient(
  portOverrides?: Partial<UserInputDraftSyncPorts>,
) {
  return createUserInputDraftSyncClient(connectionAtomRuntime, {
    registry: appAtomRegistry,
    sourceId: uuidv4(),
    readLocal: (target) =>
      appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKeyOf(target)]?.[
        target.questionId
      ],
    writeLocal: (target, answer) => {
      const requestKey = requestKeyOf(target);
      const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
      appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
        ...current,
        [requestKey]: { ...current[requestKey], [target.questionId]: answer },
      });
    },
    ...(portOverrides ? { portOverrides } : {}),
  });
}

/** This device's link to the environment's shared answer drafts. */
const userInputDraftClient = createMobileUserInputDraftSyncClient({
  storage: () => {
    const store = (require("expo-sqlite/kv-store") as typeof import("expo-sqlite/kv-store"))
      .default;
    return {
      getItem: (key) => store.getItemSync(key),
      setItem: (key, value) => store.setItemSync(key, value),
      removeItem: (key) => store.removeItemSync(key),
    };
  },
});
const userInputDraftAtoms = userInputDraftClient.atoms;
export const userInputDraftSync = userInputDraftClient.sync;

/** Environments whose shared answers have arrived on the current connection. */
const receivedEnvironmentsAtom = Atom.make<ReadonlySet<EnvironmentId>>(
  new Set<EnvironmentId>(),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:user-input-draft-sync:received"));

/**
 * False until the environment's shared answers have arrived, or it is known not to share any.
 * False again while the connection is lost: another device may have changed them meanwhile.
 */
export function useUserInputDraftAnswersKnown(environmentId: EnvironmentId): boolean {
  const config = useEnvironmentServerConfig(environmentId);
  const received = useAtomValue(receivedEnvironmentsAtom).has(environmentId);
  return (
    received || (config !== null && config.environment.capabilities.userInputDraftSync !== true)
  );
}

/**
 * Keeps this device's drafts level with the environment while a surface that shows them is
 * mounted. Servers without the capability are left alone.
 */
export function useUserInputDraftSyncMount(environmentId: EnvironmentId | null): void {
  const supported =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.userInputDraftSync === true;
  const snapshot = useAtomValue(
    supported && environmentId !== null
      ? userInputDraftAtoms.snapshot({ environmentId, input: {} })
      : NO_SNAPSHOT_ATOM,
  );
  const value = AsyncResult.getOrElse(snapshot, () => null);
  const connected = useEnvironmentConnection(environmentId).connection?.phase === "connected";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a server stream to local drafts
  useEffect(() => {
    if (environmentId === null) return;
    userInputDraftSync.setEnabled(environmentId, supported);
    if (!supported || !value) return;
    userInputDraftSync.receive(environmentId, value);
    const received = appAtomRegistry.get(receivedEnvironmentsAtom);
    if (!received.has(environmentId))
      appAtomRegistry.set(receivedEnvironmentsAtom, new Set([...received, environmentId]));
  }, [environmentId, supported, value]);
  // After the effect above: a screen opened while disconnected starts from the last answers.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new connection sends the answers again
  useEffect(() => {
    if (environmentId === null || connected) return;
    const received = appAtomRegistry.get(receivedEnvironmentsAtom);
    if (received.has(environmentId))
      appAtomRegistry.set(
        receivedEnvironmentsAtom,
        new Set([...received].filter((id) => id !== environmentId)),
      );
  }, [environmentId, connected]);
}
