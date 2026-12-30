import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/** The relay can grant write access after the connection itself has come back. */
export function installLiveActivityRetries(
  registry: AtomRegistry.AtomRegistry,
  input: {
    missed: Atom.Atom<ReadonlySet<EnvironmentId> | undefined>;
    connected: Atom.Atom<readonly EnvironmentId[]>;
    writable: (get: Atom.AtomContext, id: EnvironmentId) => boolean;
    retry: (ids: readonly EnvironmentId[]) => void;
  },
) {
  return registry.subscribe(
    Atom.make((get) => {
      const missed = get(input.missed);
      if (!missed) return [];
      return get(input.connected).filter((id) => missed.has(id) && input.writable(get, id));
    }),
    (ids) => {
      if (ids.length) input.retry(ids);
    },
    { immediate: true },
  );
}
