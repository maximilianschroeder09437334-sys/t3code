import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import { T, useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { UsageBudget } from "../usage/UsageBudget";
import { AccountLimits, ResetCredits } from "../usage/UsageLimitsSection";
import { useNowMinuteMs } from "../../lib/clock";
import { useAccountResetPlan } from "../usage/useAccountResetPlan";
import type { ReactNode } from "react";

type ReportAccount = UsageLimitsReport["accounts"][number];

/** One account's bars with the same reset marker and credit count the Usage page shows. */
function ComposerAccountLimits({
  account,
  environmentId,
  index,
  now,
  close,
}: {
  readonly account: ReportAccount;
  readonly environmentId: EnvironmentId;
  readonly index: number;
  readonly now: number;
  readonly close: ReactNode;
}) {
  // Plans are keyed like the Usage page's accounts: environment and provider instance.
  const plan = useAccountResetPlan(
    account.instanceId ? environmentId : null,
    `${environmentId}:${account.instanceId}`,
  );
  const resetCreditInput =
    account.resetCreditInput ??
    (account.instanceId ? { instanceId: account.instanceId } : undefined);
  const driverLabel = providerClients.get(account.driver)?.label ?? account.driver;
  return (
    <AccountLimits
      dense
      first={index === 0}
      driver={account.driver}
      accentColor={account.accentColor}
      label={driverLabel}
      instanceLabel={
        account.instanceId
          ? account.displayName?.trim() ||
            (String(account.instanceId) !== String(account.driver)
              ? account.instanceId
              : driverLabel)
          : account.label
      }
      detail={account.plan}
      limits={account.limits}
      plan={plan}
      now={now}
      trailing={index === 0 ? close : undefined}
      footer={
        resetCreditInput && account.limits.resetCredits ? (
          <ResetCredits
            dense
            environmentId={environmentId}
            input={resetCreditInput}
            credits={account.limits.resetCredits}
            now={now}
          />
        ) : undefined
      }
    />
  );
}

export function ComposerUsageLimits({
  report,
  environmentId,
  threadId,
  maxHeight,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  /** Adds this thread chain's weekly budget below the limits. */
  readonly threadId?: string;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const now = Math.max(useNowMinuteMs(), Date.parse(report.createdAt));
  const close = (
    <Pressable
      accessibilityLabel={gt`Dismiss usage limits`}
      accessibilityRole="button"
      hitSlop={12}
      onPress={onClose}
      className="-me-1 p-1 active:opacity-60"
    >
      <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" type="monochrome" />
    </Pressable>
  );
  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        {report.accounts.map((account, index) => (
          <ComposerAccountLimits
            key={account.id}
            account={account}
            environmentId={environmentId}
            index={index}
            now={now}
            close={close}
          />
        ))}
        {report.accounts.length === 0 ? (
          <View className="flex-row items-center gap-3 px-4 pt-3">
            <Text className="min-w-0 flex-1 text-base text-foreground">
              <T>Usage limits</T>
            </Text>
            {close}
          </View>
        ) : null}
        {threadId === undefined ? null : (
          <View className="border-t border-border-subtle px-4 py-3">
            <UsageBudget environmentId={environmentId} scope="thread" id={threadId} />
          </View>
        )}
        {report.notices.map((notice) => (
          <Text
            key={notice}
            className={
              report.accounts.length === 0
                ? "px-4 py-3 text-xs text-foreground-muted"
                : "border-t border-border-subtle px-4 py-3 text-xs text-foreground-muted"
            }
          >
            {notice}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}
