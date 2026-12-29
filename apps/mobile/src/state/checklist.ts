import { useAtomValue } from "@effect/atom-react";
import {
  createChecklistEnvironmentAtoms,
  makeChecklistEnvironmentKey,
  type ChecklistEnvironmentSnapshot,
} from "@t3tools/client-runtime/state/checklist";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";

export const checklistEnvironment = createChecklistEnvironmentAtoms(connectionAtomRuntime);

/** The shared checklist of each environment, newest state live; a snapshot is null until it arrives. */
export function useChecklistSnapshots(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<ChecklistEnvironmentSnapshot> {
  return useAtomValue(checklistEnvironment.snapshots(makeChecklistEnvironmentKey(environmentIds)));
}

export function setChecklistItemHidden(
  environmentId: EnvironmentId,
  id: number,
  hidden: boolean,
): Promise<unknown> {
  return runAtomCommand(appAtomRegistry, checklistEnvironment.setHidden, {
    environmentId,
    input: { id, hidden },
  });
}
