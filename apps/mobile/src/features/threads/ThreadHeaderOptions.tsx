import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ReactNode } from "react";

import { uuidv4 } from "../../lib/uuid";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useHomeThreadActionMenu } from "../home/HomeThreadActionMenu";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useThreadListNow } from "./use-thread-list-now";

export type ThreadHeaderOptionsMenu = Pick<
  ReturnType<typeof useHomeThreadActionMenu>,
  "menuActions" | "handleMenuAction"
>;

/** The open thread's row actions, for its header: the same menu the thread lists offer. */
export function ThreadHeaderOptions(props: {
  readonly thread: EnvironmentThreadShell;
  readonly children: (menu: ThreadHeaderOptionsMenu) => ReactNode;
}) {
  const { thread } = props;
  const actions = useThreadListActions();
  const selectDetail = useSelectWorkspaceDetail();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const now = useThreadListNow([thread]);
  const settled =
    environments.settlementEnvironmentIds.has(thread.environmentId) &&
    thread.settledOverride === "settled";
  const { menuActions, handleMenuAction, customSnoozeSheet } = useHomeThreadActionMenu({
    thread,
    variant: settled ? "slim" : "card",
    snoozed:
      environments.snoozeEnvironmentIds.has(thread.environmentId) &&
      effectiveSnoozed(thread, { now }),
    now,
    actions: {
      onArchiveThread: actions.archiveThread,
      onDeleteThread: actions.confirmDeleteThread,
      onSettleThread: actions.settleThread,
      onSnoozeThread: actions.snoozeThread,
      onUnsnoozeThread: actions.unsnoozeThread,
      onUnsettleThread: actions.unsettleThread,
      onPinThread: actions.pinThread,
      onUnpinThread: actions.unpinThread,
      onSetThreadAutoSettle: actions.setThreadAutoSettle,
      onRenameThread: actions.renameThread,
      onRegenerateThreadTitle: actions.regenerateThreadTitle,
      onMoveThread: actions.moveThread,
      onNewThreadOnBranch: (source) =>
        selectDetail({
          name: "Thread",
          params: {
            draft: {
              requestId: uuidv4(),
              environmentId: String(source.environmentId),
              projectId: String(source.projectId),
              branch: source.branch,
              worktreePath: source.worktreePath,
            },
          },
        }),
    },
  });
  return (
    <>
      {customSnoozeSheet}
      {props.children({ menuActions, handleMenuAction })}
    </>
  );
}
