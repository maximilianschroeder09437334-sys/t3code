import type { ThreadId } from "@t3tools/contracts";

export interface SupersessionShell {
  readonly id: ThreadId;
  readonly archivedAt: unknown;
  readonly deletedAt?: unknown;
  readonly supersededBy?: { readonly threadId: ThreadId } | null | undefined;
}

/**
 * The newest live thread in a `supersededBy` chain (P0 -> P1 -> S gives S), or undefined when
 * the thread is not superseded or its successor is missing, archived or deleted, so it shows
 * normally. A missing link mid-chain stops at the last live successor.
 */
export function resolveLiveSuccessor<T extends SupersessionShell>(
  thread: T,
  byId: (threadId: ThreadId) => T | undefined,
): T | undefined {
  const seen = new Set<ThreadId>([thread.id]);
  let found: T | undefined;
  let current: T = thread;
  while (current.supersededBy != null && !seen.has(current.supersededBy.threadId)) {
    const next = byId(current.supersededBy.threadId);
    if (next === undefined || next.archivedAt != null || next.deletedAt != null) break;
    seen.add(next.id);
    found = next;
    current = next;
  }
  return found;
}
