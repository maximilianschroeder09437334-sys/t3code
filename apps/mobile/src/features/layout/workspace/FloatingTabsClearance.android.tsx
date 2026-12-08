import { useState } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import type { FloatingTabsClearanceProps } from "./FloatingTabsClearance";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsMetrics,
} from "./floating-workspace-tabs";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceTabsContext, useWorkspaceTabControls } from "./WorkspaceTabsContext";

/** Keeps a pane's content clear of the floating tab bar drawn over it. */
export function FloatingTabsClearance(props: FloatingTabsClearanceProps) {
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const insets = useSafeAreaInsets();
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  const { scale, fabSize } = useAndroidControlSizing();
  const enabledTabs = useEnabledNavigationTabs();
  const workspace = useWorkspaceTabControls();
  const width = props.paneWidth ?? layoutWidth;
  const barWidth = width === null ? undefined : floatingTabsBarWidth(width, insets.left);
  const bottomClearance =
    insets.bottom +
    FLOATING_TABS.bottom +
    FLOATING_TABS.edge +
    floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize, barWidth).height;
  const active = floatingTabsEnabled && !props.disabled;

  return (
    <View className="flex-1" onLayout={(event) => setLayoutWidth(event.nativeEvent.layout.width)}>
      <WorkspaceTabsContext
        value={active && workspace ? { ...workspace, bottomClearance } : workspace}
      >
        <SafeAreaInsetsContext
          value={
            active && props.reserveSafeAreaBottom ? { ...insets, bottom: bottomClearance } : insets
          }
        >
          {props.children}
        </SafeAreaInsetsContext>
      </WorkspaceTabsContext>
    </View>
  );
}
