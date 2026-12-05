import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { THREAD_LIST_V2_MONO_FONT as MONO_FONT } from "./thread-list-v2-row-appearance";

/** The pull request chip on a thread row: its glyph by state and its label; a tap opens it. */
export function ThreadPrBadge(props: {
  readonly pr: ThreadPrPresentation;
  readonly onPress: () => void;
  /** Tint of the glyph while the pull request has no state or is a draft. */
  readonly mutedIconTintClassName: string;
}) {
  const { pr } = props;
  return (
    <Pressable
      // Padding cancelled by negative margin grows the touch target into
      // the row padding without moving the badge.
      className="-m-2.5 flex-row items-center gap-1 p-2.5"
      accessibilityRole="button"
      accessibilityLabel={resolveThreadPrBadgeAction(pr).accessibilityLabel}
      onPress={props.onPress}
      // Handle long-press so opening the iOS row menu cannot also open the PR on release.
      onLongPress={() => undefined}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name={
          pr.kind === "stack"
            ? PullRequestGlyph.stack
            : pr.state === null
              ? PullRequestGlyph.pullRequest
              : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
        }
        size={12}
        tintColorClassName={
          pr.state === null || pr.isDraft
            ? props.mutedIconTintClassName
            : pr.state === "open"
              ? "accent-adaptive-emerald-600-400"
              : pr.state === "closed"
                ? "accent-adaptive-rose-600-400"
                : "accent-adaptive-violet-600-400"
        }
      />
      <Text
        accessibilityLabel={pr.accessibilityLabel}
        className={cn("text-xs", pr.textClassName)}
        style={{ fontFamily: MONO_FONT }}
      >
        {pr.label}
      </Text>
    </Pressable>
  );
}
