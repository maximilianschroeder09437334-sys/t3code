import { useAtomValue } from "@effect/atom-react";
import {
  createComputeClaimEnvironmentAtoms,
  createComputeClaimRowsAtom,
  makeComputeClaimEnvironmentKey,
  type ComputeClaimEnvironmentSnapshot,
} from "@t3tools/client-runtime/state/compute-claim";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ComputeClaimRows } from "@t3tools/client-runtime/state/compute-claim-view";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ComputeClaimStopMode } from "@t3tools/contracts/computeClaim";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadShells } from "./threads";

const computeClaimEnvironment = createComputeClaimEnvironmentAtoms(connectionAtomRuntime);
const computeClaimRowsAtom = createComputeClaimRowsAtom({
  snapshotsAtom: computeClaimEnvironment.snapshots,
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
});

/** The compute claim of each environment, newest state live; a snapshot is null until it arrives. */
export function useComputeClaimSnapshots(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<ComputeClaimEnvironmentSnapshot> {
  return useAtomValue(
    computeClaimEnvironment.snapshots(makeComputeClaimEnvironmentKey(environmentIds)),
  );
}

/** Which row shows the claim of a subagent, which has no row of its own. */
export function useComputeClaimRows(environmentId: EnvironmentId): ComputeClaimRows {
  return useAtomValue(computeClaimRowsAtom(environmentId));
}

export function stopComputeClaim(
  environmentId: EnvironmentId,
  mode: ComputeClaimStopMode,
): Promise<unknown> {
  return runAtomCommand(appAtomRegistry, computeClaimEnvironment.stop, {
    environmentId,
    input: { mode },
  });
}

/** `untilMs` ends the gaming window at that time; omit it to hold until it is switched off. */
export function setComputeGaming(
  environmentId: EnvironmentId,
  enabled: boolean,
  untilMs?: number,
): Promise<unknown> {
  return runAtomCommand(appAtomRegistry, computeClaimEnvironment.setGaming, {
    environmentId,
    input: untilMs === undefined ? { enabled } : { enabled, until: untilMs },
  });
}
