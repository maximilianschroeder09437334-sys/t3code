import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import {
  createUsageLimitHistoryAtom,
  USAGE_LIMIT_HISTORY_PREVIEW_ROWS,
  usageLimitHistoryGroups,
  usageLimitHistoryKey,
  type UsageLimitHistoryEnvironment,
} from "@t3tools/client-runtime/state/usage-limit-history";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { SettingsSection } from "../settings/components/SettingsSection";
import { T, useGT } from "gt-react-native";

const usageLimitHistoryAtom = createUsageLimitHistoryAtom(serverEnvironment);

export function UsageLimitHistorySection(props: {
  readonly window: UsageSummaryInput;
  readonly environments: readonly UsageLimitHistoryEnvironment[];
  readonly showFiveHour: boolean;
}) {
  const gt = useGT();
  const { parts, waiting, failed } = useAtomValue(
    usageLimitHistoryAtom(usageLimitHistoryKey(props.environments, props.window)),
  );
  const groups = usageLimitHistoryGroups(parts, props.showFiveHour);

  return (
    <SettingsSection title={gt`Limit history`}>
      {groups.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {failed
            ? gt`No limit history to show yet. Pull down to refresh.`
            : waiting
              ? gt`Reading limit history…`
              : gt`No limit changes recorded in this window.`}
        </Text>
      ) : (
        groups.map((group) => (
          <View key={group.key} className="border-t border-border-subtle p-4 first:border-t-0">
            <Text className="pb-1 text-sm text-foreground-muted" numberOfLines={1}>
              {group.title}
            </Text>
            {group.entries.slice(0, USAGE_LIMIT_HISTORY_PREVIEW_ROWS).map((entry) => (
              <View
                key={`${entry.recordedAt}:${entry.leftPercent}`}
                className="flex-row items-center gap-3 py-1"
              >
                <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
                  {[
                    formatDateTimeShort(entry.recordedAt),
                    entry.plan,
                    entry.resetsAt === undefined
                      ? undefined
                      : `resets ${formatDateTimeShort(entry.resetsAt)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {entry.earlyReset ? (
                  <Text className="text-sm text-foreground-muted">
                    <T>early reset</T>
                  </Text>
                ) : null}
                <Text className="text-base tabular-nums text-foreground">
                  {gt`${{ remaining: entry.leftPercent }}% left`}
                </Text>
              </View>
            ))}
          </View>
        ))
      )}
    </SettingsSection>
  );
}
