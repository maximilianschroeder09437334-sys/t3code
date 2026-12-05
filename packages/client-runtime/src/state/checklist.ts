import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The shared checklist an environment's server streams, and the command that hides an item. */
export function createChecklistEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:checklist:snapshot",
      tag: WS_METHODS.subscribeChecklist,
    }),
    setHidden: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:checklist:set-hidden",
      tag: WS_METHODS.checklistSetHidden,
      scheduler,
      // Hiding is idempotent and each item has its own flag, but one write holds the file lock.
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
  };
}
