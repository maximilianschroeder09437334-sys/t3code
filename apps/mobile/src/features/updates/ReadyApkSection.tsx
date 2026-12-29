import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RelativeTime } from "../../components/RelativeTime";
import { SettingsSection } from "../settings/components/SettingsSection";
import { apkUpdateLabel } from "./apkUpdateLabel";
import { useReadyApk } from "./useReadyApk";
import { T, Var, useGT, useMessages } from "gt-react-native";

/** Offers the Android build waiting on this environment's PC, when it differs from this app. */
export function ReadyApkSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { model, progress, update } = useReadyApk(props.environmentId);
  if (model.state !== "ready") return null;
  return (
    <SettingsSection title={gt`App update available`}>
      <View className="gap-1 p-4">
        <Text className="text-base text-foreground">
          <T>
            Update available: <Var>{model.label}</Var>
          </T>
        </Text>
        <Text className="text-sm text-foreground-muted">
          {progress === null ? (
            <T>
              Built{" "}
              <Var>
                <RelativeTime timestamp={model.builtAt} />
              </Var>
              . Android may ask you to allow installs from T3 Code the first time.
            </T>
          ) : (
            apkUpdateLabel(progress, resolveMessage)
          )}
        </Text>
      </View>
      <ListActionRow
        icon="arrow.down.circle"
        label={gt`Update the app`}
        loading={progress !== null}
        onPress={update}
      />
    </SettingsSection>
  );
}
