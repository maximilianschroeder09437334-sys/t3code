import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { createUserInputDraftSyncClient } from "@t3tools/client-runtime/state/user-input-drafts";
import type { UserInputDraftSyncPorts } from "@t3tools/client-runtime/state/user-input-draft-sync";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftsSnapshot } from "@t3tools/contracts/userInputDrafts";
import { useEffect } from "react";
import { connectionAtomRuntime } from "../connection/runtime";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentServerConfig } from "./entities";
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a server stream to local drafts
  useEffect(() => {
    if (environmentId === null) return;
    userInputDraftSync.setEnabled(environmentId, supported);
    if (supported && value) userInputDraftSync.receive(environmentId, value);
  }, [environmentId, supported, value]);
}
