import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { useCallback, useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useNowAfter } from "../../lib/clock";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadCanArchive } from "../home/threadArchive";
import { getThreadListNewBranchMenuTitle } from "./thread-list-row-appearance";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import {
  layoutThreadListRowMenuActions as layoutRowMenuGroups,
  resolveThreadListSnoozeGateExpiryMs,
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListSnoozePresets,
} from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadListSwipeActions } from "@t3tools/client-runtime/state/thread-list";
import type { ThreadMoveDestination } from "./threadOrder";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { msg, useGT, type Msg } from "gt-react-native";
import { m } from "../../i18n/messages";

/** A menu action as a table holds it: its `title` is a `msg()` message until the menu opens. */
type UnresolvedMenuAction = Omit<MenuAction, "title"> & { readonly title: Msg | string };

const DELETE_ACTION: UnresolvedMenuAction = {
  id: "delete",
  title: msg({ context: "verb, thread action" })`Delete`,
  image: "trash",
  attributes: { destructive: true },
};

const CARD_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "settle", title: msg({ context: "verb, thread action" })`Settle`, image: "checkmark" },
  DELETE_ACTION,
];

const SLIM_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "unsettle",
    title: msg({ context: "verb, thread action" })`Un-settle`,
    image: "arrow.uturn.backward",
  },
  DELETE_ACTION,
];

const SNOOZED_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "unsnooze", title: msg("Wake thread"), image: "clock" },
  DELETE_ACTION,
];

const LEGACY_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "archive", title: msg({ context: "verb, thread action" })`Archive`, image: "archivebox" },
  DELETE_ACTION,
];

const localized = (action: UnresolvedMenuAction): MenuAction => ({
  ...action,
  title: m(action.title),
});

/** What the row menu needs: the thread, the environment's capabilities, and the list actions. */
export interface ThreadListRowMenuInput {
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly snoozed?: boolean;
  readonly snoozePresetMinute: string;
  readonly snoozePresets: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly autoSnoozeSupported: boolean;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly pinningSupported: boolean;
  readonly autoSettleOptOutSupported: boolean;
  readonly notificationControlsSupported?: boolean;
  readonly titleRegenerationSupported: boolean;
  readonly reorderSupported?: boolean;
  readonly canMoveUp?: boolean;
  readonly canMoveDown?: boolean;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoSettle: (thread: EnvironmentThreadShell, enabled: boolean) => void;
  readonly onMoveThread?: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => void;
  /** Opens the row's Custom… snooze sheet. */
  readonly openCustomSnooze: () => void;
}

/**
 * The thread-list row action menu (long press) and the handlers shared with its swipe actions.
 * Chats rows and Home rows both use it so they offer the same actions.
 */
// The shared layout groups pinned/reorder/secondary actions under More; this hook keeps its own
// slot names, mapped onto them.
function layoutRowMenu(input: {
  readonly direct: readonly MenuAction[];
  readonly reorder: readonly MenuAction[];
  readonly pin: readonly MenuAction[];
  readonly secondary: readonly MenuAction[];
}): MenuAction[] {
  return layoutRowMenuGroups(
    {
      direct: [...input.direct, ...input.pin],
      organize: input.reorder,
      trailing: input.secondary,
    },
    m,
  ) as MenuAction[];
}

export function useThreadListRowMenu(props: ThreadListRowMenuInput) {
  const gt = useGT();
  const {
    thread,
    variant,
    onNewThreadOnBranch,
    onDeleteThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onSettleThread,
    onSnoozeThread,
    onUnsnoozeThread,
    onUnsettleThread,
    onArchiveThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoSettle,
    onMoveThread,
    openCustomSnooze,
  } = props;
  const snoozedRow = props.snoozed === true;
  const isRegeneratingTitle = thread.titleRegeneration != null;
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: true });
  const handleMute = useCallback(
    (notificationsMuted: boolean) => {
      void updateMetadata({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, notificationsMuted },
      });
    },
    [thread.environmentId, thread.id, updateMetadata],
  );
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleRename = useCallback(() => onRenameThread(thread), [onRenameThread, thread]);
  const handleRegenerateTitle = useCallback(
    () => onRegenerateThreadTitle(thread),
    [onRegenerateThreadTitle, thread],
  );
  const handleSettle = useCallback(() => onSettleThread(thread), [onSettleThread, thread]);
  const handleSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );
  const handleUnsnooze = useCallback(() => onUnsnoozeThread(thread), [onUnsnoozeThread, thread]);
  const handleUnsettle = useCallback(() => onUnsettleThread(thread), [onUnsettleThread, thread]);
  const handlePin = useCallback(() => onPinThread(thread), [onPinThread, thread]);
  const handleUnpin = useCallback(() => onUnpinThread(thread), [onUnpinThread, thread]);
  const handleSetAutoSettle = useCallback(
    (enabled: boolean) => onSetThreadAutoSettle(thread, enabled),
    [onSetThreadAutoSettle, thread],
  );
  const handleMoveUp = useCallback(() => onMoveThread?.(thread, "up"), [onMoveThread, thread]);
  const handleMoveDown = useCallback(() => onMoveThread?.(thread, "down"), [onMoveThread, thread]);
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  const canUnsettle = variant === "slim";
  // The gate's only time-dependent edge is the queued-turn grace window, so its
  // expiry is known without a clock: evaluate at the message's own timestamp.
  // A gate held by runtime status has no expiry, and no clock tick opens it.
  const snoozeGateExpiryMs = props.snoozeSupported
    ? resolveThreadListSnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListSwipeActions({
    variant,
    settlementSupported: props.settlementSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  const snoozePresets = resolveThreadListSnoozePresets({
    secondary: swipeActions.secondary,
    now: props.snoozePresetMinute || snoozeGateNow,
    presets: props.snoozePresets,
    autoSnooze: props.autoSnoozeSupported,
  });
  const snoozePresetActions = useMemo<MenuAction[]>(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt`Custom…` },
    ],
    [snoozePresets, gt],
  );
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      props.reorderSupported === true
        ? [
            { id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" },
            {
              id: "move-up",
              title: gt`Move up`,
              image: "arrow.up",
              attributes: { disabled: props.canMoveUp !== true },
            } satisfies MenuAction,
            {
              id: "move-down",
              title: gt`Move down`,
              image: "arrow.down",
              attributes: { disabled: props.canMoveDown !== true },
            } satisfies MenuAction,
          ]
        : [],
    [props.canMoveDown, props.canMoveUp, props.reorderSupported, gt],
  );
  const pinMenuItems = useMemo<MenuAction[]>(
    () =>
      props.pinningSupported
        ? [
            thread.pinnedAt != null
              ? { id: "unpin", title: gt`Unpin`, image: "pin.slash" }
              : { id: "pin", title: gt`Pin`, image: "pin" },
          ]
        : [],
    [props.pinningSupported, thread.pinnedAt, gt],
  );
  const autoSettleMenuItems = useMemo<MenuAction[]>(
    () =>
      props.autoSettleOptOutSupported
        ? [
            {
              id: "auto-settle",
              title: gt`Auto-settle behavior`,
              image: "timer",
              subactions: [
                {
                  id: "auto-settle:enabled",
                  title: gt`Follow settings`,
                  state: thread.autoSettleDisabledAt == null ? "on" : "off",
                },
                {
                  id: "auto-settle:disabled",
                  title: gt`Never`,
                  state: thread.autoSettleDisabledAt == null ? "off" : "on",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [props.autoSettleOptOutSupported, thread.autoSettleDisabledAt, gt],
  );
  const canTurnIntoProject = canTurnThreadIntoProject(thread);
  const titleMenuItems = useMemo<MenuAction[]>(
    () => [
      { id: "rename", title: gt`Rename`, image: "square.and.pencil" },
      ...buildThreadTitleRegenerationMenuItems({
        supported: props.titleRegenerationSupported,
        isRegenerating: isRegeneratingTitle,
      }),
      { id: "mark-unread", title: gt`Mark unread`, image: "envelope.badge" },
      ...(canTurnIntoProject
        ? [
            {
              id: "turn-into-project",
              title: gt`Turn into project`,
              image: "folder.badge.plus",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
    ],
    [canTurnIntoProject, props.titleRegenerationSupported, thread.runtime, isRegeneratingTitle, gt],
  );
  const menuActions = useMemo<MenuAction[]>(() => {
    const direct: MenuAction[] = [
      ...(thread.branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListNewBranchMenuTitle(thread.branch),
              image: "square.and.pencil",
            },
          ]
        : []),
      { id: "copy-thread", title: gt`Copy thread`, image: "text.bubble" },
      { id: "copy-thread-id", title: gt`Copy thread ID`, image: "doc.on.doc" },
    ];
    if (snoozedRow) {
      return layoutRowMenu({
        direct: [...direct, localized(SNOOZED_MENU_ACTIONS[0]!)],
        reorder: [],
        pin: [],
        secondary: [
          ...titleMenuItems,
          ...(props.notificationControlsSupported
            ? [
                {
                  id: thread.notificationsMuted !== false ? "unmute" : "mute",
                  title: thread.notificationsMuted !== false ? gt`Unmute thread` : gt`Mute thread`,
                  image: thread.notificationsMuted !== false ? "bell" : "bell.slash",
                },
              ]
            : []),
          ...autoSettleMenuItems,
          localized(LEGACY_MENU_ACTIONS[0]!),
          localized(SNOOZED_MENU_ACTIONS[1]!),
        ],
      });
    }
    if (!props.settlementSupported) {
      return layoutRowMenu({
        direct: [...direct, localized(LEGACY_MENU_ACTIONS[0]!)],
        reorder: reorderMenuItems,
        pin: pinMenuItems,
        secondary: [...titleMenuItems, localized(LEGACY_MENU_ACTIONS[1]!)],
      });
    }
    if (canUnsettle) {
      return layoutRowMenu({
        direct: [...direct, localized(SLIM_MENU_ACTIONS[0]!)],
        reorder: reorderMenuItems.filter(
          (action) => action.id !== "move-up" && action.id !== "move-down",
        ),
        pin: pinMenuItems,
        secondary: [
          ...titleMenuItems,
          ...(props.notificationControlsSupported
            ? [
                {
                  id: thread.notificationsMuted !== false ? "unmute" : "mute",
                  title: thread.notificationsMuted !== false ? gt`Unmute thread` : gt`Mute thread`,
                  image: thread.notificationsMuted !== false ? "bell" : "bell.slash",
                },
              ]
            : []),
          ...autoSettleMenuItems,
          localized(LEGACY_MENU_ACTIONS[0]!),
          localized(SLIM_MENU_ACTIONS[1]!),
        ],
      });
    }
    return layoutRowMenu({
      direct: [
        ...direct,
        localized(CARD_MENU_ACTIONS[0]!),
        ...(swipeActions.secondary === "snooze"
          ? [{ id: "snooze", title: gt`Snooze`, image: "clock", subactions: snoozePresetActions }]
          : []),
      ],
      reorder: reorderMenuItems,
      pin: pinMenuItems,
      secondary: [
        ...titleMenuItems,
        ...(props.notificationControlsSupported
          ? [
              {
                id: thread.notificationsMuted !== false ? "unmute" : "mute",
                title: thread.notificationsMuted !== false ? gt`Unmute thread` : gt`Mute thread`,
                image: thread.notificationsMuted !== false ? "bell" : "bell.slash",
              },
            ]
          : []),
        ...autoSettleMenuItems,
        localized(LEGACY_MENU_ACTIONS[0]!),
        localized(CARD_MENU_ACTIONS[1]!),
      ],
    });
  }, [
    autoSettleMenuItems,
    props.notificationControlsSupported,
    thread.notificationsMuted,
    canUnsettle,
    pinMenuItems,
    props.settlementSupported,
    reorderMenuItems,
    snoozePresetActions,
    snoozedRow,
    swipeActions.secondary,
    thread.branch,
    titleMenuItems,
    gt,
  ]);
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "settle") handleSettle();
      if (nativeEvent.event === "unsettle") handleUnsettle();
      if (nativeEvent.event === "unsnooze") handleUnsnooze();
      if (nativeEvent.event === "pin") handlePin();
      if (nativeEvent.event === "mute") handleMute(true);
      if (nativeEvent.event === "unmute") handleMute(false);
      if (nativeEvent.event === "unpin") handleUnpin();
      if (nativeEvent.event === "auto-settle:enabled") handleSetAutoSettle(true);
      if (nativeEvent.event === "auto-settle:disabled") handleSetAutoSettle(false);
      if (nativeEvent.event === "arrange") appAtomRegistry.set(threadArrangementOpenAtom, true);
      if (nativeEvent.event === "move-up") handleMoveUp();
      if (nativeEvent.event === "move-down") handleMoveDown();
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "rename") handleRename();
      if (nativeEvent.event === "regenerate-title") handleRegenerateTitle();
      if (nativeEvent.event === "turn-into-project") void turnThreadIntoProject(thread);
      if (nativeEvent.event === "mark-unread") {
        void markThreadUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
      }
      if (nativeEvent.event === "copy-thread") {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, m(msg("Try copying this thread again.")));
        });
      }
      if (nativeEvent.event === "copy-thread-id") {
        copyTextWithHaptic(thread.id, { target: "thread-id" });
      }
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        openCustomSnooze();
        return;
      }
      const snoozeSelection = resolveThreadListSnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets: snoozePresets,
        now: new Date(),
        presets: props.snoozePresets,
      });
      if (snoozeSelection._tag === "selected") {
        handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          m(msg("Could not snooze thread")),
          m(msg("That snooze time has passed. Choose another time.")),
        );
      }
    },
    [
      onNewThreadOnBranch,
      thread,
      handleArchive,
      handleDelete,
      handleRegenerateTitle,
      handleRename,
      handleMoveDown,
      handleMoveUp,
      handlePin,
      handleSettle,
      handleSnooze,
      handleSetAutoSettle,
      handleMute,
      handleUnpin,
      handleUnsettle,
      handleUnsnooze,
      markThreadUnread,
      openCustomSnooze,
      snoozePresets,
      props.snoozePresets,
    ],
  );
  return {
    swipeActions,
    snoozePresetActions,
    menuActions,
    handleMenuAction,
    handleDelete,
    handleSettle,
    handleUnsettle,
    handleUnsnooze,
    handleArchive,
    handleSnooze,
  };
}
