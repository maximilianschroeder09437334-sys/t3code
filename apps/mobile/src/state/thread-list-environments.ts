import * as Atom from "effect/reactivity/Atom";
import { createThreadListEnvironmentsAtom as createSharedThreadListEnvironmentsAtom } from "@t3tools/client-runtime/state/thread-list-environments";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";

export type { ThreadListProvider } from "@t3tools/client-runtime/state/thread-list-environments";

/** The shared thread-list environments plus which servers offer notification controls and Auto snooze. */
export function createThreadListEnvironmentsAtom(
  configsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>,
  connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>,
) {
  const sharedAtom = createSharedThreadListEnvironmentsAtom(
    configsAtom,
    connectedEnvironmentIdsAtom,
  );
  let notificationControlEnvironmentIds = new Set<EnvironmentId>();
  let autoSnoozeEnvironmentIds = new Set<EnvironmentId>();
  let previousShared: Atom.Type<typeof sharedAtom> | undefined;
  let result:
    | (Atom.Type<typeof sharedAtom> & {
        readonly notificationControlEnvironmentIds: ReadonlySet<EnvironmentId>;
        readonly autoSnoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
      })
    | undefined;
  return Atom.make((get) => {
    const shared = get(sharedAtom);
    const nextNotificationControls = new Set<EnvironmentId>();
    const nextAutoSnooze = new Set<EnvironmentId>();
    for (const [id, config] of get(configsAtom)) {
      const { capabilities } = config.environment;
      if (capabilities.threadNotificationControls === true) nextNotificationControls.add(id);
      if (capabilities.threadAutoSnooze === true) nextAutoSnooze.add(id);
    }
    const sameNotificationControls = sameIds(
      notificationControlEnvironmentIds,
      nextNotificationControls,
    );
    const sameAutoSnooze = sameIds(autoSnoozeEnvironmentIds, nextAutoSnooze);
    if (!sameNotificationControls) notificationControlEnvironmentIds = nextNotificationControls;
    if (!sameAutoSnooze) autoSnoozeEnvironmentIds = nextAutoSnooze;
    if (
      result === undefined ||
      shared !== previousShared ||
      !sameNotificationControls ||
      !sameAutoSnooze
    ) {
      previousShared = shared;
      result = { ...shared, notificationControlEnvironmentIds, autoSnoozeEnvironmentIds };
    }
    return result;
  }).pipe(Atom.withLabel("thread-list-environments-mobile"));
}

function sameIds(left: ReadonlySet<EnvironmentId>, right: ReadonlySet<EnvironmentId>) {
  return left.size === right.size && [...left].every((id) => right.has(id));
}
