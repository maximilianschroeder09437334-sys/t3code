import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { UsageResetPlan } from "@t3tools/contracts/settings";
import {
  canPlanResetAt,
  formatPacePerHour,
  formatResetDay,
  formatResetStamp,
  formatResetTime,
  resetMarkerTime,
  type LimitAccount,
  midwayResetAt,
  plannedResetAt,
  plannedResetPace,
  earlyResetAt,
  RESET_PACE_LABEL,
  RESET_PLAN_PRESET_HOURS,
  resetCreditExpiryMs,
  resetPlanAt,
  resetPlanPatch,
  resetPlanTargetWindow,
  usableResetCredits,
} from "@t3tools/shared/usageLimits";
import { announcedResetLabel, resetCreditsNote } from "@t3tools/shared/usageLimitsCopy";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { PickerDialog } from "../../components/ui/PickerDialog";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { T, useGT, useMessages, Var } from "gt-react-native";

const HOUR = 3_600_000;

/** The shared plan for where this account's reset credit will be used; the server keeps it for every device. */
export function useResetPlan(environmentId: EnvironmentId, accountKey: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const plans = settings?.usageResetPlans ?? {};

  const save = async (plan: UsageResetPlan | null): Promise<boolean> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    setBusy(true);
    setFailed(false);
    const result = await update({
      environmentId,
      input: { patch: { usageResetPlans: resetPlanPatch(plans, accountKey, plan, Date.now()) } },
    });
    setBusy(false);
    setFailed(result._tag !== "Success");
    return result._tag === "Success";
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

/** Picks which reset credit will be used and when; it only moves the planned reset marker, T3 never redeems it. */
export function ResetPlanner(props: {
  readonly account: LimitAccount;
  readonly environmentId: EnvironmentId;
  readonly now: number;
}) {
  const { account, environmentId, now } = props;
  const windows = account.limits.windows.filter(
    (window): window is ServerProviderUsageWindow & { resetsAt: string } =>
      window.kind === "weekly" && window.resetsAt !== undefined,
  );
  if (windows.length === 0) return null;
  return (
    <ResetPlannerBody account={account} environmentId={environmentId} windows={windows} now={now} />
  );
}

function ResetPlannerBody(props: {
  readonly account: LimitAccount;
  readonly environmentId: EnvironmentId;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow & { resetsAt: string }>;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { account, environmentId, windows, now } = props;
  const { plan, supported, canWrite, busy, failed, save } = useResetPlan(
    environmentId,
    account.key,
  );
  const credits = account.limits.resetCredits;
  // A saved plan keeps its marker; only a confirmed, unexpired credit can be planned with.
  const usable = usableResetCredits(credits, now);
  const options = usable?.options?.filter((option) => option.availableCount > 0) ?? [];
  const [pickedCreditId, setPickedCreditId] = useState<string | null>(null);
  const [custom, setCustom] = useState<Date | null>(null);
  const [picker, setPicker] = useState<"date" | "time" | null>(null);
  if (!credits || credits.availableCount === 0 || !supported) return null;

  const creditId =
    pickedCreditId ?? (options.length > 1 ? undefined : (options[0]?.creditId ?? undefined));
  // A Weekly reset plans the weekly bar and a Fable reset the Fable bar.
  const target = usable ? resetPlanTargetWindow(usable, creditId, windows) : null;
  const planWindow = resetPlanTargetWindow(credits, plan?.creditId, windows);
  const plannedAt = planWindow ? plannedResetAt(planWindow, plan, now, credits) : null;
  const planLabel =
    plannedAt === null
      ? ""
      : account.driver === "codex"
        ? resetMarkerTime(plannedAt)
        : formatResetStamp(plannedAt);
  const targetAt = planWindow ? earlyResetAt(planWindow, now, plannedAt) : null;
  const pace = planWindow && targetAt !== null ? plannedResetPace(planWindow, targetAt, now) : null;
  const note = resetCreditsNote(credits, m);
  if (!usable && !note && plannedAt === null) return null;
  const expiresAt = resetCreditExpiryMs(usable, creditId);
  const midway = target ? midwayResetAt(target, expiresAt, now) : null;
  const needsCredit = options.length > 1 && creditId === undefined;
  const canPlanAt = (atMs: number) =>
    target !== null && canPlanResetAt(target, atMs, now, expiresAt);
  const planFor = (atMs: number) => {
    if (target === null) return;
    void save(resetPlanAt(target, atMs, creditId));
  };
  const disabled = busy || !canWrite;
  const customMs = custom?.getTime() ?? Number.NaN;

  return (
    <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
      <Text className="text-sm font-t3-medium text-foreground">
        {providerClients.get(account.driver)?.label ?? account.driver} · <T>Plan reset</T>
      </Text>
      {plannedAt !== null ? (
        <View className="gap-1">
          <Text className="text-sm tabular-nums text-foreground-muted">
            <T>
              Reset planned <Var>{planLabel}</Var>
            </T>
            {targetAt !== null && targetAt !== plannedAt
              ? ` · ${announcedResetLabel(targetAt, m)}`
              : ""}
            {pace
              ? gt` · ${{ pacePerHour: formatPacePerHour(pace.ratePerHour) }} to the reset`
              : ""}
            {pace?.status ? ` · ${RESET_PACE_LABEL[pace.status]}` : ""}
          </Text>
          <View className="flex-row">
            <Pill label={gt`Clear`} disabled={disabled} onPress={() => void save(null)} />
          </View>
        </View>
      ) : null}
      {midway !== null ? (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-xs text-foreground-tertiary">
            <T>
              Suggested: <Var>{formatResetStamp(midway)}</Var>, midway through the period
            </T>
            {expiresAt !== null && midway === expiresAt ? gt` (the credit expires then)` : ""}
          </Text>
          <Pill
            label={gt`Use suggestion`}
            disabled={disabled || needsCredit}
            onPress={() => planFor(midway)}
          />
        </View>
      ) : null}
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
      {note ? <Text className="text-xs text-foreground-tertiary">{note}</Text> : null}
      {usable ? (
        <>
          <View className="flex-row flex-wrap gap-2">
            {RESET_PLAN_PRESET_HOURS.map((hours) => (
              <Pill
                key={hours}
                label={gt`in ${{ hours }} h`}
                disabled={disabled || needsCredit || !canPlanAt(now + hours * HOUR)}
                onPress={() => planFor(Date.now() + hours * HOUR)}
              />
            ))}
          </View>
          <View className="flex-row flex-wrap items-center gap-2">
            <Pill
              label={custom ? formatResetDay(custom.getTime()) : gt`Pick date`}
              disabled={disabled || needsCredit || target === null}
              onPress={() => setPicker("date")}
            />
            <Pill
              label={custom ? formatResetTime(custom.getTime()) : gt`Pick time`}
              disabled={disabled || needsCredit || target === null}
              onPress={() => setPicker("time")}
            />
            {custom ? (
              <Pill
                label={gt`Confirm`}
                disabled={disabled || needsCredit || !canPlanAt(customMs)}
                onPress={() => planFor(customMs)}
              />
            ) : null}
          </View>
        </>
      ) : null}
      {picker !== null ? (
        <PickerDialog
          mode={picker}
          value={custom ?? new Date(midway ?? now + HOUR)}
          onConfirm={setCustom}
          onDismiss={() => setPicker(null)}
        />
      ) : null}
      {failed ? (
        <Text className="text-sm text-danger-foreground">
          <T>Could not save the plan.</T>
        </Text>
      ) : null}
      <Text className="text-xs text-foreground-tertiary">
        <T>Only moves the planned reset marker; nothing is redeemed until you use a credit.</T>
      </Text>
    </View>
  );
}
