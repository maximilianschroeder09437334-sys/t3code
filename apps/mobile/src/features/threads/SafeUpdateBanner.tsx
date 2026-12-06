import {
  safeUpdateBannerModel,
  safeUpdateWaitingLabel,
  type SafeUpdateStep,
} from "@t3tools/client-runtime/state/safe-update";
import type { SafeUpdateStatus } from "@t3tools/contracts";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

const STEP_LABEL: Readonly<Record<SafeUpdateStep, string>> = {
  checking: "Checking",
  saving: "Saving",
  installing: "Installing",
  restarting: "Restarting",
};

/**
 * The compact notice for a safe update running on the PC. The phone loses the connection while
 * the PC restarts, so a closing phase shows the restart warning until the reconnect clears it.
 */
export function SafeUpdateBanner(props: {
  readonly status: SafeUpdateStatus | null | undefined;
  readonly connected: boolean;
}) {
  const model = safeUpdateBannerModel(props.status, props.connected);
  if (model === null) return null;
  if (model.kind === "restarting") {
    return (
      <View
        accessibilityRole="alert"
        className="mx-3 my-2 rounded-2xl border border-warning-border bg-warning px-3.5 py-3"
      >
        <Text className="font-t3-medium text-sm text-warning-foreground">
          {props.connected ? "Restarting, about 1 min" : "T3 is restarting on your PC, about 1 min"}
        </Text>
        <Text className="mt-0.5 text-xs text-warning-foreground">
          Restarting it yourself cancels the update.
        </Text>
      </View>
    );
  }
  if (model.kind === "waiting") {
    return (
      <View
        accessibilityLiveRegion="polite"
        className="mx-3 my-2 rounded-2xl border border-border bg-card px-3.5 py-3"
      >
        <Text className="font-t3-medium text-sm">
          Update ready, waiting for: {safeUpdateWaitingLabel(model.waitingFor)}
        </Text>
        <Text className="mt-0.5 text-xs text-foreground-muted">
          Nothing is held. T3 updates as soon as they finish.
        </Text>
      </View>
    );
  }
  const now = model.steps.find((entry) => entry.state === "now");
  return (
    <View
      accessibilityLiveRegion="polite"
      className={cn(
        "mx-3 my-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3",
      )}
    >
      <AppActivityIndicator size="small" />
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-sm" numberOfLines={1}>
          Updating T3 to {model.targetVersion}
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {now === undefined ? "" : STEP_LABEL[now.step]}
          {model.minutesLeft === null ? "" : ` · restarts in about ${model.minutesLeft} min`}
        </Text>
      </View>
    </View>
  );
}
