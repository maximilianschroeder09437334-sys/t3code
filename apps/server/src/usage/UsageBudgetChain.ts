/** What a thread says about the threads around it; ids only. */
export interface ThreadLink {
  readonly threadId: string;
  readonly projectId: string;
  readonly createdAt: string;
  /** The thread that took over from this one. */
  readonly supersededBy: string | null;
  /** The thread this one took over from. */
  readonly succeeds: string | null;
  /** The thread that delegated this one, when it is a subagent. */
  readonly delegatedBy: string | null;
}

export interface ThreadGraph {
  /** The first predecessor of the chain `threadId` is in: the thread no other member leads into. */
  readonly rootOf: (threadId: string) => string | null;
  /** The members of the chain `threadId` is in, without delegated threads. */
  readonly chainOf: (threadId: string) => ReadonlyArray<string>;
  /** The chain's live head: its newest member no other thread took over from. */
  readonly headOf: (threadId: string) => string | null;
  /** The chain plus every delegated descendant of any member (and their own chains); the shared budget's scope. */
  readonly budgetThreadIds: (threadId: string) => ReadonlyArray<string>;
}

/** Successors, predecessors and delegated children of a thread chain all share one budget. */
export function buildThreadGraph(links: ReadonlyArray<ThreadLink>): ThreadGraph {
  const byId = new Map(links.map((link) => [link.threadId, link] as const));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.has(root)) root = parent.get(root)!;
    return root;
  };
  const union = (a: string, b: string) => {
    if (!byId.has(a) || !byId.has(b)) return;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };
  for (const link of links) {
    if (link.supersededBy !== null) union(link.threadId, link.supersededBy);
    if (link.succeeds !== null) union(link.threadId, link.succeeds);
  }
  const members = new Map<string, string[]>();
  for (const link of links) {
    const key = find(link.threadId);
    const group = members.get(key);
    if (group === undefined) members.set(key, [link.threadId]);
    else group.push(link.threadId);
  }
  const children = new Map<string, string[]>();
  for (const link of links) {
    if (link.delegatedBy === null || !byId.has(link.delegatedBy)) continue;
    const group = children.get(link.delegatedBy);
    if (group === undefined) children.set(link.delegatedBy, [link.threadId]);
    else group.push(link.threadId);
  }

  const rootOf = (threadId: string) => {
    if (!byId.has(threadId)) return null;
    const chain = members.get(find(threadId)) ?? [threadId];
    const earliest = (candidates: ReadonlyArray<string>) =>
      candidates.reduce((best, id) => {
        const a = byId.get(id)!;
        const b = byId.get(best)!;
        return a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.threadId < b.threadId)
          ? id
          : best;
      });
    const entry = chain.filter((id) => {
      const link = byId.get(id)!;
      const successorOfSomeone =
        link.succeeds !== null ||
        chain.some((other) => byId.get(other)!.supersededBy === id && other !== id);
      return !successorOfSomeone;
    });
    return earliest(entry.length > 0 ? entry : chain);
  };

  const headOf = (threadId: string) => {
    if (!byId.has(threadId)) return null;
    const chain = members.get(find(threadId)) ?? [threadId];
    const live = chain.filter((id) => {
      const link = byId.get(id)!;
      return (
        link.supersededBy === null &&
        !chain.some((other) => other !== id && byId.get(other)!.succeeds === link.threadId)
      );
    });
    const pool = live.length > 0 ? live : chain;
    return pool.reduce((best, id) => {
      const a = byId.get(id)!;
      const b = byId.get(best)!;
      return a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.threadId > b.threadId)
        ? id
        : best;
    });
  };

  const budgetThreadIds = (threadId: string) => {
    if (!byId.has(threadId)) return [threadId];
    const seen = new Set<string>();
    const pending = [threadId];
    while (pending.length > 0) {
      const next = pending.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      for (const member of members.get(find(next)) ?? [next]) pending.push(member);
      for (const child of children.get(next) ?? []) pending.push(child);
    }
    return [...seen];
  };

  const chainOf = (threadId: string) =>
    byId.has(threadId) ? (members.get(find(threadId)) ?? [threadId]) : [threadId];

  return { rootOf, headOf, chainOf, budgetThreadIds };
}
