import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthRelayWriteScope } from "@t3tools/contracts/auth";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { installLiveActivityRetries } from "./liveActivityRetries";
import { AppState, Platform } from "react-native";
import { loadOrCreateAgentAwarenessDeviceId } from "../../persistence/imperative";
import { runtime } from "../../lib/runtime";
import { missedLiveActivityUpdates, retryLiveActivityPreferences } from "./liveActivityPreferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentSession, sessionHasScope } from "../../state/session";
import { registerAndroidPush, unregisterAndroidPush } from "../../state/webPush";
import {
  configureAndroidAgentNotifications,
  supportsAndroidAgentNotifications,
} from "./androidNotifications";
import { directAndroidRegistration, directPushReady, planAndroidPush } from "./androidPushPlan";
import { notifyOnCompletionAtom } from "./notifyOnCompletion";
import {
  currentAgentAwarenessUserId,
  subscribeAgentAwarenessRegistrationStatus,
} from "./remoteRegistration";

// The native receiver only needs an identity that matches between registration and push.
const SELF_HOSTED_USER_ID = "self-hosted";

// A successful registration can cover questions without covering completion.
const configuredServers = new Map<string, boolean>();

export function hasDirectAndroidPush(environmentId: EnvironmentId, completion = false): boolean {
  return (
    currentAgentAwarenessUserId() === null &&
    (completion
      ? configuredServers.get(environmentId) === true
      : configuredServers.has(environmentId))
  );
}

/** Android gets pushes straight from each connected T3 server, so no T3 Connect account is needed. */
export function installAndroidPushRegistration(registry: AtomRegistry.AtomRegistry): () => void {
  const stopRetries = installLiveActivityRetries(registry, {
    missed: missedLiveActivityUpdates,
    connected: connectedEnvironmentIdsAtom,
    writable: (get, id) =>
      sessionHasScope(get(environmentSession.sessionStateAtom(id)), AuthRelayWriteScope),
    retry: (ids) => {
      if (currentAgentAwarenessUserId())
        void runtime.runPromiseExit(retryLiveActivityPreferences(ids));
    },
  });
  if (Platform.OS !== "android" || !supportsAndroidAgentNotifications()) return stopRetries;
  const registered = new Map<string, string>();
  // Servers already told to drop this device while T3 Connect is signed in.
  const retired = new Set<string>();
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
        const deviceId = await loadOrCreateAgentAwarenessDeviceId();
        const relayUserId = currentAgentAwarenessUserId();
        if (relayUserId !== null) {
          // Direct registrations from before T3 Connect sign-in would deliver every alert twice.
          const { unregister } = planAndroidPush({
            connected,
            registered,
            retired,
            signature: "",
            force: false,
            relayUserId,
          });
          await Promise.all(
            unregister.map(async (environmentId) => {
              const result = await runAtomCommand(
                registry,
                unregisterAndroidPush,
                { environmentId: environmentId as EnvironmentId, input: { deviceId } },
                { reportFailure: false, reportDefect: false },
              );
              if (result._tag === "Success") {
                retired.add(environmentId);
                registered.delete(environmentId);
                configuredServers.delete(environmentId);
              }
            }),
          );
          continue;
        }
        retired.clear();
        const token = await Notifications.getDevicePushTokenAsync().catch(() => null);
        if (token?.type !== "android" || typeof token.data !== "string" || !token.data.trim())
          continue;
        configureAndroidAgentNotifications(deviceId, SELF_HOSTED_USER_ID, false);
        const registration = directAndroidRegistration(
          deviceId,
          SELF_HOSTED_USER_ID,
          token.data.trim(),
          registry.get(notifyOnCompletionAtom),
        );
        if (registration === null) continue;
        const { signature } = registration;
        const { register: targets } = planAndroidPush({
          connected,
          registered,
          retired,
          signature,
          force: forced,
          relayUserId,
        });
        await Promise.all(
          targets.map(async (environmentId) => {
            const result = await runAtomCommand(
              registry,
              registerAndroidPush,
              {
                environmentId: environmentId as EnvironmentId,
                input: {
                  ...registration.input,
                  // oxlint-disable-next-line t3code/no-untranslated-copy -- device name stored on the server
                  label: Constants.deviceName?.trim() || "Android device",
                  ...(Constants.expoConfig?.android?.package
                    ? { packageName: Constants.expoConfig.android.package }
                    : {}),
                },
              },
              { reportFailure: false, reportDefect: false },
            );
            if (result._tag === "Success") {
              registered.set(environmentId, signature);
              if (directPushReady(result.value))
                configuredServers.set(environmentId, registration.input.notifyOnCompletion);
              else configuredServers.delete(environmentId);
            } else {
              registered.delete(environmentId);
              configuredServers.delete(environmentId);
            }
          }),
        );
      } while (again);
    } finally {
      running = false;
    }
  };

  const stopPreferences = registry.subscribe(notifyOnCompletionAtom, () => void sync(false));
  const stopConnections = registry.subscribe(connectedEnvironmentIdsAtom, () => void sync(false), {
    immediate: true,
  });
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void sync(true);
  });
  // Signing in or out of T3 Connect switches between relay and direct pushes.
  const stopRelayStatus = subscribeAgentAwarenessRegistrationStatus(() => void sync(false));
  const tokenListener = Notifications.addPushTokenListener(() => void sync(false));
  return () => {
    stopConnections();
    stopRetries();
    configuredServers.clear();
    stopPreferences();
    appState.remove();
    stopRelayStatus();
    tokenListener.remove();
  };
}
