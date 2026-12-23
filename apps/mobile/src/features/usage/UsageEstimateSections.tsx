import { plansFor } from "@t3tools/shared/usageEstimate";
import { rateBasisText } from "@t3tools/shared/usageLimitText";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { LimitEstimates } from "./useLimitEstimates";
import { PROVIDER_LABEL } from "./usageProviders";
import { T, useGT, Var } from "gt-react-native";

const PLAN_AUTO = "auto";

/** The plan per provider and how each window's figure was arrived at. */
export function EstimateDetailsSection(props: {
  readonly estimates: LimitEstimates;
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const { estimates } = props;
  return (
    <SettingsSection
      title={gt`How limits are estimated`}
      footer={gt`An estimate of what using your full limit between resets would cost at API prices. You do not pay this. T3 works it out from the use it sees. If you also use Claude or ChatGPT outside T3, such as in their apps, the real figure is higher.`}
    >
      {[...estimates.byProvider.values()].map((estimate, index) => {
        const providerLabel = PROVIDER_LABEL[estimate.provider];
        return (
          <View
            key={estimate.provider}
            className={cn("gap-2 p-4", index > 0 && "border-t border-border-subtle")}
          >
            <View className="flex-row items-center justify-between gap-3">
              <Text className="text-base text-foreground">{providerLabel}</Text>
              <Menu
                isAnchoredToRight
                actions={[
                  {
                    id: PLAN_AUTO,
                    title: gt`Detect automatically`,
                    state: estimate.planSource === "setting" ? "off" : "on",
                  },
                  ...plansFor(estimate.provider).map((plan) => ({
                    id: plan.id,
                    title: plan.label,
                    state:
                      estimate.planSource === "setting" && estimate.plan.id === plan.id
                        ? ("on" as const)
                        : ("off" as const),
                  })),
                ]}
                onPressAction={({ nativeEvent }) =>
                  estimates.onPlanChange(
                    estimate.provider,
                    nativeEvent.event === PLAN_AUTO ? undefined : nativeEvent.event,
                  )
                }
              >
                <Text
                  accessibilityRole="button"
                  accessibilityLabel={`${providerLabel} plan`}
                  className="text-base text-primary"
                >
                  {estimate.planSource === "setting"
                    ? estimate.plan.label
                    : `${estimate.plan.label} · ${estimate.planSource === "detected" ? "detected" : "default"}`}
                </Text>
              </Menu>
            </View>
            <Text className="text-sm text-foreground-muted">
              <T>
                Weekly: <Var>{rateBasisText(estimate.rates.weekly, "weekly", estimate, m)}</Var>
              </T>
            </Text>
            {props.showFiveHour ? (
              <Text className="text-sm text-foreground-muted">
                5-hour: {rateBasisText(estimate.rates.session, "session", estimate, m)}
              </Text>
            ) : null}
          </View>
        );
      })}
    </SettingsSection>
  );
}
