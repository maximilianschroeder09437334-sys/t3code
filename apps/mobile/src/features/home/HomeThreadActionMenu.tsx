import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState, type ReactNode } from "react";

import { Menu } from "../../components/ui/Menu";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import type { ThreadMoveDestination } from "../threads/threadOrder";
import type { HomePinReorder } from "./home-pin-reorder";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { useThreadListRowMenu } from "../threads/useThreadListV2RowMenu";

/** The thread actions the Chats list offers; Home rows get the same ones on long press. */
export interface HomeThreadActions {
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => unknown;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => unknown;
  readonly onSetThreadAutoSettle: (thread: EnvironmentThreadShell, enabled: boolean) => unknown;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => unknown;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onMoveThread: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => Promise<boolean>;
}

export type HomeThreadReorder = Pick<HomePinReorder, "availability" | "supportedEnvironmentIds">;

interface HomeThreadActionMenuInput {
  readonly thread: EnvironmentThreadShell;
  /** "slim" rows are settled threads (Un-settle); "card" rows are everything else. */
  readonly variant: "card" | "slim";
  readonly snoozed?: boolean;
  readonly now: string;
  readonly actions: HomeThreadActions;
  /**
   * Arrange / Move up / Move down, offered on pinned rows: Home orders everything else by
   * status and recency, so only the pin order is the user's to arrange.
   */
  readonly reorder?: HomeThreadReorder;
}

/** One thread's row actions outside the Chats list. Render `customSnoozeSheet` beside the menu. */
export function useHomeThreadActionMenu(props: HomeThreadActionMenuInput) {
  const { thread, actions } = props;
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const environmentId = thread.environmentId;
  const threadKey = scopedThreadKey(environmentId, thread.id);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const { menuActions, handleMenuAction, handleSnooze } = useThreadListRowMenu({
    thread,
    variant: props.variant,
    snoozed: props.snoozed,
    snoozePresetMinute: props.now,
    snoozePresets: environments.snoozePresetsByEnvironmentId.get(environmentId),
    autoSnoozeSupported: environments.autoSnoozeEnvironmentIds.has(environmentId),
    settlementSupported: environments.settlementEnvironmentIds.has(environmentId),
    snoozeSupported: environments.snoozeEnvironmentIds.has(environmentId),
    pinningSupported: environments.pinningEnvironmentIds.has(environmentId),
    autoSettleOptOutSupported: environments.autoSettleOptOutEnvironmentIds.has(environmentId),
    notificationControlsSupported:
      environments.notificationControlEnvironmentIds.has(environmentId),
    titleRegenerationSupported: environments.titleRegenerationEnvironmentIds.has(environmentId),
    reorderSupported:
      props.reorder !== undefined &&
      thread.pinnedAt != null &&
      props.reorder.supportedEnvironmentIds.has(environmentId),
    canMoveUp: props.reorder?.availability.get(threadKey)?.canMoveUp === true,
    canMoveDown: props.reorder?.availability.get(threadKey)?.canMoveDown === true,
    ...actions,
    openCustomSnooze: () => setCustomSnoozeOpen(true),
  });
  const customSnoozeSheet = customSnoozeOpen ? (
    <CustomSnoozeSheet
      onClose={() => setCustomSnoozeOpen(false)}
      onSnooze={(until) => {
        setCustomSnoozeOpen(false);
        handleSnooze(until);
      }}
    />
  ) : null;
  return { menuActions, handleMenuAction, customSnoozeSheet };
}

/** Long-press action menu for a Home row; the child is the pressable row. */
export function HomeThreadActionMenu(
  props: HomeThreadActionMenuInput & { readonly children: ReactNode },
) {
  const { menuActions, handleMenuAction, customSnoozeSheet } = useHomeThreadActionMenu(props);
  return (
    <>
      {customSnoozeSheet}
      <Menu actions={menuActions} onPressAction={handleMenuAction} shouldOpenOnLongPress>
        {props.children}
      </Menu>
    </>
  );
}
