import { msg, type Msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { NavigationTab } from "../layout/workspace/navigation-tab-order";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import type { HomeHeaderShortcut } from "./HomeHeaderRow";

const SHORTCUTS: Readonly<
  Partial<
    Record<NavigationTab, Pick<HomeHeaderShortcut, "icon"> & { readonly label: string | Msg }>
  >
> = {
  pullRequests: { label: msg("Pull requests"), icon: PullRequestGlyph.pullRequest },
  usage: { label: msg("Usage"), icon: "chart.bar.xaxis" },
};

/**
 * Home's header icons for the sections the tab bar leaves out (the bar always offers the rest,
 * Settings included), so they stay reachable when a section is hidden from the bar.
 */
export function homeHeaderShortcuts(
  hidden: ReadonlyArray<NavigationTab>,
  select: (tab: NavigationTab) => void,
  resolve: MessageResolver = m,
): ReadonlyArray<HomeHeaderShortcut> {
  return hidden.flatMap((tab) => {
    const shortcut = SHORTCUTS[tab];
    return shortcut
      ? [{ ...shortcut, label: resolve(shortcut.label), onPress: () => select(tab) }]
      : [];
  });
}
