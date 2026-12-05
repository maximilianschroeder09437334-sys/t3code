import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { sortPinnedThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";

/**
 * Home's Pinned section: the pinned threads among its rows, in the order the Chats list keeps
 * them (their pin order), and the rest. A parked (snoozed or settled) thread has no row, so
 * it stays in its parked shelf as in the Chats list.
 */
export function splitHomePinnedRows<T extends { readonly thread: EnvironmentThreadShell }>(
  rows: ReadonlyArray<T>,
  /**
   * The pinned section's thread keys in the order the list shows it, which leads the server's
   * pin order while a move is still being written; rows it does not name follow in pin order.
   */
  shownOrder?: ReadonlyArray<string>,
): { readonly pinned: ReadonlyArray<T>; readonly rest: ReadonlyArray<T> } {
  const pinnedRows = rows.filter((row) => row.thread.pinnedAt != null);
  if (pinnedRows.length === 0) return { pinned: [], rest: rows };
  const rowByThread = new Map(pinnedRows.map((row) => [row.thread, row] as const));
  const inPinOrder = sortPinnedThreadsByOrderKey(pinnedRows.map((row) => row.thread));
  const shownIndex = new Map((shownOrder ?? []).map((key, index) => [key, index] as const));
  const threadIndex = (thread: EnvironmentThreadShell) =>
    shownIndex.get(scopedThreadKey(thread.environmentId, thread.id)) ?? Number.MAX_SAFE_INTEGER;
  const ordered =
    shownIndex.size === 0
      ? inPinOrder
      : // A stable sort keeps the pin order among rows the shown order does not name.
        [...inPinOrder].sort((a, b) => threadIndex(a) - threadIndex(b));
  return {
    pinned: ordered.map((thread) => rowByThread.get(thread)!),
    rest: rows.filter((row) => row.thread.pinnedAt == null),
  };
}
