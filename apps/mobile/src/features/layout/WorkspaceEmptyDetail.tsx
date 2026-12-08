import { useGT } from "gt-react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace/workspace-tabs-state";

export function WorkspaceEmptyDetail(props: {
  readonly tab?: WorkspaceTab | "settings";
  /** The new-thread composer bar, drawn over the bottom of the pane. */
  readonly composer?: ReactNode;
  readonly onAddConnection?: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const pullRequests = props.tab === "pullRequests";
  const issues = props.tab === "issues";
  const settings = props.tab === "settings";
  if (props.tab !== undefined && props.tab !== "settings" && !workspaceUsesColumns(props.tab))
    return <View className="flex-1 bg-screen" />;
  return (
    <ScreenContent surface="screen">
      <View
        className={
          Platform.OS === "android"
            ? "flex-1 items-center justify-center px-10"
            : "flex-1 items-center justify-center bg-screen px-10"
        }
      >
        {props.onAddConnection ? (
          <View className="w-full max-w-[430px]">
            <EmptyState
              title={gt`No environments connected`}
              detail={gt`Add an environment to load projects and start coding sessions.`}
              variant="plain"
              action={
                <FloatingActionButton
                  label={gt`Add environment`}
                  icon="plus"
                  variant="extended"
                  tone="primary"
                  onPress={props.onAddConnection}
                />
              }
            />
          </View>
        ) : (
          <View className="max-w-[360px] items-center gap-3">
            <SymbolView
              name="sidebar.left"
              size={34}
              tintColorClassName="accent-icon-subtle"
              type="hierarchical"
            />
            <Text className="text-center text-xl font-t3-bold">
              {settings
                ? gt`Select a setting`
                : pullRequests
                  ? gt`Select a pull request`
                  : issues
                    ? gt`Select an issue`
                    : gt`Select a thread`}
            </Text>
            <Text className="text-center text-base text-foreground-muted">
              {settings
                ? gt`Choose a page from the sidebar.`
                : pullRequests
                  ? gt`Choose a pull request from the sidebar to review it.`
                  : issues
                    ? gt`Choose an issue from the sidebar to read it.`
                    : gt`Choose a thread from the sidebar.`}
            </Text>
          </View>
        )}
      </View>
      {props.onAddConnection || !props.composer ? null : (
        // The bar sits at the bottom of what holds it, so end that above the gesture bar.
        <View
          pointerEvents="box-none"
          className="absolute inset-x-0 top-0"
          style={{ bottom: insets.bottom }}
        >
          {props.composer}
        </View>
      )}
    </ScreenContent>
  );
}
