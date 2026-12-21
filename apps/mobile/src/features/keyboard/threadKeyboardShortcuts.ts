import { useCallback, useLayoutEffect, useRef } from "react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";

import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import type { ThreadListRowItem } from "../threads/threadList";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

type ThreadShortcutListItem = ThreadListRowItem | { readonly type: "list-show-more" };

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

export function threadJumpTarget(
  items: ReadonlyArray<ThreadShortcutListItem>,
  command: HardwareKeyboardCommand,
) {
  let index = threadJumpIndex(command);
  if (index < 0) return null;
  for (const item of items) {
    if (item.type !== "list-thread" && item.type !== "list-pending") continue;
    if (index-- === 0) return item;
  }
  return null;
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

export function useThreadJumpShortcuts(
  items: ReadonlyArray<ThreadShortcutListItem>,
  onSelectThread: (thread: EnvironmentThreadShell) => void,
  onSelectPendingTask: (pendingTask: PendingNewTask) => void,
) {
  const jumpToThread = (command: HardwareKeyboardCommand) => {
    const target = threadJumpTarget(items, command);
    if (target?.type === "list-thread") onSelectThread(target.item.thread);
    if (target?.type === "list-pending") onSelectPendingTask(target.pendingTask);
    return true;
  };
  useHardwareKeyboardCommand(THREAD_JUMP_KEYBINDING_COMMANDS, jumpToThread);
}
