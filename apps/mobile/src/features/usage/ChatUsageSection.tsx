import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts";
import {
  CHAT_USAGE_PREVIEW_ROWS,
  chatUsageKey,
  chatUsageRows,
  createChatUsageAtom,
  type ChatUsageEnvironment,
} from "@t3tools/client-runtime/state/chat-usage";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { SettingsSection } from "../settings/components/SettingsSection";

const chatUsageAtom = createChatUsageAtom(serverEnvironment);

const BY_OPTIONS = [
  { value: "chat", label: "Chat" },
  { value: "project", label: "Project" },
] as const;

export function ChatUsageSection(props: {
  readonly window: UsageSummaryInput;
  readonly environments: readonly ChatUsageEnvironment[];
}) {
  const [by, setBy] = useState<"chat" | "project">("chat");
  const [expanded, setExpanded] = useState(false);
  const { parts, waiting, failed } = useAtomValue(
    chatUsageAtom(chatUsageKey(props.environments, props.window)),
  );
  const rows = chatUsageRows(parts, by);
  const shown = expanded ? rows : rows.slice(0, CHAT_USAGE_PREVIEW_ROWS);

  return (
    <SettingsSection title="Usage by">
      <View className="p-4">
        <SegmentedControl
          options={BY_OPTIONS}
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
            ? "Chat usage could not be read."
            : waiting
              ? "Reading chat usage…"
              : "No chat activity in this window."}
        </Text>
      ) : (
        shown.map((row) => (
          <View
            key={row.key}
            className={cn("flex-row items-center gap-3 border-t border-border-subtle p-4")}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base text-foreground" numberOfLines={1}>
                {row.title}
              </Text>
              {row.detail === "" ? null : (
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {row.detail}
                </Text>
              )}
            </View>
            <Text className="text-base tabular-nums text-foreground">
              {formatTokens(row.totals.totalTokens)}
            </Text>
          </View>
        ))
      )}
      {rows.length > CHAT_USAGE_PREVIEW_ROWS ? (
        <View className="border-t border-border-subtle p-4">
          <Button
            tone="text"
            size="compact"
            label={expanded ? "Show less" : `Show more (${rows.length - CHAT_USAGE_PREVIEW_ROWS})`}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}
