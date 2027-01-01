import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { createUserInputDraftSyncClient } from "@t3tools/client-runtime/state/user-input-drafts";
import type { UserInputDraftSyncPorts } from "@t3tools/client-runtime/state/user-input-draft-sync";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect } from "react";
import { connectionAtomRuntime } from "../connection/runtime";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentServerConfig } from "./entities";
import { useEnvironmentConnection } from "./presentation";
import { userInputDraftsByRequestKeyAtom } from "./user-input-drafts";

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

const receivedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile:user-input-draft-sync:received:${environmentId}`),
  ),
);

// Home cards and the thread can all observe the same stream. Only the first observer starts
// a subscription and only the last one invalidates it on leaving.
const subscriptions = new Map<
  EnvironmentId,
  {
    observers: number;
    connected: boolean;
    unsubscribe: () => void;
  }
>();

function observeAnswers(environmentId: EnvironmentId) {
  let subscription = subscriptions.get(environmentId);
  if (!subscription) {
    const atom = userInputDraftAtoms.snapshot({ environmentId, input: {} });
    const cached = appAtomRegistry.get(atom);
    let previous = AsyncResult.getOrElse(cached, () => null);
    // The stream can outlive its screens. Request a fresh emission even on a quick return.
    if (!AsyncResult.isInitial(cached)) appAtomRegistry.refresh(atom);
    const unsubscribe = appAtomRegistry.subscribe(
      atom,
      (snapshot) => {
        // Live streams always wait for the next chunk. Refresh reuses the last value,
        // whereas a new RPC snapshot has its own identity even when its contents match.
        if (!AsyncResult.isSuccess(snapshot) || snapshot.value === previous) return;
        previous = snapshot.value;
        userInputDraftSync.receive(environmentId, snapshot.value);
        appAtomRegistry.set(receivedAtom(environmentId), true);
      },
      { immediate: true },
    );
    subscription = { observers: 0, connected: false, unsubscribe };
    subscriptions.set(environmentId, subscription);
  }
  const active = subscription;
  active.observers++;
  return () => {
    if (--active.observers > 0) return;
    active.unsubscribe();
    subscriptions.delete(environmentId);
    appAtomRegistry.set(receivedAtom(environmentId), false);
  };
}

/**
 * False until the environment's shared answers have arrived, or it is known not to share any.
 * False again while the connection is lost: another device may have changed them meanwhile.
 */
export function useUserInputDraftAnswersKnown(environmentId: EnvironmentId): boolean {
  const config = useEnvironmentServerConfig(environmentId);
  const received = useAtomValue(receivedAtom(environmentId));
  return (
    received || (config !== null && config.environment.capabilities.userInputDraftSync !== true)
  );
}

/**
 * Keeps this device's drafts level with the environment while a surface that shows them is
 * mounted. Servers without the capability are left alone.
 */
export function useUserInputDraftSyncMount(environmentId: EnvironmentId | null): void {
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;
  const supported = capabilities?.userInputDraftSync === true;
  const ordering = capabilities?.userInputDraftOrdering === true;
  const connected = useEnvironmentConnection(environmentId).connection?.phase === "connected";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a server stream to local drafts
  useEffect(() => {
    if (environmentId === null) return;
    userInputDraftSync.setEnabled(environmentId, supported, ordering);
    if (supported) return observeAnswers(environmentId);
  }, [environmentId, supported, ordering]);
  // Invalidate once per disconnect. A fresh snapshot can precede the connected phase.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new connection sends the answers again
  useEffect(() => {
    if (environmentId === null || !supported) return;
    const active = subscriptions.get(environmentId);
    if (!active || active.connected === connected) return;
    active.connected = connected;
    if (!connected) appAtomRegistry.set(receivedAtom(environmentId), false);
  }, [environmentId, supported, connected]);
}
