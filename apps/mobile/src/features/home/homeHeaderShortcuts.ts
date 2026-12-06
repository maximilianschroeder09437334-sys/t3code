import type { NavigationTab } from "../layout/workspace/navigation-tab-order";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import type { HomeHeaderShortcut } from "./HomeHeaderRow";

const SHORTCUTS: Readonly<
  Partial<Record<NavigationTab, Pick<HomeHeaderShortcut, "label" | "icon">>>
> = {
  pullRequests: { label: "Pull requests", icon: PullRequestGlyph.pullRequest },
  usage: { label: "Usage", icon: "chart.bar.xaxis" },
};

/**
 * Home's header icons for the sections the tab bar leaves out (the bar always offers the rest,
 * Settings included), so they stay reachable when a section is hidden from the bar.
 */
export function homeHeaderShortcuts(
  hidden: ReadonlyArray<NavigationTab>,
  select: (tab: NavigationTab) => void,
): ReadonlyArray<HomeHeaderShortcut> {
  return hidden.flatMap((tab) => {
    const shortcut = SHORTCUTS[tab];
    return shortcut ? [{ ...shortcut, onPress: () => select(tab) }] : [];
  });
}
