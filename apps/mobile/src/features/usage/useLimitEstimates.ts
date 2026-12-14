import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import {
  ESTIMATE_PROVIDERS,
  plansMissingOnServer,
  rememberCalibrations,
  type EstimateProvider,
  type LimitMeasure,
  type RememberedCalibrations,
} from "@t3tools/shared/usageEstimate";
import {
  calibrationRememberKey,
  calibrationWindows,
  estimateLimits,
  mergeAccountLedgers,
  updateAccountLedger,
  type AccountLedger,
  type EnvironmentProviders,
} from "@t3tools/shared/usageLimitCalibration";
import type { LimitEstimateView } from "@t3tools/shared/usageLimitText";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { UsageEstimatePreferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { NO_HIDDEN_USAGE_PROVIDERS, useUsage } from "../../state/usage";

export interface LimitEstimates extends LimitEstimateView {
  readonly onMeasureChange: (measure: LimitMeasure) => void;
  readonly onPlanChange: (provider: EstimateProvider, planId: string | undefined) => void;
}

function withPlan(
  plans: UsageEstimatePreferences["plans"],
  provider: EstimateProvider,
  planId: string | undefined,
): NonNullable<UsageEstimatePreferences["plans"]> {
  const { [provider]: _replaced, ...others } = plans ?? {};
  return planId === undefined ? others : { ...others, [provider]: planId };
}

/**
 * The Usage view's limit estimates, calibrated like the web page's. Null until it is enabled and
 * the remembered calibrations have loaded, so an account is never stamped as newly seen before
 * the ledger of earlier visits is known.
 */
export function useLimitEstimates(input: {
  readonly enabled: boolean;
  /** When live limits were last read; older readings than the freshness bound do not calibrate. */
  readonly nowMs: number;
  /** A refresh is in flight, so readings and costs may be from different moments. */
  readonly refreshing: boolean;
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  /** Without a running 5-hour limit the view measures the weekly one, like web. */
  readonly fiveHourActive: boolean;
}): {
  readonly estimates: LimitEstimates | null;
  readonly refresh: () => Promise<void>;
} {
  const { enabled, nowMs, refreshing, selectedEnvironmentIds } = input;
  // Fixed between refreshes so each window keeps one cache key.
  const [windows, setWindows] = useState(calibrationWindows);
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    // Like web, the windows end when the view turns on, so cost since the screen opened counts.
    if (enabled) setWindows(calibrationWindows());
  }
  // Every environment, whatever the selection: an account's cost may sit in any of them.
  const daily = useUsage(windows.daily, null, NO_HIDDEN_USAGE_PROVIDERS, enabled);
  const hourly = useUsage(windows.hourly, null, NO_HIDDEN_USAGE_PROVIDERS, enabled);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const stored = AsyncResult.isSuccess(preferences) ? preferences.value.usageEstimate : undefined;
  const loaded = AsyncResult.isSuccess(preferences);

  // Read once; later calibrations only matter to the next visit.
  const [remembered, setRemembered] = useState<RememberedCalibrations | null>(null);
  const [seenAccounts, setSeenAccounts] = useState<AccountLedger | null>(null);
  if (loaded && remembered === null) setRemembered(stored?.remembered ?? {});
  if (loaded && seenAccounts === null) setSeenAccounts(stored?.accounts ?? {});

  const environments: EnvironmentProviders[] = [...presentations].map(
    ([environmentId, presentation]) => ({
      environmentId,
      providers: presentation.serverConfig?.providers ?? null,
    }),
  );
  // A new or switched account counts from when it is first seen, so earlier history in its
  // home never calibrates it.
  const accounts =
    enabled && seenAccounts !== null
      ? updateAccountLedger(seenAccounts, environments, nowMs)
      : null;
  const accountsKey =
    accounts === seenAccounts || accounts === null ? "" : JSON.stringify(accounts);
  const persistAccounts = useEffectEvent(() => {
    if (accounts === null) return;
    setSeenAccounts(accounts);
    void savePreferences({
      transform: (current) => ({
        usageEstimate: {
          ...current.usageEstimate,
          accounts: mergeAccountLedgers(accounts, current.usageEstimate?.accounts ?? {}),
        },
      }),
    });
  });
  // A plan picked before the server kept a copy would never reach it, so it is written once.
  const missingServerPlans = [...presentations].flatMap(([environmentId, presentation]) => {
    if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(environmentId)) return [];
    const missing = plansMissingOnServer(
      stored?.plans ?? {},
      presentation.serverConfig?.settings.usageEstimatePlans ?? {},
    );
    return missing !== null &&
      presentation.serverConfig?.environment.capabilities.usageBudgets === true
      ? [{ environmentId, missing }]
      : [];
  });
  const syncedPlans = useRef(new Set<string>());
  const syncEstimatePlans = useEffectEvent(() => {
    for (const { environmentId, missing } of missingServerPlans) {
      const key = `${environmentId}|${JSON.stringify(missing)}`;
      if (syncedPlans.current.has(key)) continue;
      if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) continue;
      syncedPlans.current.add(key);
      void updateSettings({ environmentId, input: { patch: { usageEstimatePlans: missing } } });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes a plan picked on this device to a server that has no copy, once per environment and plan
  useEffect(() => {
    if (enabled && loaded) syncEstimatePlans();
  }, [enabled, loaded, JSON.stringify(missingServerPlans)]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stamps newly seen accounts once, so their since time stays fixed across renders and visits
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the ledger is saved with the same effect that adopts it, so each new stamp is kept once
    if (accountsKey !== "") persistAccounts();
  }, [accountsKey]);

  const estimates =
    remembered !== null && accounts !== null
      ? estimateLimits({
          providers: ESTIMATE_PROVIDERS,
          environments,
          selectedEnvironmentIds,
          daily: { window: windows.daily, statuses: daily.environments },
          hourly: { window: windows.hourly, statuses: hourly.environments },
          planSettings: stored?.plans ?? {},
          remembered,
          accounts,
          nowMs,
        })
      : [];

  // Only settled calibrations persist; the key changes with each new reading or figure.
  const rememberKey = calibrationRememberKey(estimates, refreshing);
  const persistCalibrations = useEffectEvent(() => {
    const settled = estimates.filter((estimate) => estimate.account !== null);
    void savePreferences({
      transform: (current) => {
        const prior = current.usageEstimate?.remembered ?? {};
        const next = rememberCalibrations(prior, settled, nowMs);
        return next === prior
          ? {}
          : { usageEstimate: { ...current.usageEstimate, remembered: next } };
      },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists settled calibrations so the next window starts from this account's own figure
  useEffect(() => {
    if (rememberKey !== "[]") persistCalibrations();
  }, [rememberKey]);

  const refresh = async () => {
    const next = calibrationWindows();
    setWindows(next);
    // The daily key stays the same all day, so only an explicit refresh re-reads it.
    await Promise.all([daily.refresh(next.daily), hourly.refresh(next.hourly)]);
  };

  if (remembered === null || accounts === null) return { estimates: null, refresh };
  return {
    estimates: {
      measure: input.fiveHourActive ? (stored?.limitMeasure ?? "weekly") : "weekly",
      byProvider: new Map(estimates.map((estimate) => [estimate.provider, estimate])),
      onMeasureChange: (limitMeasure) =>
        void savePreferences({
          transform: (current) => ({
            usageEstimate: { ...current.usageEstimate, limitMeasure },
          }),
        }),
      onPlanChange: (provider, planId) => {
        void savePreferences({
          transform: (current) => ({
            usageEstimate: {
              ...current.usageEstimate,
              plans: withPlan(current.usageEstimate?.plans, provider, planId),
            },
          }),
        });
        // The server sizes usage budgets with the same plan, so it keeps a copy.
        for (const { environmentId } of environments) {
          if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(environmentId))
            continue;
          if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) continue;
          void updateSettings({
            environmentId,
            input: { patch: { usageEstimatePlans: { [provider]: planId ?? null } } },
          });
        }
      },
    },
    refresh,
  };
}
