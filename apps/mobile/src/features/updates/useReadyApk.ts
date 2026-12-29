import Constants from "expo-constants";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import * as Dialog from "../../components/ui/Dialog";
import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import { readyApkModel } from "@t3tools/client-runtime/state/safe-update";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SafeUpdateReadyApk } from "@t3tools/contracts/safeUpdate";
import { appAtomRegistry } from "../../state/atom-registry";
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

/** One update run for the whole app, so leaving the screen that started it does not stop it. */
const apkUpdateProgressAtom = Atom.make<ApkUpdateProgress | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-apk-update-progress"),
);

let activeRun: Promise<void> | null = null;
/** Once per app start; a run waits for it so the cleanup never deletes a live download. */
let staleUpdateRemoval: Promise<void> | null = null;

function removeStaleUpdateOnce() {
  staleUpdateRemoval ??= removeStaleApkUpdate();
  return staleUpdateRemoval;
}

function startApkUpdate(input: {
  readonly offer: SafeUpdateReadyApk;
  readonly baseUrl: string;
  /** The download's relative URL, or null after it reported why it could not get one. */
  readonly mintUrl: () => Promise<string | null>;
  readonly fail: (message: string) => void;
  readonly done: () => void;
}) {
  if (activeRun !== null) return;
  const setProgress = (progress: ApkUpdateProgress | null) =>
    appAtomRegistry.set(apkUpdateProgressAtom, progress);
  setProgress({ status: "downloading", fraction: null });
  activeRun = (async () => {
    try {
      await removeStaleUpdateOnce();
      await removeStaleApkUpdate();
      const relativeUrl = await input.mintUrl();
      if (relativeUrl === null) return;
      const url = resolveAssetUrl(input.baseUrl, relativeUrl);
      if (url === null) return input.fail("The download address was not valid.");
      let lastPercent: number | null | undefined;
      const outcome = await runApkUpdate(
        input.offer,
        await makeApkUpdateSteps(url),
        (status, fraction) => {
          if (status === "downloading" && percent(fraction) === lastPercent) return;
          lastPercent = status === "downloading" ? percent(fraction) : undefined;
          setProgress({ status, fraction });
        },
      );
      if (!outcome.ok) input.fail(outcome.message);
    } catch (error) {
      input.fail(error instanceof Error ? error.message : "The update failed.");
    } finally {
      activeRun = null;
      setProgress(null);
      input.done();
    }
  })();
}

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
  const progress = useAtomValue(apkUpdateProgressAtom);
  const model = readyApkModel({ offer: query.data?.apk, installed });

  // The installer replaces the app without returning, so the ~100 MB download stays in the cache.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes a native cache file once per app start; no React state involved
  useEffect(() => {
    if (installed === null) return;
    void removeStaleUpdateOnce();
  }, [installed]);

  const update = () => {
    const offer = query.data?.apk;
    if (environmentId === null || offer === null || offer === undefined) return;
    if (model.state !== "ready" || !Option.isSome(prepared)) return;
    const fail = (message: string) => Dialog.alert(gt`Could not update the app`, message);
    startApkUpdate({
      offer,
      baseUrl: prepared.value.httpBaseUrl,
      mintUrl: async () => {
        const minted = await requestUrl({ environmentId, input: {} });
        if (AsyncResult.isSuccess(minted)) return minted.value.relativeUrl;
        const error = AsyncResult.isFailure(minted) ? squashAtomCommandFailure(minted) : null;
        fail(error instanceof Error ? error.message : "The request failed.");
        return null;
      },
      fail,
      done: () => query.refresh(),
    });
  };

  return { model, progress, update };
}
