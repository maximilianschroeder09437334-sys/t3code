import { use, type ComponentProps } from "react";
import { Platform, ScrollView } from "react-native";

import { usePaneRole } from "../../components/ui/Pane";
import { cn } from "../../lib/cn";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";

/** Whether Home is the iPad's sidebar column, which paints the drawer surface. */
export function useHomeSidebarSurface() {
  const primaryColumn = use(NativePrimaryColumnContext);
  return usePaneRole() === "sidebar" && primaryColumn !== null;
}

/**
 * Home's scroll view. On iOS it registers with the header explicitly (layout and header siblings
 * hide it from UIKit) and takes the surface colour UIKit's scroll-edge material needs.
 */
export function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const sidebarSurface = useHomeSidebarSurface();
  if (Platform.OS !== "ios") return <ScrollView {...props} />;
  return (
    <ScrollViewMarker
      style={{ flex: 1 }}
      scrollEdgeEffects={{
        ...nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version),
        top: Number.parseInt(String(Platform.Version), 10) >= 27 ? "automatic" : "soft",
      }}
    >
      <ScrollView
        {...props}
        className={cn(props.className, sidebarSurface ? "bg-drawer" : "bg-screen")}
      />
    </ScrollViewMarker>
  );
}
