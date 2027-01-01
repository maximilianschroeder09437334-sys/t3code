import { StackActions, useNavigation } from "@react-navigation/native";
import { use, useEffect, useEffectEvent } from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
import {
  canReturnToAndroidWorkspaceList,
  returnToAndroidWorkspaceList,
} from "../../../lib/android-workspace-navigation";
import { HostScreenFocusedContext } from "../../../lib/backHandler";

export function useWorkspaceBackNavigation() {
  const navigation = useNavigation();
  return () => {
    if (Platform.OS === "android") returnToAndroidWorkspaceList(navigation);
    else if (navigation.canGoBack()) navigation.goBack();
    else navigation.dispatch(StackActions.replace("Home"));
  };
}

/**
 * Leaves the page on Android Back, after everything opened on that page. BackHandler calls the
 * newest listener first, so this one stays registered while the page is covered: added again on
 * return, it would come before a panel that is still open on the page.
 */
export function useAndroidWorkspaceBack() {
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const hostFocused = use(HostScreenFocusedContext);
  const handleBack = useEffectEvent(() => {
    if (!hostFocused || !navigation.isFocused()) return false;
    if (Keyboard.isVisible()) {
      Keyboard.dismiss();
      return true;
    }
    if (!canReturnToAndroidWorkspaceList(navigation)) return false;
    goBack();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler for the page's lifetime
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => handleBack());
    return () => subscription.remove();
  }, []);
  return goBack;
}
