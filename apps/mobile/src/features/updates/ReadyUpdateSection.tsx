import { updateVersionLabel } from "@t3tools/client-runtime/state/safe-update";
import type { EnvironmentId } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RelativeTime } from "../../components/RelativeTime";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useReadyUpdate } from "./useReadyUpdate";

type ServerConfig = Parameters<typeof useReadyUpdate>[1];

/** Offers the verified desktop build waiting on this environment's PC, when there is one. */
export function ReadyUpdateSection(props: {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: ServerConfig;
}) {
  const { model, installing, install } = useReadyUpdate(props.environmentId, props.serverConfig);
  if (model.state === "hidden") return null;
  return (
    <SettingsSection title="Update ready">
      <View className="gap-1 p-4">
        <Text className="text-base text-foreground">
          Update ready: {updateVersionLabel(model.version)}
        </Text>
        <Text className="text-sm text-foreground-muted">
          {model.state === "updating" ? (
            "An update is already running. T3 restarts when it is done."
          ) : (
            <>
              Built <RelativeTime timestamp={model.builtAt} />. T3 restarts once every thread has
              reached a save point.
            </>
          )}
        </Text>
      </View>
      {model.canInstall ? (
        <ListActionRow
          icon="arrow.up.circle"
          label="Install T3 update"
          loading={installing}
          onPress={install}
        />
      ) : null}
    </SettingsSection>
  );
}
