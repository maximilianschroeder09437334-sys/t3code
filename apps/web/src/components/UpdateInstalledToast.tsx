import {
  decideUpdateFailedNotice,
  decideUpdateInstalledToast,
  updateVersionLabel,
} from "@t3tools/client-runtime/state/safe-update";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { primaryServerConfigAtom } from "../state/server";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** The toast stays this long; the update is already done, so it asks nothing of anyone. */
const UPDATE_INSTALLED_TOAST_MS = 8_000;

const storageKey = (environmentId: string) => `t3code:last-seen-server-version:${environmentId}`;

function readLastSeenVersion(environmentId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(environmentId));
  } catch {
    return null;
  }
}

function rememberVersion(environmentId: string, version: string) {
  try {
    window.localStorage.setItem(storageKey(environmentId), version);
  } catch {
    // Storage may be full or blocked: the toast then shows again next time, which is harmless.
  }
}

/**
 * Behind the notice's Details button. Reads the reason when opened, not when the notice is made:
 * the reconnected server sends it a moment after it reports its version.
 */
function UpdateFailureDetails() {
  const gt = useGT();
  const detail = useAtomValue(primaryServerConfigAtom)?.safeUpdateFailure?.detail;
  return (
    <p
      className="whitespace-pre-wrap wrap-break-word text-xs text-muted-foreground"
      data-update-failure-details
    >
      {detail === undefined || detail === ""
        ? gt`No reason was recorded. The update log has the details.`
        : detail}
    </p>
  );
}

/**
 * After the server reconnects on a new version, says so once per version. The version this
 * browser last saw is kept per environment, so a reload never repeats the toast.
 */
export function UpdateInstalledToast() {
  const gt = useGT();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const serverVersion = serverConfig?.environment.serverVersion ?? null;
  const updateInFlight = serverConfig?.safeUpdate !== undefined;
  const inFlightTarget = serverConfig?.safeUpdate?.targetVersion ?? null;
  const failure = serverConfig?.safeUpdateFailure;
  const watchedTargetRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server's report on an update this browser watched: say so once
  useEffect(() => {
    if (serverVersion === null) return;
    const { notice, runningVersion, watch } = decideUpdateFailedNotice({
      watched: watchedTargetRef.current,
      inFlightTarget,
      serverVersion,
      failure,
    });
    watchedTargetRef.current = watch;
    if (notice === null) return;
    toastManager.add(
      stackedThreadToast({
        ...(notice === "cancelled"
          ? {
              type: "warning",
              title: gt`Update cancelled, still on ${{ version: runningVersion }}: nothing lost`,
              description: gt`T3 kept running the whole time. Nothing was installed.`,
            }
          : {
              type: "error",
              title: gt`Update failed, rolled back to ${{ version: runningVersion }}: nothing lost`,
              description: gt`T3 kept running the previous version. Details are in the update log.`,
            }),
        timeout: UPDATE_INSTALLED_TOAST_MS * 2,
        data: {
          expandableContent: <UpdateFailureDetails />,
          expandableLabels: { expand: gt`Details`, collapse: gt`Hide details` },
        },
      }),
    );
  }, [serverVersion, inFlightTarget, failure, gt]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the imperative toast and the stored last-seen version in step with the server version
  useEffect(() => {
    if (environmentId === null || serverVersion === null) return;
    const decision = decideUpdateInstalledToast({
      lastSeenVersion: readLastSeenVersion(environmentId),
      serverVersion,
      updateInFlight,
    });
    if (decision.remember !== null) rememberVersion(environmentId, decision.remember);
    if (!decision.show) return;
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`Update installed: ${{ version: updateVersionLabel(serverVersion) }}`,
        description: gt`T3 is up to date.`,
        timeout: UPDATE_INSTALLED_TOAST_MS,
      }),
    );
  }, [environmentId, serverVersion, updateInFlight, gt]);
  return null;
}
