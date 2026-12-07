import {
  HOME_FEED_COLLAPSED_COUNT,
  type HomeFeedEntry,
  type HomeFeedKind,
} from "@t3tools/client-runtime/state/homeOnePage";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { homeFeedAgeLabel } from "./homeOnePageRows";
import { T, useGT } from "gt-react-native";

const KIND_STYLE: Record<
  HomeFeedKind,
  { readonly icon: AppSymbolName; readonly tint: string; readonly text: string }
> = {
  finished: {
    icon: "checkmark.circle",
    tint: "accent-adaptive-emerald-600-400",
    text: "text-adaptive-emerald-600-400",
  },
  merged: {
    icon: PullRequestGlyph.merged,
    tint: "accent-adaptive-emerald-600-400",
    text: "text-adaptive-emerald-600-400",
  },
  failed: {
    icon: "xmark.circle.fill",
    tint: "accent-adaptive-rose-600-400",
    text: "text-adaptive-rose-600-400",
  },
  checklist: {
    icon: "checkmark.circle",
    tint: "accent-adaptive-emerald-600-400",
    text: "text-adaptive-emerald-600-400",
  },
};

/** "Since you last checked": what finished, merged or failed. Mark seen only moves the cut-off. */
export function HomeSinceFeed(props: {
  readonly entries: ReadonlyArray<HomeFeedEntry>;
  readonly nowMs: number;
  /** Clock label of the last Mark seen, for the empty line; null before the first one. */
  readonly seenLabel: string | null;
  readonly projectName: (thread: EnvironmentThreadShell) => string | null;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly onMarkSeen: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? props.entries : props.entries.slice(0, HOME_FEED_COLLAPSED_COUNT);
  const hiddenCount = props.entries.length - shown.length;
  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-2">
        <Text className="text-sm font-semibold text-foreground-secondary">
          <T>Since you last checked</T>
        </Text>
        <Text className="rounded-md bg-subtle px-1.5 py-0.5 text-xs text-foreground-muted">
          {props.entries.length}
        </Text>
        {props.entries.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Mark seen`}
            hitSlop={8}
            onPress={() => {
              setExpanded(false);
              props.onMarkSeen();
            }}
            className="ml-auto rounded-md px-2 py-1 active:opacity-70"
          >
            <Text className="text-xs font-medium text-primary-text">
              <T>Mark seen</T>
            </Text>
          </Pressable>
        ) : null}
      </View>
      {props.entries.length === 0 ? (
        <Text className="py-1 text-sm text-foreground-muted">
          {props.seenLabel === null
            ? gt`Nothing new.`
            : gt`Nothing new since ${{ seenLabel: props.seenLabel }}.`}
        </Text>
      ) : (
        <>
          <Text className="text-xs text-foreground-muted">
            <T>Mark seen empties this list. No thread is settled or moved.</T>
          </Text>
          {shown.map((entry) => {
            const style = KIND_STYLE[entry.kind];
            const thread = entry.thread;
            const project = thread ? props.projectName(thread) : null;
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="button"
                accessibilityLabel={`${entry.title}, ${entry.detail ?? entry.kind}`}
                disabled={thread === null}
                onPress={() => thread && props.onOpen(thread)}
                className="flex-row items-start gap-2 rounded-lg py-1.5 active:opacity-70"
              >
                <View className="mt-0.5">
                  <SymbolView name={style.icon} size={16} tintColorClassName={style.tint} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text numberOfLines={2} className="text-sm text-foreground">
                    {entry.title}
                    {entry.detail === null ? null : (
                      <Text className={`text-sm ${style.text}`}>{` · ${entry.detail}`}</Text>
                    )}
                  </Text>
                  <Text numberOfLines={1} className="text-xs text-foreground-muted">
                    {[project, homeFeedAgeLabel(props.nowMs, entry.at)].filter(Boolean).join(" · ")}
                  </Text>
                </View>
              </Pressable>
            );
          })}
          {props.entries.length > HOME_FEED_COLLAPSED_COUNT ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={expanded ? gt`Show less` : gt`Show more`}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded((open) => !open)}
              className="flex-row items-center justify-center gap-1.5 rounded-lg py-2 active:opacity-70"
            >
              <Text className="text-xs font-medium text-primary-text">
                {expanded ? gt`Show less` : gt`Show more`}
              </Text>
              {expanded ? null : (
                <Text className="text-xs text-foreground-muted">{hiddenCount} more</Text>
              )}
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}
