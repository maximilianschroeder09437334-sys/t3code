import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
  threadHeldLabel,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { useCallback, useMemo, type ReactNode } from "react";
import { Platform, Pressable, Text as RNText, useWindowDimensions, View } from "react-native";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import type { ThreadListProvider } from "../../state/thread-list-environments";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import { getThreadListRowAppearance, selectedThreadRowColors } from "./thread-list-row-appearance";
import { ThreadPrBadge } from "./ThreadPrBadge";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import {
  resolveThreadListProviderStack,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  threadHasUnseenCompletion,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-list";
import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";

export interface StatusLabel {
  // Null when the icon and timer carry the status on their own.
  readonly label: string | Msg | null;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}
export const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadListStatus, StatusLabel>> = {
  connecting: {
    label: msg({ context: "connection status" })`Connecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  reconnecting: {
    label: msg({ context: "connection status" })`Reconnecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  offline: {
    label: msg({ context: "connection status" })`Offline`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  approval: {
    label: msg({ context: "thread status, waiting for approval" })`Approval`,
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    label: msg({ context: "thread status, waiting for user input" })`Input`,
    icon: "questionmark.bubble",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  request: {
    label: msg({ context: "thread status, a guest request is waiting" })`Request`,
    icon: "person.crop.circle",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  preparing: {
    label: msg({ context: "thread status, its workspace is being set up" })`Setting up`,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  working: {
    label: null,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  waiting: {
    label: null,
    icon: "circle.dashed.inset.filled",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  failed: {
    label: msg({ context: "thread status" })`Failed`,
    icon: "exclamationmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  limited: {
    label: msg({ context: "thread status, usage limit reached" })`Limited`,
    icon: "exclamationmark.circle",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
};
export const DONE_STATUS_LABEL: StatusLabel = {
  label: msg({ context: "thread status, turn finished" })`Done`,
  icon: "checkmark.circle",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
};

/** Only held runs are queued: nothing runs, so the row is neutral instead of Working. */
export function heldStatusLabel(label: string): StatusLabel {
  return {
    label,
    icon: "pause",
    className: "text-foreground-muted",
    iconTintClassName: "accent-icon-muted",
  };
}

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

export function ThreadListDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly leadingSpace: boolean;
}) {
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const nowMs = useVisibleSecondClock(Number.isFinite(startedAtMs));
  if (!Number.isFinite(startedAtMs)) return null;
  return (
    <>
      {props.leadingSpace ? " " : null}
      <RNText style={TABULAR_DURATION_STYLE}>
        {formatWorkingDurationLabel(toServerClock(props.environmentId, nowMs) - startedAtMs)}
      </RNText>
    </>
  );
}

/** What a thread row says about its state: the status label, Woke, and unread completion. */
export function resolveThreadRowStatusDisplay(
  thread: Parameters<typeof resolveThreadListRowStatus>[0] &
    Pick<EnvironmentThreadShell, "goal" | "heldRunCount">,
  wokeAt: string | null,
) {
  const status = resolveThreadListRowStatus(thread);
  const isUnread = status === "ready" && threadHasUnseenCompletion(thread);
  const workingLabel = STATUS_LABEL_BY_STATUS[status];
  const heldLabel = threadHeldLabel(thread);
  const showsWoke = status === "ready" && wokeAt !== null;
  const statusLabel =
    (status === "working" && workingLabel !== undefined && thread.goal?.status === "active"
      ? { ...workingLabel, label: msg({ context: "thread status, working toward a goal" })`Goal` }
      : workingLabel) ??
    (isUnread ? DONE_STATUS_LABEL : undefined) ??
    (status === "ready" && heldLabel !== null ? heldStatusLabel(heldLabel) : undefined);
  return { status, isUnread, showsWoke, statusLabel };
}

/** Marks a thread's Woke notice seen, so its row stops showing it. */
export function useAcknowledgeThreadWoke(thread: EnvironmentThreadShell, wokeAt: string | null) {
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  return useCallback(() => {
    if (wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: wokeAt },
    });
  }, [wokeAt, thread.environmentId, thread.id, visitThread]);
}

/**
 * The right end of a thread row's title line: Woke (tap dismisses it), else the status label with
 * its running or waiting timer, else `fallback` (the row's time label).
 */
export function ThreadRowStatusBadge(props: {
  readonly thread: EnvironmentThreadShell;
  readonly selected: boolean;
  readonly wokeAt: string | null;
  readonly onAcknowledgeWoke: () => void;
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { thread, selected } = props;
  const { status, showsWoke, statusLabel } = resolveThreadRowStatusDisplay(thread, props.wokeAt);
  if (showsWoke) {
    return (
      <Pressable
        className="-m-2.5 flex-row items-center gap-1 p-2.5"
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss Woke notification`}
        onPress={props.onAcknowledgeWoke}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="bell.badge"
          size={13}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
          }
          type="monochrome"
          weight="semibold"
        />
        <Text
          className={cn(
            "text-xs font-t3-bold",
            selected ? selectedThreadRowColors.foregroundClassName : "text-warning-foreground",
          )}
        >
          <T>Woke</T>
        </Text>
      </Pressable>
    );
  }
  if (!statusLabel) return props.fallback;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={statusLabel.icon}
        size={13}
        tintColorClassName={
          selected ? selectedThreadRowColors.iconTintClassName : statusLabel.iconTintClassName
        }
        type="monochrome"
        weight="semibold"
      />
      <Text
        className={cn(
          "text-xs font-t3-bold",
          selected ? selectedThreadRowColors.foregroundClassName : statusLabel.className,
        )}
      >
        {statusLabel.label === null ? null : resolveMessage(statusLabel.label)}
        {status === "working" || status === "preparing" ? (
          <ThreadListDuration
            environmentId={thread.environmentId}
            startedAt={resolveThreadWorkingStartedAt(thread)}
            leadingSpace={statusLabel.label !== null}
          />
        ) : status === "waiting" ? (
          <ThreadListDuration
            environmentId={thread.environmentId}
            startedAt={thread.latestRun?.completedAt ?? null}
            leadingSpace={statusLabel.label !== null}
          />
        ) : null}
      </Text>
    </View>
  );
}

/** A row's provider: the providers it has used, the icon of the current one and its name. */
export function useThreadRowProviderDisplay(
  thread: EnvironmentThreadShell,
  providers: ReadonlyArray<ThreadListProvider> | undefined,
  providerInstance: ThreadRowProviderInstance | null,
) {
  const { providerStack, providerIconUrl } = useMemo(() => {
    const provider = providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return {
      providerStack: resolveThreadListProviderStack(thread, providers),
      providerIconUrl: provider?.iconUrl,
    };
  }, [thread, providers]);
  const providerNameLabel = providerInstance
    ? providerInstanceNameLabel({
        provider: providerInstance.driverKind,
        iconUrl: providerIconUrl,
        displayName: providerInstance.displayName,
        showBadge: providerInstance.showBadge,
      })
    : null;
  return { providerStack, providerIconUrl, providerNameLabel };
}

/**
 * The line under a thread row's title: the failure that stopped it or the environment it runs
 * in, then its pull request chip and its provider.
 */
export function ThreadRowMetaLine(props: {
  readonly thread: EnvironmentThreadShell;
  readonly selected: boolean;
  readonly pane?: "screen" | "sidebar";
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly pr: ThreadPrPresentation | null;
  readonly onOpenPullRequests: () => void;
  /** Left padding that lines the text up under a title with a leading project icon. */
  readonly indent?: number;
  /** Chips shown on the same line before the machine label, so the provider icon never gets a row of its own. */
  readonly leading?: ReactNode;
}) {
  const { thread, selected, providerInstance } = props;
  const { fontScale } = useWindowDimensions();
  const machineIconSize = useScaledTextRole("label").fontSize * fontScale;
  const theme = useUniwindTheme();
  const rowAppearance = getThreadListRowAppearance(theme, props.pane === "sidebar", selected);
  const rawStatus = resolveThreadListStatus(thread);
  const status = resolveThreadListRowStatus(thread);
  const { providerStack, providerIconUrl, providerNameLabel } = useThreadRowProviderDisplay(
    thread,
    props.providers,
    providerInstance,
  );
  const primary =
    (rawStatus === "failed" || rawStatus === "limited") && thread.runtime?.lastError ? (
      <Text
        className={cn(
          "flex-1 text-xs",
          selected
            ? selectedThreadRowColors.mutedForegroundClassName
            : status === "limited"
              ? "text-warning-foreground"
              : "text-danger-foreground",
        )}
        numberOfLines={1}
      >
        {thread.runtime.lastError}
      </Text>
    ) : props.environmentLabel ? (
      <View className="min-w-0 flex-1 flex-row items-center gap-1">
        {props.environmentMachine ? (
          <EnvironmentMachineSymbol
            kind={props.environmentMachine}
            size={machineIconSize}
            tintColorClassName={
              selected
                ? selectedThreadRowColors.mutedIconTintClassName
                : rowAppearance.tertiaryIconTintClassName
            }
          />
        ) : null}
        <Text
          className={cn(
            "shrink text-xs",
            selected
              ? selectedThreadRowColors.mutedForegroundClassName
              : rowAppearance.tertiaryForegroundClassName,
          )}
          numberOfLines={1}
        >
          {props.environmentLabel}
        </Text>
      </View>
    ) : (
      <View className="flex-1" />
    );
  return (
    <View
      className={cn("flex-row items-center gap-2", props.leading ? null : "mt-1")}
      style={{ paddingLeft: props.indent ?? 0 }}
    >
      {props.leading ? (
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
          {props.leading}
          {primary}
        </View>
      ) : (
        primary
      )}
      {props.pr ? (
        <ThreadPrBadge
          pr={props.pr}
          onPress={props.onOpenPullRequests}
          mutedIconTintClassName={rowAppearance.mutedIconTintClassName}
        />
      ) : null}
      {providerInstance ? (
        <View className="flex-row items-center">
          {providerStack.slice(0, -1).map((provider) => (
            <View key={provider.instanceId} className="-mr-1 opacity-30">
              <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={12} />
            </View>
          ))}
          <ProviderInstanceIcon
            iconUrl={providerIconUrl}
            provider={providerInstance.driverKind}
            size={14}
            displayName={providerInstance.displayName}
            accentColor={providerInstance.accentColor}
            showBadge={providerInstance.showBadge}
            surfaceColor={rowAppearance.providerIconSurfaceColor}
          />
          {providerNameLabel ? (
            <Text
              className={cn(
                "ml-1.5 text-xs",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : rowAppearance.tertiaryForegroundClassName,
              )}
              ellipsizeMode="middle"
              numberOfLines={1}
              style={{ maxWidth: 140 }}
            >
              {providerNameLabel}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
