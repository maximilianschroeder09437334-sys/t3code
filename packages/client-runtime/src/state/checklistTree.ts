import type { ChecklistItem } from "@t3tools/contracts/checklist";
import { resolveLiveSuccessor, type SupersessionShell } from "./threadSupersession.ts";

export const isFinishedChecklistItem = (item: Pick<ChecklistItem, "status">): boolean =>
  item.status === "done" || item.status === "dropped";

/** The thread fields that decide whether a thread is settled, plus the supersession chain. */
export interface ChecklistThreadShell extends SupersessionShell {
  readonly settledOverride?: string | null | undefined;
}

/** A thread that is archived, deleted or settled by the user no longer needs its workstream's items. */
function isChecklistThreadSettled(thread: ChecklistThreadShell): boolean {
  return (
    thread.archivedAt != null || thread.deletedAt != null || thread.settledOverride === "settled"
  );
}

/**
 * Whether an item's owner chain is settled: the newest live successor of the owner decides. Once
 * the thread list has loaded, a missing owner was archived or deleted and counts as settled.
 */
export function createChainSettledResolver(
  threads: ReadonlyArray<ChecklistThreadShell>,
  options: { readonly threadsLoaded: boolean } = { threadsLoaded: false },
): (ownerThreadId: string | null) => boolean {
  const byId = new Map<string, ChecklistThreadShell>(threads.map((thread) => [thread.id, thread]));
  const cache = new Map<string, boolean>();
  return (ownerThreadId) => {
    if (ownerThreadId === null) return false;
    const cached = cache.get(ownerThreadId);
    if (cached !== undefined) return cached;
    const owner = byId.get(ownerThreadId);
    const settled =
      owner === undefined
        ? options.threadsLoaded
        : isChecklistThreadSettled(
            resolveLiveSuccessor(owner, (threadId) => byId.get(threadId)) ?? owner,
          );
    cache.set(ownerThreadId, settled);
    return settled;
  };
}

export interface ChecklistFilter {
  /** Titles of the chosen T3 projects; empty lists every project. */
  readonly projectTitles: ReadonlyArray<string>;
  /** Also lists finished items whose chain is settled, and items that were hidden. */
  readonly showFinished: boolean;
  readonly chainSettled: (ownerThreadId: string | null) => boolean;
  /** Extra per-item test (the "Now" view); an item that fails it is not listed by itself. */
  readonly include?: ((item: ChecklistItem) => boolean) | undefined;
}

/**
 * Whether an item is listed by itself (ancestors of listed items are kept for context by
 * `buildChecklistTree`). A finished item whose owner chain is settled leaves the list, as does a
 * hidden one, unless finished items are shown.
 */
export function isChecklistItemListed(item: ChecklistItem, filter: ChecklistFilter): boolean {
  if (
    filter.projectTitles.length > 0 &&
    (item.project === null || !filter.projectTitles.includes(item.project))
  ) {
    return false;
  }
  if (filter.include !== undefined && !filter.include(item)) return false;
  if (filter.showFinished) return true;
  if (item.hidden) return false;
  return !(isFinishedChecklistItem(item) && filter.chainSettled(item.ownerThreadId));
}

export interface ChecklistNode {
  readonly item: ChecklistItem;
  readonly children: ReadonlyArray<ChecklistNode>;
}

/** Whether the item or one of its ancestors is hidden; a hidden task hides its whole subtree. */
export function isUnderHiddenItem(
  item: ChecklistItem,
  byId: ReadonlyMap<number, ChecklistItem>,
): boolean {
  const seen = new Set<number>();
  let current: ChecklistItem | undefined = item;
  while (current !== undefined && !seen.has(current.id)) {
    if (current.hidden) return true;
    seen.add(current.id);
    current = current.parent === null ? undefined : byId.get(current.parent);
  }
  return false;
}

/**
 * Listed items as a tree, in file order. A listed item whose parent is not listed keeps the parent
 * as context. Unless finished items are shown, a hidden item takes its subtasks with it.
 */
export function buildChecklistTree(
  items: ReadonlyArray<ChecklistItem>,
  filter: ChecklistFilter,
): ReadonlyArray<ChecklistNode> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const shown = new Set<number>();
  for (const item of items) {
    if (!isChecklistItemListed(item, filter)) continue;
    if (!filter.showFinished && isUnderHiddenItem(item, byId)) continue;
    // Walk up with a guard against cycles in a hand-edited file.
    let current: ChecklistItem | undefined = item;
    while (current !== undefined && !shown.has(current.id)) {
      shown.add(current.id);
      current = current.parent === null ? undefined : byId.get(current.parent);
    }
  }
  const childrenOf = new Map<number | null, ChecklistItem[]>();
  for (const item of items) {
    if (!shown.has(item.id)) continue;
    const parent = item.parent !== null && shown.has(item.parent) ? item.parent : null;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), item]);
  }
  const visited = new Set<number>();
  const build = (parent: number | null): ReadonlyArray<ChecklistNode> =>
    (childrenOf.get(parent) ?? [])
      .filter((item) => !visited.has(item.id) && visited.add(item.id))
      .map((item) => ({ item, children: build(item.id) }));
  return build(null);
}

export interface ChecklistRow {
  readonly item: ChecklistItem;
  readonly depth: number;
  readonly hasChildren: boolean;
  readonly collapsed: boolean;
}

/** The tree as the list renders it: collapsed nodes keep their row and drop their descendants. */
export function flattenChecklistTree(
  nodes: ReadonlyArray<ChecklistNode>,
  collapsedIds: ReadonlySet<number>,
): ReadonlyArray<ChecklistRow> {
  const rows: ChecklistRow[] = [];
  const visit = (list: ReadonlyArray<ChecklistNode>, depth: number) => {
    for (const node of list) {
      const collapsed = node.children.length > 0 && collapsedIds.has(node.item.id);
      rows.push({ item: node.item, depth, hasChildren: node.children.length > 0, collapsed });
      if (!collapsed) visit(node.children, depth + 1);
    }
  };
  visit(nodes, 0);
  return rows;
}
