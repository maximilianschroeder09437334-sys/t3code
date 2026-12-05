import { createChecklistEnvironmentAtoms } from "@t3tools/client-runtime/state/checklist";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ChecklistSnapshot, EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentQuery } from "./query";

export const checklistEnvironment = createChecklistEnvironmentAtoms(connectionAtomRuntime);

/** The environment's shared checklist, or null until the server has sent it. */
export function useChecklistSnapshot(environmentId: EnvironmentId): ChecklistSnapshot | null {
  return useEnvironmentQuery(checklistEnvironment.snapshot({ environmentId, input: {} })).data;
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
