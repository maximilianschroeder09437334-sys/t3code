import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import {
  CHAT_USAGE_PREVIEW_ROWS,
  chatUsageHint,
  chatUsageKey,
  chatUsageRows,
  createChatUsageAtom,
  type ChatUsageEnvironment,
} from "@t3tools/client-runtime/state/chat-usage";
import { formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { SettingsSection } from "../settings/components/SettingsSection";
import { UsageBudget } from "./UsageBudget";
import { msg, useGT, useMessages } from "gt-react-native";

const chatUsageAtom = createChatUsageAtom(serverEnvironment);

const BY_OPTIONS = [
  { value: "chat", label: msg("Chat") },
  { value: "project", label: msg("Project") },
] as const;

export function ChatUsageSection(props: {
  readonly window: UsageSummaryInput;
  readonly environments: readonly ChatUsageEnvironment[];
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const [by, setBy] = useState<"chat" | "project">("chat");
  const [expanded, setExpanded] = useState(false);
  const { parts, waiting, failed } = useAtomValue(
    chatUsageAtom(chatUsageKey(props.environments, props.window)),
  );
  const rows = chatUsageRows(parts, by, resolveMessage);
  const hint = chatUsageHint(parts, resolveMessage);
  const shown = expanded ? rows : rows.slice(0, CHAT_USAGE_PREVIEW_ROWS);

  return (
    <SettingsSection title={gt`Usage by`}>
      <View className="p-4">
        <SegmentedControl
          options={BY_OPTIONS.map((option) => ({ ...option, label: resolveMessage(option.label) }))}
          selected={by}
          onSelect={(next) => {
            setBy(next);
            setExpanded(false);
          }}
          size="compact"
        />
      </View>
      {shown.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {failed
            ? gt`No chat usage to show yet. Pull down to refresh.`
            : waiting
              ? gt`Reading chat usage…`
              : gt`No chat activity in this window.`}
        </Text>
      ) : (
        shown.map((row) => (
          <View
            key={row.key}
            className={cn("flex-row items-center gap-3 border-t border-border-subtle p-4")}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                className={
                  row.deleted ? "text-base text-foreground-muted" : "text-base text-foreground"
                }
                numberOfLines={1}
              >
                {row.title}
              </Text>
              {row.detail === "" && !row.deleted ? null : (
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {[row.detail, row.deleted ? "deleted" : ""].filter(Boolean).join(" · ")}
                </Text>
              )}
              {row.budget === null ? null : (
                <UsageBudget {...row.budget} offerSet={row.budget.scope === "project"} />
              )}
            </View>
            {row.totals.costUsd === undefined ? (
              <Text className="text-base tabular-nums text-foreground">
                {formatTokens(row.totals.totalTokens)}
              </Text>
            ) : (
              <View className="shrink-0 items-end gap-0.5">
                <Text className="text-base tabular-nums text-foreground">
                  {formatUsd(row.totals.costUsd)}
                </Text>
                <Text className="text-sm tabular-nums text-foreground-muted">
                  {[
                    formatTokens(row.totals.totalTokens),
                    row.share === null ? "" : formatPercent(row.share),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            )}
          </View>
        ))
      )}
      {hint === null || by !== "chat" ? null : (
        <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
          {hint}
        </Text>
      )}
      {rows.length > CHAT_USAGE_PREVIEW_ROWS ? (
        <View className="border-t border-border-subtle p-4">
          <Button
            tone="text"
            size="compact"
            label={
              expanded
                ? gt`Show less`
                : gt`Show more (${{ value: rows.length - CHAT_USAGE_PREVIEW_ROWS }})`
            }
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}
