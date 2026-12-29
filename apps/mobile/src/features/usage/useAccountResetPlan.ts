import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings, UsageResetPlan } from "@t3tools/contracts/settings";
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
