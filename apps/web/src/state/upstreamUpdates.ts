import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

export const upstreamUpdatesCheck = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:upstream-updates:check",
  tag: WS_METHODS.upstreamUpdatesCheck,
});

export const upstreamUpdatesCached = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:upstream-updates:cached",
  tag: WS_METHODS.upstreamUpdatesCached,
});

export const upstreamUpdatesRollbackPoints = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-command:upstream-updates:rollback-points",
  tag: WS_METHODS.upstreamUpdatesRollbackPoints,
});
