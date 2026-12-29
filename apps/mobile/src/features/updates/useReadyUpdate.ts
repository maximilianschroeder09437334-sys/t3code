import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { AuthEnvironmentMaintainScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readyUpdateModel, updateVersionLabel } from "@t3tools/client-runtime/state/safe-update";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { readyUpdateBuild, readyUpdateInstall } from "../../state/readyUpdate";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react-native";

/** The server's safe-update status and version, as the phone already receives them. */
interface ReadyUpdateServerConfig {
  readonly environment: { readonly serverVersion: string };
  readonly safeUpdate?: Parameters<typeof readyUpdateModel>[0]["safeUpdate"];
}

/** The phone only calls the RPC: the PC does the install. Asks first, as Settings does on the PC. */
export function useReadyUpdate(
  environmentId: EnvironmentId | null,
  serverConfig: ReadyUpdateServerConfig | null,
) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    environmentId === null ? null : readyUpdateBuild({ environmentId, input: {} }),
  );
  const canInstall = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const install = useAtomCommand(readyUpdateInstall, { reportFailure: false });
  const [installing, setInstalling] = useState(false);
  const model = readyUpdateModel({
    build: query.data?.build,
    serverVersion: serverConfig?.environment.serverVersion,
    safeUpdate: serverConfig?.safeUpdate,
    canInstall,
  });

  const requestInstall = () => {
    if (environmentId === null || model.state !== "ready" || installing) return;
    Dialog.alert(
      gt`Install ${{ updateVersionLabel: updateVersionLabel(model.version) }}?`,
      gt`T3 restarts on your PC once every thread has reached a save point. Running threads are asked how long they need, and new runs are held until the update is done.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Install T3 update`,
          onPress: () => {
            setInstalling(true);
            void install({ environmentId, input: {} })
              .then((result) => {
                if (AsyncResult.isFailure(result)) {
                  const error = squashAtomCommandFailure(result);
                  Dialog.alert(
                    gt`Could not install update`,
                    error instanceof Error ? error.message : gt`The request failed.`,
                  );
                }
                query.refresh();
              })
              .finally(() => setInstalling(false));
          },
        },
      ],
    );
  };

  return { model, installing, install: requestInstall };
}
