import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@t3tools/contracts";
import {
  LIMIT_MEASURE_LABEL,
  formatLimitShare,
  plansFor,
  type EstimateProvider,
  type LimitMeasure,
} from "@t3tools/shared/usageEstimate";
import {
  MEASURE_HEADING,
  missingShareLabel,
  rateBasisText,
  shareOf,
  shareRowDetail,
} from "@t3tools/shared/usageLimitText";
import { mergeUsage, type MergedUsage } from "@t3tools/shared/usageMerge";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { LimitEstimates } from "./useLimitEstimates";
import { PROVIDER_LABEL, useProviderColors, useUsageMixColors } from "./usageProviders";
import { T, useGT, Var } from "gt-react-native";

const MEASURE_OPTIONS = [
  { value: "weekly", label: MEASURE_HEADING.weekly },
  { value: "session", label: MEASURE_HEADING.session },
] as const satisfies readonly { value: LimitMeasure; label: string }[];

const PLAN_AUTO = "auto";

const isEstimated = (estimates: LimitEstimates, provider: UsageProviderKind) =>
  estimates.byProvider.has(provider as EstimateProvider);

/** The providers the Usage view covers: only Claude Code and Codex have limit estimates. */
function estimatedProviders(merged: MergedUsage, estimates: LimitEstimates) {
  return merged.providers.filter((entry) => isEstimated(estimates, entry.provider));
}

export function EstimateSummary(props: {
  readonly merged: MergedUsage;
  readonly estimates: LimitEstimates;
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const { merged, estimates } = props;
  const top = estimatedProviders(merged, estimates)
    .map((entry) => ({
      provider: entry.provider,
      share: shareOf(estimates, entry.provider, entry.costUsd),
    }))
    .sort((left, right) => (right.share ?? -1) - (left.share ?? -1))[0];

  return (
    <View className="gap-3">
      <View className="gap-0.5">
        <Text className="text-4xl font-t3-bold tabular-nums text-foreground">
          {formatLimitShare(top?.share ?? null)}
        </Text>
        <Text className="text-sm text-foreground-muted">
          {top === undefined
            ? gt`No Claude Code or Codex usage`
            : gt`of the ${{ value: PROVIDER_LABEL[top.provider] }} ${{ value2: LIMIT_MEASURE_LABEL[estimates.measure] }} limit · estimate`}
        </Text>
      </View>
      {props.showFiveHour ? (
        <SegmentedControl
          options={MEASURE_OPTIONS}
          selected={estimates.measure}
          onSelect={estimates.onMeasureChange}
          size="compact"
        />
      ) : null}
    </View>
  );
}

export function EstimateProviderSection(props: {
  readonly merged: MergedUsage;
  readonly estimates: LimitEstimates;
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const { estimates } = props;
  const colors = useProviderColors();
  const rows = estimatedProviders(props.merged, estimates)
    .map((entry) => ({ entry, share: shareOf(estimates, entry.provider, entry.costUsd) }))
    .sort((left, right) => (right.share ?? -1) - (left.share ?? -1));
  if (rows.length === 0) return null;

  return (
    <SettingsSection title={gt`Providers`}>
      {rows.map(({ entry, share }, index) => (
        <View
          key={entry.provider}
          className={cn("gap-2 p-4", index > 0 && "border-t border-border-subtle")}
        >
          <View className="flex-row items-baseline justify-between gap-3">
            <View className="flex-row items-center gap-2">
              <View
                className="size-2.5 rounded-full"
                style={{ backgroundColor: colors[entry.provider] }}
              />
              <Text className="text-lg text-foreground">{PROVIDER_LABEL[entry.provider]}</Text>
            </View>
            <Text className="text-lg tabular-nums text-foreground">
              {share === null
                ? missingShareLabel(estimates, entry.provider)
                : formatLimitShare(share)}
            </Text>
          </View>
          <View className="h-1 flex-row overflow-hidden rounded-full bg-subtle">
            <View
              className="h-full rounded-full"
              style={{
                flex: Math.min(share ?? 0, 1),
                backgroundColor: colors[entry.provider],
              }}
            />
            <View style={{ flex: 1 - Math.min(share ?? 0, 1) }} />
          </View>
          <Text className="text-sm text-foreground-muted">
            {shareRowDetail(estimates, entry.provider, entry.costUsd, props.showFiveHour)}
          </Text>
        </View>
      ))}
    </SettingsSection>
  );
}

export function EstimateModelsSection(props: {
  readonly merged: MergedUsage;
  readonly estimates: LimitEstimates;
  readonly columns: 1 | 2;
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const { estimates } = props;
  const colors = useProviderColors();
  const rows = props.merged.models
    .filter((model) => isEstimated(estimates, model.provider))
    .map((model) => ({ model, share: shareOf(estimates, model.provider, model.costUsd) }))
    .sort((left, right) => (right.share ?? -1) - (left.share ?? -1));
  if (rows.length === 0) return null;

  return (
    <SettingsSection title={gt`By model`}>
      <View className="flex-row flex-wrap">
        {rows.map(({ model, share }, index) => (
          <View
            key={`${model.provider}:${model.model}`}
            className={cn(
              "flex-row items-center gap-3 p-4",
              index >= props.columns && "border-t border-border-subtle",
              index % props.columns === 1 && "border-l border-border-subtle",
            )}
            style={{ width: `${100 / props.columns}%` }}
          >
            <View
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: colors[model.provider] }}
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base text-foreground" numberOfLines={1}>
                {model.model}
              </Text>
              <Text className="text-sm text-foreground-muted">
                {shareRowDetail(estimates, model.provider, model.costUsd, props.showFiveHour)}
              </Text>
            </View>
            <Text className="text-base tabular-nums text-foreground">
              {share === null
                ? missingShareLabel(estimates, model.provider)
                : formatLimitShare(share)}
            </Text>
          </View>
        ))}
      </View>
    </SettingsSection>
  );
}

function providerUsage(
  environments: readonly EnvironmentUsageStatus[],
  provider: UsageProviderKind,
): MergedUsage {
  return mergeUsage(
    environments.flatMap(({ environmentId, label, summary }) =>
      summary === null
        ? []
        : [
            {
              environmentId,
              label,
              summary: {
                ...summary,
                buckets: summary.buckets.filter((bucket) => bucket.provider === provider),
              },
            },
          ],
    ),
    USAGE_CONTRACT_VERSION,
  );
}

/** Each provider has its own pool, so its shares never add to another provider's. */
export function EstimateTypeSection(props: {
  readonly merged: MergedUsage;
  readonly estimates: LimitEstimates;
  readonly environments: readonly EnvironmentUsageStatus[];
}) {
  const gt = useGT();
  const { estimates } = props;
  const colors = useUsageMixColors();
  const parts = estimatedProviders(props.merged, estimates).flatMap((entry) => {
    const usdPerWindow =
      estimates.byProvider.get(entry.provider as EstimateProvider)?.rates[estimates.measure]
        .usdPerWindow ?? null;
    if (usdPerWindow === null || !(usdPerWindow > 0)) return [];
    const { categoryCost, speedCost } = providerUsage(props.environments, entry.provider);
    const toShare = (value: number) => value / usdPerWindow;
    const type = [
      { label: gt`Input`, value: toShare(categoryCost.input), color: colors.input },
      { label: gt`Cache read`, value: toShare(categoryCost.cacheRead), color: colors.cacheRead },
      { label: gt`Cache write`, value: toShare(categoryCost.cacheWrite), color: colors.cacheWrite },
      { label: gt`Output`, value: toShare(categoryCost.output), color: colors.output },
      {
        label: gt`Other`,
        value: categoryCost.unsplit >= 0.005 ? toShare(categoryCost.unsplit) : 0,
        color: colors.other,
      },
    ];
    const speed = [
      { label: gt`Standard`, value: toShare(speedCost.standard), color: colors.standard },
      { label: gt`Fast`, value: toShare(speedCost.fast), color: colors.fast },
      { label: gt`Ultrafast`, value: toShare(speedCost.ultrafast), color: colors.ultrafast },
    ];
    return [
      {
        provider: entry.provider,
        type,
        speed: speedCost.fast + speedCost.ultrafast > 0 ? speed : [],
      },
    ];
  });
  if (parts.length === 0) return null;

  return (
    <SettingsSection title={gt`Usage by type`}>
      {parts.map((part, index) => (
        <View
          key={part.provider}
          className={index > 0 ? "border-t border-border-subtle" : undefined}
        >
          <EstimateShareBar
            label={gt`${{ value: PROVIDER_LABEL[part.provider] }} · by type`}
            aside={`of the ${LIMIT_MEASURE_LABEL[estimates.measure]} limit`}
            segments={part.type}
          />
          {part.speed.length > 0 ? (
            <EstimateShareBar
              label={gt`${{ value: PROVIDER_LABEL[part.provider] }} · by speed`}
              aside={`of the ${LIMIT_MEASURE_LABEL[estimates.measure]} limit`}
              segments={part.speed}
            />
          ) : null}
        </View>
      ))}
    </SettingsSection>
  );
}

function EstimateShareBar(props: {
  readonly label: string;
  readonly aside: string;
  readonly segments: readonly { label: string; value: number; color: string }[];
}) {
  const visible = props.segments.filter((segment) => segment.value > 0);
  if (visible.length === 0) return null;

  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="shrink text-sm text-foreground-muted">{props.label}</Text>
        <Text className="text-sm text-foreground-muted">{props.aside}</Text>
      </View>
      <View className="h-2 flex-row gap-0.5">
        {visible.map((segment) => (
          <View
            key={segment.label}
            className="h-full rounded-sm"
            style={{ flex: segment.value, backgroundColor: segment.color }}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {visible.map((segment) => (
          <View key={segment.label} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-sm" style={{ backgroundColor: segment.color }} />
            <Text className="text-sm text-foreground-muted">{segment.label}</Text>
            <Text className="text-sm tabular-nums text-foreground">
              {formatLimitShare(segment.value)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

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
      footer="Estimated from API-priced cost divided by what a full window holds. Calibration compares the live limit reading with the cost T3 sees, so use outside these environments, such as the Claude or ChatGPT apps, makes calibrated figures read low."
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
                Weekly: <Var>{rateBasisText(estimate.rates.weekly, "weekly", estimate)}</Var>
              </T>
            </Text>
            {props.showFiveHour ? (
              <Text className="text-sm text-foreground-muted">
                5-hour: {rateBasisText(estimate.rates.session, "session", estimate)}
              </Text>
            ) : null}
          </View>
        );
      })}
    </SettingsSection>
  );
}
