import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { scopedThreadKey } from "../environment/scoped.ts";

export interface SupersessionShell {
  readonly id: ThreadId;
  readonly archivedAt: unknown;
  readonly deletedAt?: unknown;
  readonly supersededBy?: { readonly threadId: ThreadId } | null | undefined;
}

/**
 * The chain head: the newest non-archived thread in a `supersededBy` chain, in any state. A cycle
 * or a missing/archived first successor gives undefined, so those threads show normally.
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

/**
 * Chain predecessors by head key: every non-head thread of a chain, grouped under the head
 * `resolveLiveSuccessorsByThreadKey` gives it, in input order. Archived and deleted threads are
 * left out. A chain is one row: members never list on their own, they nest under the head.
 */
export function resolveChainPredecessorsByHeadKey<
  T extends SupersessionShell & { readonly environmentId: EnvironmentId },
>(threads: ReadonlyArray<T>): ReadonlyMap<string, ReadonlyArray<T>> {
  const heads = resolveLiveSuccessorsByThreadKey(threads);
  const grouped = new Map<string, T[]>();
  for (const thread of threads) {
    if (thread.archivedAt != null || thread.deletedAt != null) continue;
    const head = heads.get(
      scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
    );
    if (head === undefined) continue;
    const headKey = scopedThreadKey({ environmentId: head.environmentId, threadId: head.id });
    const members = grouped.get(headKey);
    if (members === undefined) grouped.set(headKey, [thread]);
    else members.push(thread);
  }
  return grouped;
}
