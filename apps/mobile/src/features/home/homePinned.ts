import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortPinnedThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";

/**
 * Home's Pinned section: the pinned threads among its rows, in the order the Chats list keeps
 * them (their pin order), and the rest. A parked (snoozed or settled) thread has no row, so
 * it stays in its parked shelf as in the Chats list.
 */
export function splitHomePinnedRows<T extends { readonly thread: EnvironmentThreadShell }>(
  rows: ReadonlyArray<T>,
): { readonly pinned: ReadonlyArray<T>; readonly rest: ReadonlyArray<T> } {
  const pinnedRows = rows.filter((row) => row.thread.pinnedAt != null);
  if (pinnedRows.length === 0) return { pinned: [], rest: rows };
  const rowByThread = new Map(pinnedRows.map((row) => [row.thread, row] as const));
  return {
    pinned: sortPinnedThreadsByOrderKey(pinnedRows.map((row) => row.thread)).map((thread) =>
      rowByThread.get(thread)!,
    ),
    rest: rows.filter((row) => row.thread.pinnedAt == null),
  };
}
