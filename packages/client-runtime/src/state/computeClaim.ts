import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ComputeClaimSnapshot } from "@t3tools/contracts/computeClaim";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import { runningClaims, type ComputeClaimRows } from "./computeClaimView.ts";
import { sameData } from "./sameData.ts";
import { resolveListedAncestorThreadRef } from "./threadShell.ts";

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

/**
 * Which row shows the claim of a thread that has none, per environment: a subagent's claim shows on
 * its nearest listed ancestor. One atom per environment, so rows re-render only when that changes.
 */
export function createComputeClaimRowsAtom(input: {
  readonly snapshotsAtom: (
    environmentKey: string,
  ) => Atom.Atom<ReadonlyArray<ComputeClaimEnvironmentSnapshot>>;
  readonly threadShellsAtom: Atom.Atom<Parameters<typeof resolveListedAncestorThreadRef>[1]>;
}) {
  return Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ComputeClaimRows => {
      const [entry] = get(input.snapshotsAtom(makeComputeClaimEnvironmentKey([environmentId])));
      const claims = runningClaims(entry?.snapshot ?? null);
      const rows: Record<string, string> = {};
      // The thread list is read only while something is claimed.
      for (const { threadId } of claims) {
        if (threadId === null) continue;
        const ref = { environmentId, threadId: ThreadId.make(threadId) };
        const row = resolveListedAncestorThreadRef(ref, get(input.threadShellsAtom));
        // A row reads its own machine's claims only.
        if (row.environmentId === environmentId && row.threadId !== threadId) {
          rows[threadId] = row.threadId;
        }
      }
      return rows;
    }).pipe(
      Atom.withEquality<ComputeClaimRows>(sameData),
      Atom.withLabel(`environment-data:compute-claim:rows:${environmentId}`),
    ),
  );
}
