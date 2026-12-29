import { useAtomValue } from "@effect/atom-react";
import {
  decideUpdateInstalledToast,
  updateVersionLabel,
} from "@t3tools/client-runtime/state/safe-update";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useRef, useState } from "react";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { Toast } from "../../components/ui/Toast";
import { useBarInset } from "../../components/ui/useBarInset";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react-native";

/** The notice hides itself; the update is done, so it asks nothing of anyone. */
const UPDATE_INSTALLED_NOTICE_MS = 8_000;

/**
 * After a connected environment reports a new server version, says so once per version. The
 * version this device last saw is kept per environment, so a restart of the app never repeats it.
 */
export function UpdateInstalledNotice() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const updatePreferences = useAtomCommand(saveMobilePreferences);
  const top = useBarInset() + 8;
  const [version, setVersion] = useState<string | null>(null);
  const handled = useRef(new Map<string, string>());
  const lastSeen = AsyncResult.isSuccess(preferences)
    ? (preferences.value.lastSeenServerVersions ?? {})
    : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- compares each connected environment's server version with the stored one and persists it once
  useEffect(() => {
    if (lastSeen === null) return;
    const seen: Record<string, string> = {};
    for (const environment of environments) {
      const serverVersion = environment.serverConfig?.environment.serverVersion;
      if (environment.connection.phase !== "connected" || serverVersion === undefined) continue;
      // Preferences lag a write behind, so what this run already handled counts as seen.
      const previous =
        handled.current.get(environment.environmentId) ??
        lastSeen[environment.environmentId] ??
        null;
      const decision = decideUpdateInstalledToast({
        lastSeenVersion: previous,
        serverVersion,
        updateInFlight: environment.serverConfig?.safeUpdate !== undefined,
      });
      if (decision.remember === null || previous === decision.remember) continue;
      handled.current.set(environment.environmentId, decision.remember);
      seen[environment.environmentId] = decision.remember;
      if (decision.show) setVersion(serverVersion);
    }
    if (Object.keys(seen).length > 0) {
      void updatePreferences({
        transform: (current) => ({
          lastSeenServerVersions: { ...current.lastSeenServerVersions, ...seen },
        }),
      });
    }
  }, [environments, lastSeen, updatePreferences]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the notice after a fixed time
  useEffect(() => {
    if (version === null) return;
    const timer = setTimeout(() => setVersion(null), UPDATE_INSTALLED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [version]);

  if (version === null) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System)}
      className="absolute inset-x-3 z-[100]"
      style={{ top }}
      pointerEvents="box-none"
    >
      <Toast
        singleLine
        message={gt`Update installed: ${{ updateVersionLabel: updateVersionLabel(version) }}`}
        description={gt`T3 is up to date.`}
        tone="success"
        dismissMode="swipe"
        onDismiss={() => setVersion(null)}
      />
    </Animated.View>
  );
}
