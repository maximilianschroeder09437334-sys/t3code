import { useCallback, useLayoutEffect, useRef } from "react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";

import type { ThreadListV2ListItem } from "../threads/threadListV2";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

type ThreadShortcutListItem = ThreadListV2ListItem | { readonly type: "v2-show-more" };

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
  return listedThreadJumpTarget(
    items.flatMap((item) => (item.type === "v2-thread" ? [item.item.thread] : [])),
    command,
  );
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
) {
  useListedThreadJumpShortcuts(
    items.flatMap((item) => (item.type === "v2-thread" ? [item.item.thread] : [])),
    onSelectThread,
  );
}
