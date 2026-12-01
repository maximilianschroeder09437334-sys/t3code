import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { scopedThreadKey } from "../environment/scoped.ts";

export interface SupersessionShell {
  readonly id: ThreadId;
  readonly archivedAt: unknown;
  readonly deletedAt?: unknown;
  readonly supersededBy?: { readonly threadId: ThreadId } | null | undefined;
}

/**
 * The newest live thread in a `supersededBy` chain (P0 -> P1 -> S gives S), or undefined when
 * the thread is not superseded or its successor is missing, archived or deleted, so it shows
 * normally. A missing link mid-chain stops at the last live successor. A cycle (A -> B -> A)
 * resolves to undefined, so every thread in it shows normally.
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
  if (current.supersededBy != null && seen.has(current.supersededBy.threadId)) return undefined;
  return found;
}

/**
 * Live successors of superseded threads, by scoped thread key. Thread lists move such a thread
 * out of the active list the way a settled one leaves it.
 */
export function resolveLiveSuccessorsByThreadKey<
  T extends SupersessionShell & { readonly environmentId: EnvironmentId },
>(threads: ReadonlyArray<T>): ReadonlyMap<string, T> {
  const successors = new Map<string, T>();
  if (!threads.some((thread) => thread.supersededBy != null)) return successors;
  const byKey = new Map(
    threads.map((thread) => [
      scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread,
    ]),
  );
  for (const thread of threads) {
    if (thread.supersededBy == null) continue;
    const successor = resolveLiveSuccessor(thread, (threadId) =>
      byKey.get(scopedThreadKey({ environmentId: thread.environmentId, threadId })),
    );
    if (successor !== undefined) {
      successors.set(
        scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
        successor,
      );
    }
  }
  return successors;
}
