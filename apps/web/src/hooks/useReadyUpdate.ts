import { AuthEnvironmentMaintainScope, type EnvironmentId } from "@t3tools/contracts";
import { readyUpdateModel, updateVersionLabel } from "@t3tools/client-runtime/state/safe-update";
import { useState } from "react";

import { ensureLocalApi } from "../localApi";
import { useEnvironmentScope } from "../state/session";
import type { EnvironmentPresentation } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { readyUpdateBuild, readyUpdateInstall } from "../state/readyUpdate";
import { useAtomCommand } from "../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";

/** Asks first: installing restarts T3 and holds new runs until every thread is at a save point. */
export function useReadyUpdate(
  environmentId: EnvironmentId | null,
  serverConfig: EnvironmentPresentation["serverConfig"] | null,
) {
  const query = useEnvironmentQuery(
    environmentId === null ? null : readyUpdateBuild({ environmentId, input: {} }),
  );
  const canInstall = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const install = useAtomCommand(readyUpdateInstall, { label: "install update" });
  const [installing, setInstalling] = useState(false);
  const model = readyUpdateModel({
    build: query.data?.build,
    serverVersion: serverConfig?.environment.serverVersion,
    safeUpdate: serverConfig?.safeUpdate,
    canInstall,
  });

  const confirmAndInstall = async () => {
    if (environmentId === null || model.state !== "ready" || installing) return;
    setInstalling(true);
    try {
      const confirmed = await ensureLocalApi().dialogs.confirm(
        m(
          msg`Install ${{ updateVersionLabel: updateVersionLabel(model.version) }}?\n\nT3 restarts once every thread has reached a save point. Running threads are asked how long they need, and new runs are held until the update is done.`,
        ),
        { initialFocus: "cancel" },
      );
      if (!confirmed) return;
      const result = await install({ environmentId, input: {} });
      if (result._tag === "Success") {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Update queued")),
            description: m(msg("T3 restarts once threads reach a save point.")),
          }),
        );
        query.refresh();
      } else {
        // The command already toasted the failure; refreshing keeps the row honest.
        query.refresh();
      }
    } finally {
      setInstalling(false);
    }
  };

  return { model, installing, install: confirmAndInstall };
}
