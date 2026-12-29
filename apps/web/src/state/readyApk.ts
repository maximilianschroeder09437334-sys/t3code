import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

/** The Android build waiting on one server's PC, if any; Settings compares each phone with it. */
export const readyApkOffer = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:safe-update:ready-apk",
  tag: WS_METHODS.safeUpdateReadyApk,
  staleTimeMs: 30_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 60_000,
});
