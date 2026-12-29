import * as Atom from "effect/reactivity/Atom";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { FoldedUpdate, updateSwipeHandlers } from "../updates/UpdateNotice";
import {
  updateNoticeKey,
  safeUpdateBannerModel,
  safeUpdateClockLabel,
  safeUpdateCountdownLabel,
  safeUpdateThreadEta,
  safeUpdateWaitingLabel,
  type SafeUpdateBannerModel,
  type SafeUpdateStep,
  type SafeUpdateThreadEta,
} from "@t3tools/client-runtime/state/safe-update";
import type { SafeUpdateStatus } from "@t3tools/contracts/server";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { T, Var, useGT } from "gt-react-native";

const foldedUpdate = Atom.make<string | null>(null).pipe(Atom.keepAlive);

const STEP_LABEL: Readonly<Record<SafeUpdateStep, string>> = {
  checking: "Checking",
  saving: "Saving",
  installing: "Installing",
  restarting: "Restarting",
};

/** The current time, ticking each second while `until` is set (the countdown to T3's return). */
function useNow(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-second timer keeps the countdown in step with the clock while mounted
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return now;
}

/** The asked threads and when each said it reaches a save point; re-read every 30 s. */
function SafeUpdateThreads(props: { readonly threads: SafeUpdateBannerModel["threads"] }) {
  const gt = useGT();
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer keeps "~N min" in step with the clock while mounted
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (props.threads.length === 0) return null;
  const waiting = props.threads.filter((thread) => !thread.ready).length;
  const etaLabel = (eta: SafeUpdateThreadEta) => {
    switch (eta.kind) {
      case "ready":
        return gt`at a save point`;
      case "unanswered":
        return gt`no answer yet`;
      case "at":
        return eta.minutes === null
          ? gt`said ${{ time: eta.clock }}`
          : gt`~${{ minutes: eta.minutes }} min (${{ time: eta.clock }})`;
    }
  };
  return (
    <View className="mt-2 gap-1">
      <Text className="text-xs text-foreground-muted">
        {waiting === 0
          ? gt`All threads are at a save point`
          : gt`Waiting for ${{ count: waiting }} of ${{ total: props.threads.length }} threads`}
      </Text>
      <ScrollView nestedScrollEnabled style={{ maxHeight: 112 }} contentContainerStyle={{ gap: 4 }}>
        {props.threads.map((thread) => {
          const eta = safeUpdateThreadEta(thread, now);
          return (
            <View key={thread.title} className="flex-row items-center gap-2">
              <View
                className={cn(
                  "size-1.5 rounded-full bg-foreground-muted",
                  eta.kind === "ready" && "bg-success",
                )}
              />
              <Text className="min-w-0 flex-1 text-xs" numberOfLines={1}>
                {thread.title}
              </Text>
              <Text
                className={cn(
                  "text-xs text-foreground-muted",
                  eta.kind === "ready" && "text-success-foreground",
                )}
              >
                {etaLabel(eta)}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * The compact notice for a safe update running on the PC. The phone loses the connection while
 * the PC restarts, so a closing phase shows the restart warning until the reconnect clears it.
 */
export function SafeUpdateBanner(props: {
  readonly status: SafeUpdateStatus | null | undefined;
  readonly connected: boolean;
  readonly environmentId?: string;
}) {
  const gt = useGT();
  const model = safeUpdateBannerModel(props.status, props.connected);
  const now = useNow(model?.kind === "restarting" ? model.backAt : null);
  const folded = useAtomValue(foldedUpdate);
  const fold = useAtomSet(foldedUpdate);
  if (model === null) return null;
  const key = updateNoticeKey(props.environmentId, model);
  if (key && key === folded)
    return (
      <FoldedUpdate
        label={
          model.kind === "waiting"
            ? gt`Update queued`
            : gt`Updating T3 to ${{ version: model.versionLabel }}`
        }
        show={() => fold(null)}
      />
    );
  const handlers = key ? updateSwipeHandlers(() => fold(key)) : {};
  const hide = key ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Hide update details`}
      hitSlop={8}
      onPress={() => fold(key)}
      className="self-end"
    >
      <Text className="font-t3-medium text-xs text-primary-text">{gt`Hide`}</Text>
    </Pressable>
  ) : null;
  if (model.kind === "restarting") {
    const countdown = safeUpdateCountdownLabel(model.backAt, now);
    return (
      <View
        accessibilityRole="alert"
        className="mx-3 my-2 rounded-2xl border border-warning-border bg-warning px-3.5 py-3"
      >
        <Text className="font-t3-medium text-sm text-warning-foreground">
          {model.backAt === null
            ? gt`T3 is updating, back in about 1 min`
            : gt`T3 is updating, back ~${{ safeUpdateClockLabel: safeUpdateClockLabel(model.backAt) }}`}
        </Text>
        <Text className="mt-0.5 text-xs text-warning-foreground">
          {countdown === null
            ? gt`Don't reopen T3 on your PC. It reopens by itself.`
            : gt`Don't reopen T3 on your PC. Back in ${{ countdown }}.`}
        </Text>
      </View>
    );
  }
  if (model.kind === "waiting") {
    return (
      <View
        {...handlers}
        accessibilityLiveRegion="polite"
        className="mx-3 my-2 rounded-2xl border border-border bg-card px-3.5 py-3"
      >
        <ScrollView nestedScrollEnabled style={{ maxHeight: 76 }}>
          <Text className="font-t3-medium text-sm">
            <T>
              Update ready, waiting for: <Var>{safeUpdateWaitingLabel(model.waitingFor)}</Var>
            </T>
          </Text>
        </ScrollView>
        <Text className="mt-0.5 text-xs text-foreground-muted">
          <T>Nothing is held. T3 updates as soon as they finish.</T>
        </Text>
        <SafeUpdateThreads threads={model.threads} />
        {hide}
      </View>
    );
  }
  const current = model.steps.find((entry) => entry.state === "now");
  return (
    <View
      {...handlers}
      accessibilityLiveRegion="polite"
      className={cn(
        "mx-3 my-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3",
      )}
    >
      <AppActivityIndicator size="small" />
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-sm" numberOfLines={1}>
          <T>
            Updating T3 to <Var>{model.versionLabel}</Var>
          </T>
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {current === undefined ? "" : STEP_LABEL[current.step]}
          {model.minutesLeft === null
            ? ""
            : gt` · closes in about ${{ minutesLeft: model.minutesLeft }} min`}
          {model.backAt === null
            ? ""
            : gt`, back ~${{ safeUpdateClockLabel: safeUpdateClockLabel(model.backAt) }}`}
        </Text>
        <SafeUpdateThreads threads={model.threads} />
        {hide}
      </View>
    </View>
  );
}
