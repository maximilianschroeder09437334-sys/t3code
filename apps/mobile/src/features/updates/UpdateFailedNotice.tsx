import { decideUpdateFailedNotice } from "@t3tools/client-runtime/state/safe-update";
import { useEffect, useRef, useState } from "react";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { Toast } from "../../components/ui/Toast";
import { useBarInset } from "../../components/ui/useBarInset";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useEnvironments } from "../../state/environments";
import { useGT } from "gt-react-native";

/** Long enough to read the line; the Details button keeps it open. */
const UPDATE_FAILED_NOTICE_MS = 16_000;

/**
 * After an update this app saw start was cancelled or rolled back, says so once. The line wraps
 * (never one truncated line) and Details shows the reason.
 */
export function UpdateFailedNotice() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const top = useBarInset() + 8;
  const [failed, setFailed] = useState<{
    readonly environmentId: string;
    readonly notice: "cancelled" | "rolled_back";
    readonly runningVersion: string;
  } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const watchedTargets = useRef(new Map<string, string>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server's report on an update this app watched: say so once
  useEffect(() => {
    for (const environment of environments) {
      const serverVersion = environment.serverConfig?.environment.serverVersion;
      if (environment.connection.phase !== "connected" || serverVersion === undefined) continue;
      const { notice, runningVersion, watch } = decideUpdateFailedNotice({
        watched: watchedTargets.current.get(environment.environmentId) ?? null,
        inFlightTarget: environment.serverConfig?.safeUpdate?.targetVersion ?? null,
        serverVersion,
        failure: environment.serverConfig?.safeUpdateFailure,
      });
      if (watch === null) watchedTargets.current.delete(environment.environmentId);
      else watchedTargets.current.set(environment.environmentId, watch);
      if (notice !== null) {
        setShowDetails(false);
        setFailed({ environmentId: environment.environmentId, notice, runningVersion });
      }
    }
  }, [environments]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the notice after a fixed time unless its details are open
  useEffect(() => {
    if (failed === null || showDetails) return;
    const timer = setTimeout(() => setFailed(null), UPDATE_FAILED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [failed, showDetails]);

  if (failed === null) return null;
  // Read when shown: the reconnected server sends the reason a moment after its version.
  const detail = environments.find(
    (environment) => environment.environmentId === failed.environmentId,
  )?.serverConfig?.safeUpdateFailure?.detail;
  return (
    <Animated.View
      entering={FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System)}
      className="absolute inset-x-3 z-[100]"
      style={{ top }}
      pointerEvents="box-none"
    >
      <Toast
        message={
          failed.notice === "cancelled"
            ? gt`Update cancelled, still on ${{ version: failed.runningVersion }}: nothing lost`
            : gt`Update failed, rolled back to ${{ rolledBackTo: failed.runningVersion }}: nothing lost`
        }
        description={
          showDetails
            ? detail === undefined || detail === ""
              ? gt`No reason was recorded. The update log has the details.`
              : detail
            : failed.notice === "cancelled"
              ? gt`T3 kept running the whole time. Nothing was installed.`
              : gt`T3 kept running the previous version.`
        }
        tone={failed.notice === "cancelled" ? "warning" : "danger"}
        action={{
          label: showDetails ? gt`Hide details` : gt`Details`,
          onPress: () => setShowDetails((open) => !open),
        }}
        dismissMode="swipe"
        onDismiss={() => setFailed(null)}
      />
    </Animated.View>
  );
}
