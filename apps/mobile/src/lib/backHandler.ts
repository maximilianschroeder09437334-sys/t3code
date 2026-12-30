import { useIsFocused } from "@react-navigation/native";
import { createContext, use, useEffect, useEffectEvent } from "react";
import { BackHandler } from "react-native";

import { usePaneRole } from "../components/ui/Pane";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";

/**
 * Whether the screen that hosts a navigation tree of its own (a thread's side panel) is focused.
 * Pages in such a tree count as focused even while another page covers their host.
 */
export const HostScreenFocusedContext = createContext(true);

/** The value for a tree hosted here. Trees can nest, so every host above counts too. */
export function useHostScreenFocused() {
  const focused = useIsFocused();
  return use(HostScreenFocusedContext) && focused;
}

/**
 * Android hardware back while `active` and the owning screen is focused.
 * Keyed on `active` alone: BackHandler calls the newest listener first, so the order must stay the
 * one in which things were opened. Re-registering per render or on focus would shuffle it.
 */
export function useHardwareBack(active: boolean, onBack: () => boolean) {
  // The sidebar's route stays unfocused under the page beside it.
  const inSidebar = usePaneRole() === "sidebar";
  // A retained tab stays mounted while another tab is shown.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const hostFocused = use(HostScreenFocusedContext);
  const focused = (useIsFocused() || inSidebar) && tabActive && hostFocused;
  const handleBack = useEffectEvent(() => focused && onBack());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while there is something to close
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => handleBack());
    return () => subscription.remove();
  }, [active]);
}
