import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ServerProviderUsageWindow,
  type UsageResetPlan,
} from "@t3tools/contracts";
import {
  type LimitAccount,
  plannedPaceOf,
  plannedPaceRemainingPercent,
  plannedResetAt,
  RESET_PLAN_PRESET_HOURS,
  canPlanResetAt,
  resetPlanAt,
  resetPlanPatch,
  suggestedPlannedAt,
  suggestedResetCredits,
} from "@t3tools/shared/usageLimits";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

const HOUR = 3_600_000;
const PACE_LABEL = { ahead: "Ahead of pace", on: "On pace", under: "Under pace" } as const;

const formatAt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The shared plan for where this account's reset credit will be used; the server keeps it for every device. */
export function useResetPlan(environmentId: EnvironmentId, accountKey: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const plans = settings?.usageResetPlans ?? {};

  const save = async (plan: UsageResetPlan | null) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return;
    setBusy(true);
    setFailed(false);
    const result = await update({
      environmentId,
      input: { patch: { usageResetPlans: resetPlanPatch(plans, accountKey, plan, Date.now()) } },
    });
    setBusy(false);
    setFailed(result._tag !== "Success");
  };

  return {
    plan: plans[accountKey] as UsageResetPlan | undefined,
    supported: config?.environment.capabilities.usageResetPlans === true,
    canWrite,
    busy,
    failed,
    save,
  };
}

function Pill(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true, selected: props.selected === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={
        props.selected
          ? "min-h-[44px] justify-center rounded-full bg-foreground px-3 py-1.5 disabled:opacity-[0.45]"
          : "min-h-[44px] justify-center rounded-full bg-subtle-strong px-3 py-1.5 disabled:opacity-[0.45]"
      }
    >
      <Text
        className={
          props.selected
            ? "text-sm font-t3-medium text-background"
            : "text-sm font-t3-medium text-foreground"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/** Picks which reset credit will be used and when; it only moves the planned pace line, T3 never redeems it. */
export function ResetPlanner(props: {
  readonly account: LimitAccount;
  readonly environmentId: EnvironmentId;
  readonly weekly: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const { account, environmentId, weekly, now } = props;
  const { plan, supported, canWrite, busy, failed, save } = useResetPlan(
    environmentId,
    account.key,
  );
  const credits = account.limits.resetCredits;
  const options = credits?.options?.filter((option) => option.availableCount > 0) ?? [];
  const suggestions = suggestedResetCredits(credits, weekly, now);
  const [pickedCreditId, setPickedCreditId] = useState<string | null>(null);
  if (!credits || credits.availableCount === 0 || !supported) return null;

  const plannedAt = plannedResetAt(weekly, plan, now);
  const creditId =
    pickedCreditId ?? (options.length > 1 ? undefined : (options[0]?.creditId ?? undefined));
  const creditLabel = (id: string | undefined) =>
    id === undefined
      ? null
      : (credits.options?.find((option) => option.creditId === id)?.label ?? null);
  const plannedLeft =
    plannedAt === null ? null : plannedPaceRemainingPercent(weekly, plannedAt, now);
  const plannedPace = plannedAt === null ? null : plannedPaceOf(weekly, plannedAt, now);
  const planFor = (atMs: number, id: string | undefined) => save(resetPlanAt(weekly, atMs, id));
  const disabled = busy || !canWrite;

  return (
    <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
      <Text className="text-sm font-t3-medium text-foreground">Plan reset</Text>
      {plannedAt !== null && plan ? (
        <View className="gap-1">
          <Text className="text-sm text-foreground-muted">
            Use {creditLabel(plan.creditId) ?? "a credit"} at {formatAt(plan.plannedAt)}
          </Text>
          {plannedLeft !== null ? (
            <Text className="text-sm text-foreground-muted">
              Planned pace: {plannedLeft}% left by now
              {plannedPace ? ` · ${PACE_LABEL[plannedPace]}` : ""}
            </Text>
          ) : null}
          <View className="flex-row">
            <Pill label="Clear" disabled={disabled} onPress={() => void save(null)} />
          </View>
        </View>
      ) : null}
      {suggestions
        .filter((suggestion) => plannedAt === null || suggestion.creditId !== plan?.creditId)
        .map((suggestion) => {
          const at = suggestedPlannedAt(suggestion, weekly, now);
          return (
            <View
              key={suggestion.creditId ?? "next"}
              className="flex-row flex-wrap items-center gap-x-3 gap-y-1"
            >
              <Text className="text-xs text-foreground-tertiary">
                Suggested: {creditLabel(suggestion.creditId) ?? "credit"} expires{" "}
                {formatAt(suggestion.expiresAt)}
              </Text>
              {at === null ? null : (
                <Pill
                  label="Confirm"
                  disabled={disabled}
                  onPress={() => void planFor(Date.parse(at), suggestion.creditId)}
                />
              )}
            </View>
          );
        })}
      {options.length > 1 ? (
        <View className="flex-row flex-wrap gap-2">
          {options.map((option) => (
            <Pill
              key={option.creditId}
              label={option.label}
              selected={creditId === option.creditId}
              onPress={() => setPickedCreditId(option.creditId)}
            />
          ))}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {RESET_PLAN_PRESET_HOURS.map((hours) => (
          <Pill
            key={hours}
            label={`in ${hours} h`}
            disabled={
              disabled ||
              (options.length > 1 && creditId === undefined) ||
              !canPlanResetAt(weekly, now + hours * HOUR, now)
            }
            onPress={() => void planFor(Date.now() + hours * HOUR, creditId)}
          />
        ))}
      </View>
      {failed ? (
        <Text className="text-sm text-danger-foreground">Could not save the plan.</Text>
      ) : null}
      <Text className="text-xs text-foreground-tertiary">
        Only moves the planned pace line; nothing is redeemed until you use a credit.
      </Text>
    </View>
  );
}
