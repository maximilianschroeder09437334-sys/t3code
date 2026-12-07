import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import type { HomeEmptyState } from "./home-empty-state";
import { useGT } from "gt-react-native";

/** What Home shows in place of its rows when no environment is connected or still loading. */
export function HomeEmptyStateView(props: {
  readonly emptyState: HomeEmptyState;
  readonly onAddConnection: () => void;
}) {
  const gt = useGT();
  const { emptyState } = props;
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const sideInsets = columnMetrics?.safeArea;
  const bottomClearance =
    Platform.OS === "ios"
      ? Math.max(sideInsets?.bottom ?? insets.bottom, 24, workspace?.bottomClearance ?? 0)
      : Math.max(insets.bottom, 24);
  return (
    <ScreenContent surface="screen">
      <View
        className="flex-1 items-center justify-center bg-screen px-8"
        style={{
          paddingBottom: bottomClearance,
          paddingTop: emptyTopInset,
          paddingLeft: 32 + (sideInsets?.left ?? 0),
          paddingRight: 32 + (sideInsets?.right ?? 0),
        }}
      >
        <View className="w-full max-w-[430px]">
          <EmptyState
            title={emptyState.title}
            detail={emptyState.detail}
            actionLabel={emptyState.showsAddEnvironment ? gt`Add environment` : undefined}
            onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
            action={
              Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                <FloatingActionButton
                  label={gt`Add environment`}
                  icon="plus"
                  variant="extended"
                  tone="primary"
                  onPress={props.onAddConnection}
                />
              ) : undefined
            }
            variant="plain"
          />
          {emptyState.loading ? (
            <View className="mt-4 items-center">
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            </View>
          ) : null}
        </View>
      </View>
    </ScreenContent>
  );
}
