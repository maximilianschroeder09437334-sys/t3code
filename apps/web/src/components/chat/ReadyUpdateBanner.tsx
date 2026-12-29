import * as Atom from "effect/reactivity/Atom";
import { useAtomValue, useAtomSet } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  readyUpdateBannerVisible,
  updateVersionLabel,
} from "@t3tools/client-runtime/state/safe-update";
import { T, useGT, Var } from "gt-react";
import { DownloadIcon } from "lucide-react";
import { useReadyUpdate } from "~/hooks/useReadyUpdate";
import type { EnvironmentPresentation } from "~/state/environments";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** The build the user last dismissed; kept for this app session, and a newer build shows again. */
const dismissedReadyUpdateAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-ready-update-dismissed"),
);

/** A dismissible notice that a verified desktop build is waiting, with the install action. */
export function useReadyUpdateBannerItem(
  environmentId: EnvironmentId | null,
  serverConfig: EnvironmentPresentation["serverConfig"] | null,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const { model, installing, install } = useReadyUpdate(environmentId, serverConfig);
  const dismissedKey = useAtomValue(dismissedReadyUpdateAtom);
  const dismiss = useAtomSet(dismissedReadyUpdateAtom);
  if (model.state === "hidden" || !readyUpdateBannerVisible(model, null)) return null;
  const key = JSON.stringify([environmentId, model.key]);
  if (dismissedKey === key)
    return {
      id: "ready-update",
      variant: "info",
      group: "environment",
      icon: <DownloadIcon />,
      title: gt`Update ready: ${{ version: updateVersionLabel(model.version) }}`,
      actions: (
        <Button size="xs" variant="ghost" onClick={() => dismiss(null)}>{gt`Show update`}</Button>
      ),
    };
  return {
    id: "ready-update",
    variant: "info",
    group: "environment",
    icon: <DownloadIcon />,
    title: gt`Update ready: ${{ version: updateVersionLabel(model.version) }}`,
    description: (
      <T>
        Built{" "}
        <Var>
          <RelativeTime timestamp={model.builtAt} />
        </Var>
        . T3 restarts once threads reach a save point.
      </T>
    ),
    actions: (
      <Button size="xs" variant="ghost" disabled={installing} onClick={() => void install()}>
        {installing ? gt`Installing…` : gt`Install T3 update`}
      </Button>
    ),
    dismissLabel: gt`Dismiss update notice`,
    swipeToDismiss: true,
    onDismiss: () => dismiss(key),
  };
}
