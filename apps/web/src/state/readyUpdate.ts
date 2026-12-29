import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

/** The desktop build waiting to be installed on one server, if any. */
export const readyUpdateBuild = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:safe-update:ready-build",
  tag: WS_METHODS.safeUpdateReadyBuild,
  staleTimeMs: 30_000,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 60_000,
});

export const readyUpdateInstall = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:safe-update:install-ready",
  tag: WS_METHODS.safeUpdateInstallReady,
});
