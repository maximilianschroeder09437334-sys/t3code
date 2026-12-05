import { updateVersionLabel } from "@t3tools/client-runtime/state/safe-update";

import { useReadyUpdate } from "../../hooks/useReadyUpdate";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { searchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Offers the desktop build that is built and verified, when this server has one waiting. */
export function ReadyUpdateSection() {
  const environmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const { model, installing, install } = useReadyUpdate(
    environmentId,
    environment?.serverConfig ?? null,
  );
  if (model.state === "hidden") return null;
  return (
    <SettingsSection id="ready-update" title="Update ready">
      <SettingsRow
        {...searchableSetting("ready-update")}
        title={`Update ready: ${updateVersionLabel(model.version)}`}
        description={
          model.state === "updating" ? (
            "An update is already running. T3 restarts when it is done."
          ) : (
            <>
              Built <RelativeTime timestamp={model.builtAt} />. T3 restarts once every thread has
              reached a save point.
            </>
          )
        }
        control={
          model.canInstall ? (
            <Button size="sm" disabled={installing} onClick={() => void install()}>
              {installing ? "Installing…" : "Install update"}
            </Button>
          ) : undefined
        }
      />
    </SettingsSection>
  );
}
