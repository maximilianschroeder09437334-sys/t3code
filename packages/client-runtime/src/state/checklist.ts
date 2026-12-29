import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ChecklistSnapshot } from "@t3tools/contracts/checklist";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export interface ChecklistEnvironmentSnapshot {
  readonly environmentId: EnvironmentId;
  /** Null until the server has sent the environment's checklist. */
  readonly snapshot: ChecklistSnapshot | null;
}

const ENVIRONMENT_KEY_SEPARATOR = "\u001f";

/** The key of `snapshots`: the environments in a fixed order, so equal sets share one atom. */
export function makeChecklistEnvironmentKey(environmentIds: ReadonlyArray<EnvironmentId>): string {
  return [...environmentIds].sort().join(ENVIRONMENT_KEY_SEPARATOR);
}

/** The shared checklist an environment's server streams, and the command that hides an item. */
export function createChecklistEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const snapshot = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:checklist:snapshot",
    tag: WS_METHODS.subscribeChecklist,
  });
  return {
    snapshot,
    /** Every listed environment's snapshot in one atom, so Home reads them with a single hook. */
    snapshots: Atom.family((environmentKey: string) =>
      Atom.make((get): ReadonlyArray<ChecklistEnvironmentSnapshot> => {
        if (environmentKey.length === 0) return [];
        return environmentKey.split(ENVIRONMENT_KEY_SEPARATOR).map((id) => {
          const environmentId = EnvironmentId.make(id);
          return {
            environmentId,
            snapshot: AsyncResult.getOrElse(
              get(snapshot({ environmentId, input: {} })),
              () => null,
            ),
          };
        });
      }),
    ),
    setHidden: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:checklist:set-hidden",
      tag: WS_METHODS.checklistSetHidden,
      scheduler,
      // Hiding is idempotent and each item has its own flag, but one write holds the file lock.
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
  };
}
