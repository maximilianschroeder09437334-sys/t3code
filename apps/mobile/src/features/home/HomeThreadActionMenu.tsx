import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState, type ReactNode } from "react";

import { Menu } from "../../components/ui/Menu";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { useThreadListV2RowMenu } from "../threads/useThreadListV2RowMenu";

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
}

/** Long-press action menu for a Home row; the child is the pressable row. */
export function HomeThreadActionMenu(props: {
  readonly thread: EnvironmentThreadShell;
  /** "slim" rows are settled threads (Un-settle); "card" rows are everything else. */
  readonly variant: "card" | "slim";
  readonly snoozed?: boolean;
  readonly now: string;
  readonly actions: HomeThreadActions;
  readonly children: ReactNode;
}) {
  const { thread, actions } = props;
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const environmentId = thread.environmentId;
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const { menuActions, handleMenuAction, handleSnooze } = useThreadListV2RowMenu({
    thread,
    variant: props.variant,
    snoozed: props.snoozed,
    snoozePresetMinute: props.now,
    snoozePresets: environments.snoozePresetsByEnvironmentId.get(environmentId),
    settlementSupported: environments.settlementEnvironmentIds.has(environmentId),
    snoozeSupported: environments.snoozeEnvironmentIds.has(environmentId),
    pinningSupported: environments.pinningEnvironmentIds.has(environmentId),
    autoSettleOptOutSupported: environments.autoSettleOptOutEnvironmentIds.has(environmentId),
    notificationControlsSupported:
      environments.notificationControlEnvironmentIds.has(environmentId),
    titleRegenerationSupported: environments.titleRegenerationEnvironmentIds.has(environmentId),
    // Home has no manual order, so Arrange / Move up / Move down are not offered.
    reorderSupported: false,
    ...actions,
    openCustomSnooze: () => setCustomSnoozeOpen(true),
  });
  return (
    <>
      {customSnoozeOpen ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeOpen(false)}
          onSnooze={(until) => {
            setCustomSnoozeOpen(false);
            handleSnooze(until);
          }}
        />
      ) : null}
      <Menu actions={menuActions} onPressAction={handleMenuAction} shouldOpenOnLongPress>
        {props.children}
      </Menu>
    </>
  );
}
