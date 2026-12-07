import { updateVersionLabel } from "@t3tools/client-runtime/state/safe-update";
import { T, useGT, Var } from "gt-react";

import { useReadyUpdate } from "../../hooks/useReadyUpdate";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Offers the desktop build that is built and verified, when this server has one waiting. */
export function ReadyUpdateSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const environmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const { model, installing, install } = useReadyUpdate(
    environmentId,
    environment?.serverConfig ?? null,
  );
  if (model.state === "hidden") return null;
  return (
    <SettingsSection id="ready-update" title={gt`Update ready`}>
      <SettingsRow
        {...setting("ready-update")}
        title={gt`Update ready: ${{ version: updateVersionLabel(model.version) }}`}
        description={
          model.state === "updating" ? (
            gt`An update is already running. T3 restarts when it is done.`
          ) : (
            <T>
              Built{" "}
              <Var>
                <RelativeTime timestamp={model.builtAt} />
              </Var>
              . T3 restarts once every thread has reached a save point.
            </T>
          )
        }
        control={
          model.canInstall ? (
            <Button size="sm" disabled={installing} onClick={() => void install()}>
              {installing ? gt`Installing…` : gt`Install T3 update`}
            </Button>
          ) : undefined
        }
      />
    </SettingsSection>
  );
}
