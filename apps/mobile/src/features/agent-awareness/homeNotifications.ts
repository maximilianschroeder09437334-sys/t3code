import * as Notifications from "expo-notifications";
import Storage from "expo-sqlite/kv-store";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { environmentThreadShells } from "../../state/threads";
import { isAppActive } from "../../lib/appState";
import { environmentServerConfigsAtom } from "../../state/server";
import { hasDirectAndroidPush } from "./androidPushRegistration";
import { agentAwarenessAlertMode } from "./remoteRegistration";
import { notifyOnCompletionAtom } from "./notifyOnCompletion";
import { agentNotificationThreadOnScreen } from "./notificationNavigation";
import {
  createHomeNotificationTracker,
  directPushCoversHomeAsk,
  relayCoversHomeAsk,
  scheduleHomeNotification,
} from "@t3tools/client-runtime/state/homeNotificationState";

function deepLink(thread: EnvironmentThreadShell): string {
  return `/threads/${encodeURIComponent(thread.environmentId)}/${encodeURIComponent(thread.id)}`;
}

/** Uses live shell updates for local alerts without requesting permission or setting up push. */
export function installHomeNotifications(registry: AtomRegistry.AtomRegistry): () => void {
  const collect = createHomeNotificationTracker(Storage);
  const stop = registry.subscribe(
    environmentThreadShells.threadShellsAtom,
    (threads) => {
      for (const { thread, event } of collect(threads, Date.now())) {
        const target = deepLink(thread);
        if (isAppActive() && agentNotificationThreadOnScreen() === target) continue;
        void scheduleHomeNotification(
          event,
          () => registry.get(notifyOnCompletionAtom),
          Notifications.getPermissionsAsync,
          () =>
            Notifications.scheduleNotificationAsync({
              content: {
                title: thread.title,
                body: event.body,
                data: { deepLink: target },
              },
              trigger: null,
            }),
          () => {
            if (event.kind === "done") return hasDirectAndroidPush(thread.environmentId, true);
            const mode = agentAwarenessAlertMode();
            return (
              (hasDirectAndroidPush(thread.environmentId) &&
                directPushCoversHomeAsk(thread, event)) ||
              (mode !== null &&
                registry.get(environmentServerConfigsAtom).get(thread.environmentId)?.environment
                  .capabilities.agentActivityPublishing === true &&
                relayCoversHomeAsk(
                  thread,
                  event,
                  registry.get(notifyOnCompletionAtom),
                  mode === "transitions",
                ))
            );
          },
        ).catch(() => undefined);
      }
    },
    { immediate: true },
  );
  return stop;
}
