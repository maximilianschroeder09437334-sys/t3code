import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ServerSettings, UsageResetPlan } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { serverEnvironment } from "../../state/server";

const noSettingsAtom = Atom.make<ServerSettings | null>(null);

/** The shared reset plan for an account, read the same way by the Usage page, sidebar and composer. */
export function useAccountResetPlan(
  environmentId: EnvironmentId | null | undefined,
  accountKey: string,
): UsageResetPlan | undefined {
  const settings = useAtomValue(
    environmentId ? serverEnvironment.settingsValueAtom(environmentId) : noSettingsAtom,
  );
  return settings?.usageResetPlans?.[accountKey] as UsageResetPlan | undefined;
}
