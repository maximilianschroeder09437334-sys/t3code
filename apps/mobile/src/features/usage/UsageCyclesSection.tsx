import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createUsageLimitHistoryAtom,
  usageCycleGroups,
  usageCycleHistoryKey,
  type UsageCycleKind,
  type UsageLimitHistoryEnvironment,
} from "@t3tools/client-runtime/state/usage-limit-history";
import { usageForCycle, usageProviderOfDriver, type UsageCycle } from "@t3tools/shared/usageCycles";
import {
  formatDateTimeShort,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { serverEnvironment } from "../../state/server";
import { NO_HIDDEN_USAGE_PROVIDERS, useUsage } from "../../state/usage";
import { SettingsSection } from "../settings/components/SettingsSection";
import { msg, T, Var, useGT, useMessages } from "gt-react-native";

const usageLimitHistoryAtom = createUsageLimitHistoryAtom(serverEnvironment);

const CYCLE_PREVIEW_ROWS = 6;
const USAGE_DAYS = 90;
const KIND_OPTIONS = [
  { value: "weekly", label: msg("Weekly") },
  { value: "session", label: msg("5-hour") },
  { value: "other", label: msg("Other") },
] as const;

function period(cycle: UsageCycle) {
  const start = formatDateTimeShort(new Date(cycle.startMs).toISOString());
  if (cycle.current) return `${start} · so far`;
  return `${start} – ${formatDateTimeShort(new Date(cycle.endMs).toISOString())}`;
}

export function UsageCyclesSection(props: {
  readonly environments: readonly UsageLimitHistoryEnvironment[];
  /** The 5-hour tab shows only while a 5-hour limit is running. */
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const [pickedKind, setKind] = useState<UsageCycleKind>("weekly");
  const kind = pickedKind === "session" && !props.showFiveHour ? "weekly" : pickedKind;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Fixed, so the window keeps one cache key; cycles older than the usage window show no totals.
  const [window] = useState(() => makeWindow(USAGE_DAYS));
  const environmentKey = props.environments.map(({ environmentId }) => environmentId).join(",");
  const environmentIds = useMemo(
    () => new Set(environmentKey === "" ? [] : (environmentKey.split(",") as EnvironmentId[])),
    [environmentKey],
  );
  const { merged } = useUsage(window, environmentIds, NO_HIDDEN_USAGE_PROVIDERS);
  const { parts, waiting, failed } = useAtomValue(
    usageLimitHistoryAtom(usageCycleHistoryKey(props.environments)),
  );
  // The server's read time, so render stays pure.
  const nowMs = Math.max(0, ...parts.map(({ history }) => Date.parse(history.readAt) || 0));
  const groups = usageCycleGroups(parts, nowMs).filter((group) => group.kind === kind);

  return (
    <SettingsSection title={gt`Cycles`}>
      <View className="p-4">
        <SegmentedControl
          options={KIND_OPTIONS.filter(
            (option) => props.showFiveHour || option.value !== "session",
          ).map((option) => ({
            ...option,
            label: resolveMessage(option.label),
          }))}
          selected={kind}
          onSelect={setKind}
          size="compact"
        />
      </View>
      {groups.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {failed
            ? gt`No cycles to show yet. Pull down to refresh.`
            : waiting
              ? gt`Reading cycles…`
              : gt`No cycles recorded for this window kind.`}
        </Text>
      ) : (
        groups.map((group) => {
          const open = expanded.has(group.key);
          const shown = open ? group.cycles : group.cycles.slice(0, CYCLE_PREVIEW_ROWS);
          const provider = group.ownsProviderTotals ? usageProviderOfDriver(group.provider) : null;
          return (
            <View key={group.key} className="border-t border-border-subtle p-4">
              <Text className="pb-1 text-sm text-foreground-muted" numberOfLines={1}>
                {group.title}
              </Text>
              {shown.map((cycle) => {
                const usage = usageForCycle(cycle, provider, merged.daily, window);
                const chips = [
                  cycle.planChanged
                    ? cycle.previousPlan === undefined
                      ? "plan changed"
                      : `plan changed from ${cycle.previousPlan}`
                    : null,
                  cycle.endedEarly ? "reset used" : null,
                ].filter((chip) => chip !== null);
                return (
                  <View key={cycle.key} className="gap-0.5 py-1.5">
                    <View className="flex-row items-center gap-3">
                      <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
                        {period(cycle)}
                      </Text>
                      <Text className="text-base tabular-nums text-foreground">
                        {gt`${{ remaining: cycle.lowestLeftPercent }}% left`}
                      </Text>
                    </View>
                    <View className="h-1.5 overflow-hidden rounded-full bg-border-subtle">
                      <View
                        className="h-full rounded-full bg-foreground"
                        style={{ width: `${cycle.lowestLeftPercent}%` }}
                      />
                    </View>
                    <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                      {[
                        usage ? `${formatTokens(usage.totalTokens)} tokens` : "no totals",
                        usage ? formatUsd(usage.costUsd) : null,
                        cycle.plan,
                        ...chips,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                );
              })}
              {group.cycles.length > CYCLE_PREVIEW_ROWS ? (
                <Button
                  tone="text"
                  size="compact"
                  label={
                    open
                      ? gt`Show less`
                      : gt`Show more (${{ value: group.cycles.length - CYCLE_PREVIEW_ROWS }})`
                  }
                  onPress={() => {
                    const next = new Set(expanded);
                    if (open) next.delete(group.key);
                    else next.add(group.key);
                    setExpanded(next);
                  }}
                />
              ) : null}
            </View>
          );
        })
      )}
      <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
        <T>
          Tokens and API-equivalent cost count whole days, each for the cycle holding its midday,
          over the last <Var>{USAGE_DAYS}</Var> days.
        </T>
      </Text>
    </SettingsSection>
  );
}
