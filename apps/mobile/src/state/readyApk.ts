import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

/** The Android build waiting on one server's PC, if any. */
export const readyApkOffer = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:safe-update:ready-apk",
  tag: WS_METHODS.safeUpdateReadyApk,
  staleTimeMs: 30_000,
  idleTtlMs: 5 * 60_000,
  // Home keeps this mounted all the time; reconnects and remounts already refetch, so poll slowly.
  refreshIntervalMs: 10 * 60_000,
});

/** Mints the signed URL the APK is downloaded from; asked per tap, as the URL expires. */
export const readyApkDownloadUrl = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:safe-update:ready-apk-download",
  tag: WS_METHODS.safeUpdateReadyApkDownload,
});
