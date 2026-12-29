import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
} from "./hooks/useSettings";
import { environmentServerConfigsAtom } from "./state/server";
import { webPushSubscribe } from "./state/webPush";
import { createWebPushPreferenceSync } from "./webPushPreferenceSync";

export function webPushCompletionsEnabled(): boolean {
  return resolveThreadAlertKinds(getClientSettings().notificationsOnlyWhenNeeded)
    .notifyOnCompletion;
}

/** Update only a known subscription. Never prompt for permission or re-enable a device. */
export function startWebPushPreferences(registry: AtomRegistry.AtomRegistry) {
  const update = createWebPushPreferenceSync(async (environmentId, input) => {
    const result = await runAtomCommand(
      registry,
      webPushSubscribe,
      { environmentId, input },
      { reportFailure: false, reportDefect: false },
    );
    return result._tag === "Success";
  });
  const sync = () => {
    if (!isClientSettingsHydrated()) return;
    const notifyOnCompletion = webPushCompletionsEnabled();
    for (const [environmentId, config] of registry.get(environmentServerConfigsAtom)) {
      if (!config.environment.capabilities.webPushAlertPreferences) continue;
      let id: string | null;
      try {
        id = localStorage.getItem(`t3:web-push:${environmentId}`);
      } catch {
        // Browsers can deny storage access.
        continue;
      }
      void update(environmentId, id ? { id, notifyOnCompletion } : null);
    }
  };
  subscribeClientSettings(sync);
  subscribeClientSettingsHydration(sync);
  registry.subscribe(environmentServerConfigsAtom, sync, { immediate: true });
}
