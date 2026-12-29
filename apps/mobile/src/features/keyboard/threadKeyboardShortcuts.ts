import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  createThreadJumpHints,
  threadJumpHintLabels,
} from "@t3tools/client-runtime/thread-jump-hints";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import type { ThreadListRowItem } from "../threads/threadList";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

type ThreadShortcutListItem = ThreadListRowItem | { readonly type: "list-show-more" };
type ThreadJumpListItem = Extract<ThreadShortcutListItem, { type: "list-thread" | "list-pending" }>;

export const threadJumpHints = createThreadJumpHints();

export function threadJumpIndex(command: HardwareKeyboardCommand) {
  return THREAD_JUMP_KEYBINDING_COMMANDS.findIndex((candidate) => candidate === command);
}

/** The thread a jump shortcut picks from threads listed top to bottom. */
export function listedThreadJumpTarget(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  command: HardwareKeyboardCommand,
) {
  const index = threadJumpIndex(command);
  return index < 0 ? null : (threads[index] ?? null);
}

/** Hardware-keyboard jumps to the Nth listed thread; `threads` is in on-screen order. */
export function useListedThreadJumpShortcuts(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  onSelectThread: (thread: EnvironmentThreadShell) => void,
  /** A list covered by another screen leaves the keys to it. */
  enabled = true,
) {
  // The registry re-registers whenever the handler changes, and the list is rebuilt every
  // render, so one stable handler reads the latest list instead.
  const latest = useRef({ threads, onSelectThread });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the stable registry handler reading the latest rendered list
  useLayoutEffect(() => {
    latest.current = { threads, onSelectThread };
  });
  const jumpToThread = useCallback((command: HardwareKeyboardCommand) => {
    const thread = listedThreadJumpTarget(latest.current.threads, command);
    if (thread !== null) latest.current.onSelectThread(thread);
    return true;
  }, []);
  useHardwareKeyboardCommand(
    enabled ? THREAD_JUMP_KEYBINDING_COMMANDS : NO_THREAD_JUMP_COMMANDS,
    jumpToThread,
  );
}

const NO_THREAD_JUMP_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = [];

function threadJumpItems(items: ReadonlyArray<ThreadShortcutListItem>) {
  return items.filter(
    (item): item is ThreadJumpListItem =>
      item.type === "list-thread" || item.type === "list-pending",
  );
}

export function threadJumpTarget(
  items: ReadonlyArray<ThreadShortcutListItem>,
  command: HardwareKeyboardCommand,
) {
  const index = threadJumpIndex(command);
  if (index < 0) return null;
  const jumpItems = threadJumpItems(items);
  const key = threadJumpHints.order(jumpItems.map((item) => item.key))[index];
  return jumpItems.find((item) => item.key === key) ?? null;
}

/**
 * Opens the row a thread jump shortcut names, and returns each row's hint by key while the jump
 * modifier is held, or null.
 */
export function useThreadJumpShortcuts(
  items: ReadonlyArray<ThreadShortcutListItem>,
  listVisible: boolean,
  onSelectThread: (thread: EnvironmentThreadShell) => void,
  onSelectPendingTask: (pendingTask: PendingNewTask) => void,
): ReadonlyMap<string, string> | null {
  const jumpToThread = (command: HardwareKeyboardCommand) => {
    const target = threadJumpTarget(items, command);
    if (!target) return false;
    if (target.type === "list-thread") onSelectThread(target.item.thread);
    else onSelectPendingTask(target.pendingTask);
    return true;
  };
  useHardwareKeyboardCommand(THREAD_JUMP_KEYBINDING_COMMANDS, jumpToThread);
  const hintsVisible = useSyncExternalStore(
    threadJumpHints.subscribe,
    threadJumpHints.getSnapshot,
    threadJumpHints.getSnapshot,
  );
  // A thread can cover the active list and still accept jumps. Only a visible list sets the badges.
  if (!listVisible || !hintsVisible) return null;
  return threadJumpHintLabels(
    threadJumpHints.order(threadJumpItems(items).map((item) => item.key)),
    process.env.EXPO_OS === "ios" ? "ios" : "android",
  );
}
