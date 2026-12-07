import { createThreadListEnvironmentsAtom as createSharedThreadListEnvironmentsAtom } from "@t3tools/client-runtime/state/thread-list-environments";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

export type { ThreadListProvider } from "@t3tools/client-runtime/state/thread-list-environments";

/** The shared thread-list environments plus which servers offer notification controls. */
export function createThreadListEnvironmentsAtom(
  configsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>,
  connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>,
) {
  const sharedAtom = createSharedThreadListEnvironmentsAtom(
    configsAtom,
    connectedEnvironmentIdsAtom,
  );
  let notificationControlEnvironmentIds = new Set<EnvironmentId>();
  let previousShared: Atom.Type<typeof sharedAtom> | undefined;
  let result:
    | (Atom.Type<typeof sharedAtom> & {
        readonly notificationControlEnvironmentIds: ReadonlySet<EnvironmentId>;
      })
    | undefined;
  return Atom.make((get) => {
    const shared = get(sharedAtom);
    const next = new Set<EnvironmentId>();
    for (const [id, config] of get(configsAtom)) {
      if (config.environment.capabilities.threadNotificationControls === true) next.add(id);
    }
    const sameIds =
      next.size === notificationControlEnvironmentIds.size &&
      [...next].every((id) => notificationControlEnvironmentIds.has(id));
    if (!sameIds) notificationControlEnvironmentIds = next;
    if (result === undefined || shared !== previousShared || !sameIds) {
      previousShared = shared;
      result = { ...shared, notificationControlEnvironmentIds };
    }
    return result;
  }).pipe(Atom.withLabel("thread-list-environments-mobile"));
}
