import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";

/**
 * The thread list's route in split view, where the list is the sidebar beside it: an empty
 * detail with the composer bar. iOS clears the list's bar.
 */
export function WorkspaceListEmptyDetail(props: {
  readonly hasConnections: boolean;
  readonly onAddConnection: () => void;
  readonly composer: ReactNode;
}) {
  const gt = useGT();
  return (
    <>
      <NativeStackScreenOptions
        options={{
          title: "",
          headerTitle: "",
          unstable_headerLeftItems: () => [],
          headerSearchBarOptions: undefined,
          unstable_headerRightItems: () => [],
          unstable_headerToolbarItems: () => [],
        }}
      />
      <AppBar embedded title={gt({ context: "screen title, list of chat threads" })`Threads`} />
      <WorkspaceEmptyDetail
        onAddConnection={
          Platform.OS === "android" && !props.hasConnections ? props.onAddConnection : undefined
        }
        composer={props.composer}
      />
    </>
  );
}
