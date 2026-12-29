import {
  safeUpdateBannerModel,
  updateVersionLabel,
} from "@t3tools/client-runtime/state/safe-update";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RelativeTime } from "../../components/RelativeTime";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SafeUpdateBanner } from "../threads/SafeUpdateBanner";
import { useReadyUpdate } from "./useReadyUpdate";
import { T, Var, useGT } from "gt-react-native";

type ServerConfig = Parameters<typeof useReadyUpdate>[1];

/**
 * Offers the verified desktop build waiting on this environment's PC, when there is one. Once an
 * update runs it shows the same progress card as the thread screen, so Install never looks idle.
 */
export function ReadyUpdateSection(props: {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: ServerConfig;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const { model, installing, install } = useReadyUpdate(props.environmentId, props.serverConfig);
  if (safeUpdateBannerModel(props.serverConfig?.safeUpdate, props.connected) !== null)
    return (
      <SettingsSection title={gt`T3 update`}>
        <SafeUpdateBanner status={props.serverConfig?.safeUpdate} connected={props.connected} />
      </SettingsSection>
    );
  if (model.state === "hidden") return null;
  return (
    <SettingsSection title={gt`Update ready`}>
      <View className="gap-1 p-4">
        <Text className="text-base text-foreground">
          <T>
            Update ready: <Var>{updateVersionLabel(model.version)}</Var>
          </T>
        </Text>
        <Text className="text-sm text-foreground-muted">
          {model.state === "updating" ? (
            gt`An update is already running. T3 restarts when it is done.`
          ) : (
            <T>
              Built{" "}
              <Var>
                <RelativeTime timestamp={model.builtAt} />
              </Var>
              . T3 restarts once every thread has reached a save point.
            </T>
          )}
        </Text>
      </View>
      {model.canInstall ? (
        <ListActionRow
          icon="arrow.up.circle"
          label={gt`Install T3 update`}
          loading={installing}
          onPress={install}
        />
      ) : null}
    </SettingsSection>
  );
}
