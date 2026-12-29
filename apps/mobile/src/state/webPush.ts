import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

export const registerAndroidPush = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "notifications:register-android",
  tag: WS_METHODS.webPushRegisterAndroid,
});

export const unregisterAndroidPush = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "notifications:unregister-android",
  tag: WS_METHODS.webPushUnregisterAndroid,
});
