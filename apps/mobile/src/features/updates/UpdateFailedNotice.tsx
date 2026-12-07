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
 * After a connected environment comes back on the old version following an update this app saw
 * start, says so once. The line wraps (never one truncated line) and Details shows the reason.
 */
export function UpdateFailedNotice() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const top = useBarInset() + 8;
  const [failed, setFailed] = useState<{
    readonly environmentId: string;
    readonly rolledBackTo: string;
  } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const watchedTargets = useRef(new Map<string, string>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an update this app watched that ends on the old version is a rollback: say so once
  useEffect(() => {
    for (const environment of environments) {
      const serverVersion = environment.serverConfig?.environment.serverVersion;
      if (environment.connection.phase !== "connected" || serverVersion === undefined) continue;
      const inFlightTarget = environment.serverConfig?.safeUpdate?.targetVersion ?? null;
      const decision = decideUpdateFailedNotice({
        inFlightTarget: watchedTargets.current.get(environment.environmentId) ?? null,
        updateInFlight: environment.serverConfig?.safeUpdate !== undefined,
        serverVersion,
      });
      if (inFlightTarget === null) watchedTargets.current.delete(environment.environmentId);
      else watchedTargets.current.set(environment.environmentId, inFlightTarget);
      if (decision.show) {
        setShowDetails(false);
        setFailed({
          environmentId: environment.environmentId,
          rolledBackTo: decision.rolledBackTo,
        });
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
        message={gt`Update failed, rolled back to ${{ rolledBackTo: failed.rolledBackTo }}: nothing lost`}
        description={
          showDetails
            ? detail === undefined || detail === ""
              ? gt`No reason was recorded. The update log has the details.`
              : detail
            : gt`T3 kept running the previous version.`
        }
        tone="danger"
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
