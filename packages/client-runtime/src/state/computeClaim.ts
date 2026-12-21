import { EnvironmentId, WS_METHODS, type ComputeClaimSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export interface ComputeClaimEnvironmentSnapshot {
  readonly environmentId: EnvironmentId;
  /** Null until the server has sent the environment's claim. */
  readonly snapshot: ComputeClaimSnapshot | null;
}

const ENVIRONMENT_KEY_SEPARATOR = "\u001f";

/** The key of `snapshots`: the environments in a fixed order, so equal sets share one atom. */
export function makeComputeClaimEnvironmentKey(
  environmentIds: ReadonlyArray<EnvironmentId>,
): string {
  return [...environmentIds].sort().join(ENVIRONMENT_KEY_SEPARATOR);
}

/** The compute claim each server streams, and the commands that stop it or open the gaming window. */
export function createComputeClaimEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const snapshot = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:compute-claim:snapshot",
    tag: WS_METHODS.subscribeComputeClaim,
  });
  return {
    snapshot,
    snapshots: Atom.family((environmentKey: string) =>
      Atom.make((get): ReadonlyArray<ComputeClaimEnvironmentSnapshot> => {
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
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:compute-claim:stop",
      tag: WS_METHODS.computeClaimStop,
      scheduler,
      // A second press while the first is still messaging threads would send every message twice.
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
    setGaming: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:compute-claim:set-gaming",
      tag: WS_METHODS.computeClaimSetGaming,
      scheduler,
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
  };
}
