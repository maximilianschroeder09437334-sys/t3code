import { useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { readyApkModel } from "@t3tools/client-runtime/state/safe-update";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";

import * as Dialog from "../../components/ui/Dialog";
import { readyApkDownloadUrl, readyApkOffer } from "../../state/readyApk";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { type ApkUpdateProgress, parseInstalledApkBuild, runApkUpdate } from "./apkUpdate";
import { makeApkUpdateSteps, removeStaleApkUpdate } from "./apkUpdateSteps";
import { useGT } from "gt-react-native";

/** Whole percent, so a download does not re-render the screen for every chunk. */
function percent(fraction: number | null) {
  return fraction === null ? null : Math.floor(fraction * 100);
}

/** Once per app start: the banner and the Settings row share the cache file, so not per mount. */
let staleUpdateRemoved = false;

/**
 * The Android build the PC offers this app. Hidden on iOS and on builds that embedded no build id,
 * since without it the app cannot tell the offer from what it already runs.
 */
export function useReadyApk(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const installed = useMemo(
    () => (Platform.OS === "android" ? parseInstalledApkBuild(Constants.expoConfig?.extra) : null),
    [],
  );
  const query = useEnvironmentQuery(
    installed === null || environmentId === null
      ? null
      : readyApkOffer({ environmentId, input: {} }),
  );
  const prepared = usePreparedConnection(environmentId);
  const requestUrl = useAtomCommand(readyApkDownloadUrl, { reportFailure: false });
  const [progress, setProgress] = useState<ApkUpdateProgress | null>(null);
  const model = readyApkModel({ offer: query.data?.apk, installed });

  // The installer replaces the app without returning, so the ~100 MB download stays in the cache.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes a native cache file once per app start; no React state involved
  useEffect(() => {
    if (installed === null || staleUpdateRemoved) return;
    staleUpdateRemoved = true;
    void removeStaleApkUpdate();
  }, [installed]);

  const update = () => {
    const offer = query.data?.apk;
    if (environmentId === null || offer === null || offer === undefined || progress !== null)
      return;
    if (model.state !== "ready" || !Option.isSome(prepared)) return;
    const baseUrl = prepared.value.httpBaseUrl;
    const fail = (message: string) => Dialog.alert(gt`Could not update the app`, message);
    setProgress({ status: "downloading", fraction: null });
    void (async () => {
      try {
        await removeStaleApkUpdate();
        const minted = await requestUrl({ environmentId, input: {} });
        if (!AsyncResult.isSuccess(minted)) {
          const error = AsyncResult.isFailure(minted) ? squashAtomCommandFailure(minted) : null;
          return fail(error instanceof Error ? error.message : "The request failed.");
        }
        const url = resolveAssetUrl(baseUrl, minted.value.relativeUrl);
        if (url === null) return fail("The download address was not valid.");
        let lastPercent: number | null | undefined;
        const outcome = await runApkUpdate(
          offer,
          await makeApkUpdateSteps(url),
          (status, fraction) => {
            if (status === "downloading" && percent(fraction) === lastPercent) return;
            lastPercent = status === "downloading" ? percent(fraction) : undefined;
            setProgress({ status, fraction });
          },
        );
        if (!outcome.ok) fail(outcome.message);
      } catch (error) {
        fail(error instanceof Error ? error.message : "The update failed.");
      } finally {
        setProgress(null);
        query.refresh();
      }
    })();
  };

  return { model, progress, update };
}
