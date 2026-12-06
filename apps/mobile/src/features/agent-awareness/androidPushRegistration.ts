import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AtomRegistry } from "effect/reactivity";
import { AppState, Platform } from "react-native";

import { loadOrCreateAgentAwarenessDeviceId } from "../../persistence/imperative";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { registerAndroidPush } from "../../state/webPush";
import {
  configureAndroidAgentNotifications,
  supportsAndroidAgentNotifications,
} from "./androidNotifications";
import { currentAgentAwarenessUserId } from "./remoteRegistration";

// The native receiver only needs an identity that matches between registration and push.
const SELF_HOSTED_USER_ID = "self-hosted";

/** Registers when the device, token or identity changed for that server, or on a forced refresh. */
function environmentsToRegister(input: {
  readonly connected: ReadonlyArray<string>;
  readonly registered: ReadonlyMap<string, string>;
  readonly signature: string;
  readonly force: boolean;
}): ReadonlyArray<string> {
  return input.connected.filter(
    (environmentId) => input.force || input.registered.get(environmentId) !== input.signature,
  );
}

/** Android gets pushes straight from each connected T3 server, so no T3 Connect account is needed. */
export function installAndroidPushRegistration(registry: AtomRegistry.AtomRegistry): () => void {
  if (Platform.OS !== "android" || !supportsAndroidAgentNotifications()) return () => undefined;
  const registered = new Map<string, string>();
  let running = false;
  let again = false;
  let forceNext = false;

  const sync = async (force: boolean) => {
    forceNext ||= force;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const forced = forceNext;
        forceNext = false;
        const connected = registry.get(connectedEnvironmentIdsAtom);
        if (connected.length === 0) continue;
        const token = await Notifications.getDevicePushTokenAsync().catch(() => null);
        if (token?.type !== "android" || typeof token.data !== "string" || !token.data.trim())
          continue;
        const deviceId = await loadOrCreateAgentAwarenessDeviceId();
        const relayUserId = currentAgentAwarenessUserId();
        const userId = relayUserId ?? SELF_HOSTED_USER_ID;
        // A signed-in relay account has already configured the receiver with its identity.
        if (relayUserId === null) configureAndroidAgentNotifications(deviceId, userId, false);
        const signature = [deviceId, userId, token.data.trim()].join("\u0001");
        const targets = environmentsToRegister({
          connected,
          registered,
          signature,
          force: forced,
        });
        await Promise.all(
          targets.map(async (environmentId) => {
            const result = await runAtomCommand(
              registry,
              registerAndroidPush,
              {
                environmentId: environmentId as EnvironmentId,
                input: {
                  deviceId,
                  userId,
                  token: token.data.trim(),
                  label: Constants.deviceName?.trim() || "Android device",
                  ...(Constants.expoConfig?.android?.package
                    ? { packageName: Constants.expoConfig.android.package }
                    : {}),
                },
              },
              { reportFailure: false, reportDefect: false },
            );
            if (result._tag === "Success") registered.set(environmentId, signature);
          }),
        );
      } while (again);
    } finally {
      running = false;
    }
  };

  const stopConnections = registry.subscribe(connectedEnvironmentIdsAtom, () => void sync(false), {
    immediate: true,
  });
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void sync(true);
  });
  const tokenListener = Notifications.addPushTokenListener(() => void sync(false));
  return () => {
    stopConnections();
    appState.remove();
    tokenListener.remove();
  };
}
