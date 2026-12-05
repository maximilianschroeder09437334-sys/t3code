import { StackActions, useNavigation } from "@react-navigation/native";
import { Platform } from "react-native";

import { resetAndroidWorkspace } from "../../lib/android-workspace-navigation";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";

/** The thread header's Home button: back to the workspace root, which is Home. */
export function useOpenHome() {
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  return () => {
    // Split view keeps Home in the list column beside the thread, so there is nothing to pop.
    if (Platform.OS === "android") resetAndroidWorkspace(navigation);
    // A thread opened from a deep link or notification is the stack root: nothing to pop.
    else if (!layout.usesSplitView)
      navigation.dispatch(
        navigation.canGoBack() ? StackActions.popToTop() : StackActions.replace("Home"),
      );
  };
}
