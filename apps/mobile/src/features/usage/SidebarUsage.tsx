import { useAtomValue } from "@effect/atom-react";
import { useNowMinuteMs } from "../../lib/clock";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  hasActiveSessionLimit,
  type LimitPoolWindow,
  paceRemainingPercent,
  poolWindowResetCredits,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { environmentPresentations } from "../../state/presentation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { ResetCreditBadge } from "./ResetCreditBadge";
import { ResetMarker, resetMarkerFor } from "./ResetMarker";
import { useAccountResetPlan } from "./useAccountResetPlan";
import { useGT } from "gt-react-native";

/** The bar with the red reset marker the Usage page shows, read from the same plan. */
function BarWithMarker(props: {
  readonly member: LimitPoolWindow["members"][number] | undefined;
  readonly now: number;
  readonly children: ReactNode;
}) {
  const account = props.member?.account;
  const plan = useAccountResetPlan(account?.redeem?.environmentId, account?.key ?? "");
  const marker =
    props.member === undefined
      ? null
      : resetMarkerFor(
          props.member.window,
          plan,
          props.member.account.limits.resetCredits,
          props.now,
        );
  return (
    <View className={marker ? "relative mb-5" : "relative"}>
      {props.children}
      {marker ? <ResetMarker percent={marker.percent} label={marker.label} /> : null}
    </View>
  );
}

export function SidebarUsage({ bottomInset = 0 }: { readonly bottomInset?: number }) {
  const gt = useGT();
  const selectTab = useSelectWorkspaceTab();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  // The app-level subscription worker already refreshes limits while active.
  const now = useNowMinuteMs();
  const accounts = collectLimitAccounts(presentations);
  const pools = collectLimitPools(accounts, now);
  const fiveHourActive = hasActiveSessionLimit(accounts, now);
  const rows = pools.flatMap((pool) =>
    displayLimitWindows(pool)
      .filter((window) => window.kind !== "session" || fiveHourActive)
      .map((window) => ({ driver: pool.driver, window })),
  );
  if (rows.length === 0) return null;
  return (
    <Pressable
      style={{ marginBottom: bottomInset }}
      accessibilityRole="button"
      accessibilityLabel={gt`Subscription usage limits`}
      accessibilityHint={gt`Time until reset and percentage remaining. Open detailed usage limits.`}
      onPress={() => selectTab("usage")}
      className="gap-2 px-4 py-3 active:opacity-70"
    >
      {rows.map(({ driver, window }) => {
        const reset = window.resets[0]?.at;
        const stale = window.members.some(({ account }) => {
          const checked = Date.parse(account.limits.checkedAt);
          return (
            !Number.isFinite(checked) ||
            now - checked > 10 * 60_000 ||
            !account.environments.some(
              ({ environmentId }) =>
                presentations.get(environmentId)?.connection.phase === "connected",
            )
          );
        });
        const pace =
          window.members.length === 1 ? paceRemainingPercent(window.members[0]!.window, now) : null;
        return (
          <View key={`${driver}:${window.kind}:${window.id}`} className="gap-1">
            <View className="flex-row justify-between gap-2">
              <View className="min-w-0 shrink flex-row items-center gap-2">
                <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                  {`${driver === "codex" ? "Codex" : driver === "claudeAgent" ? "Claude" : driver} ${window.label}`}
                </Text>
                <ResetCreditBadge count={poolWindowResetCredits(window)} />
              </View>
              <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                {reset === undefined ? "" : `${formatDuration(Math.max(0, reset - now))} / `}
                {Math.round(window.remainingPercent)}%{stale ? " stale" : ""}
              </Text>
            </View>
            <BarWithMarker
              member={window.members.length === 1 ? window.members[0] : undefined}
              now={now}
            >
              <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
                <View
                  className="h-full rounded-full bg-foreground"
                  style={{ width: `${Math.max(0, Math.min(100, window.remainingPercent))}%` }}
                />
                {pace === null ? null : (
                  <View
                    className="absolute top-0 bottom-0 w-0.5 bg-primary"
                    style={{ left: `${Math.max(0, Math.min(99, pace))}%` }}
                  />
                )}
              </View>
            </BarWithMarker>
          </View>
        );
      })}
    </Pressable>
  );
}
