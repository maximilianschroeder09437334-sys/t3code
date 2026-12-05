import type { EnvironmentId } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RelativeTime } from "../../components/RelativeTime";
import { SettingsSection } from "../settings/components/SettingsSection";
import { apkUpdateLabel } from "./apkUpdateLabel";
import { useReadyApk } from "./useReadyApk";

/** Offers the Android build waiting on this environment's PC, when it differs from this app. */
export function ReadyApkSection(props: { readonly environmentId: EnvironmentId }) {
  const { model, progress, update } = useReadyApk(props.environmentId);
  if (model.state !== "ready") return null;
  return (
    <SettingsSection title="App update available">
      <View className="gap-1 p-4">
        <Text className="text-base text-foreground">Update available: {model.versionName}</Text>
        <Text className="text-sm text-foreground-muted">
          {progress === null ? (
            <>
              Built <RelativeTime timestamp={model.builtAt} />. Android may ask you to allow
              installs from T3 Code the first time.
            </>
          ) : (
            apkUpdateLabel(progress)
          )}
        </Text>
      </View>
      <ListActionRow
        icon="arrow.down.circle"
        label="Update the app"
        loading={progress !== null}
        onPress={update}
      />
    </SettingsSection>
  );
}
