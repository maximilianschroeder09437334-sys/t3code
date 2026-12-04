import { StackActions, useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { Platform } from "react-native";

import { resetAndroidWorkspace } from "../../lib/android-workspace-navigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";

/**
 * Whether Home shows its dashboard instead of the thread list. An atom rather than screen state,
 * so a thread header can ask for it before the Home route is back on screen.
 */
export const homeDashboardOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-dashboard-open"),
);

export function setHomeDashboardOpen(open: boolean): void {
  appAtomRegistry.set(homeDashboardOpenAtom, open);
}

/** The thread header's Home button: back to the workspace root with the dashboard showing. */
export function useOpenHomeDashboard() {
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  return () => {
    setHomeDashboardOpen(true);
    // Split view keeps Home in the list column beside the thread, so there is nothing to pop.
    if (Platform.OS === "android") resetAndroidWorkspace(navigation);
    // A thread opened from a deep link or notification is the stack root: nothing to pop.
    else if (!layout.usesSplitView)
      navigation.dispatch(
        navigation.canGoBack() ? StackActions.popToTop() : StackActions.replace("Home"),
      );
  };
}
