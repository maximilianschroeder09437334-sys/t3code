import type { ChecklistItem, ChecklistStatus } from "@t3tools/contracts";

import {
  flattenChecklistTree,
  isFinishedChecklistItem,
  type ChecklistNode,
  type ChecklistRow,
} from "./checklistTree.ts";

/** The checklist's two views: what needs attention now, or every workstream as one row. */
export type ChecklistViewMode = "now" | "workstream";

export const CHECKLIST_VIEW_CONFIG = {
  /** Items a workstream shows when it is first expanded. */
  initialItems: 5,
  /** Further items each "Show more" reveals. */
  moreStep: 10,
} as const;

/** The UI name of a status; the stored value of "doing" stays `doing`. */
export function checklistStatusLabel(status: ChecklistStatus): string {
  switch (status) {
    case "todo":
      return "To do";
    case "doing":
      return "Running";
    case "done":
      return "Done";
    case "dropped":
      return "Dropped";
  }
}

const WAITING_ON_MAXI = /^\s*waiting on maxi\b/i;

/**
 * An open item that waits on the user. The data has no such field, so this follows the workstreams'
 * convention: the title or the note starts with "waiting on Maxi".
 */
export function isWaitingOnUser(item: ChecklistItem): boolean {
  return (
    !isFinishedChecklistItem(item) &&
    (WAITING_ON_MAXI.test(item.title) || WAITING_ON_MAXI.test(item.note))
  );
}

/** The "Now" view lists items that wait on the user and items in progress. */
export function isNowChecklistItem(item: ChecklistItem): boolean {
  return item.status === "doing" || isWaitingOnUser(item);
}

export interface ChecklistCounts {
  readonly running: number;
  readonly waiting: number;
  readonly todo: number;
  readonly done: number;
  readonly dropped: number;
}

/** Counts by state; an open item that waits on the user counts as waiting, not as running or to do. */
export function countChecklistItems(items: ReadonlyArray<ChecklistItem>): ChecklistCounts {
  let running = 0;
  let waiting = 0;
  let todo = 0;
  let done = 0;
  let dropped = 0;
  for (const item of items) {
    if (isWaitingOnUser(item)) waiting += 1;
    else if (item.status === "doing") running += 1;
    else if (item.status === "todo") todo += 1;
    else if (item.status === "done") done += 1;
    else dropped += 1;
  }
  return { running, waiting, todo, done, dropped };
}

/**
 * Counts of the items the Now view leaves out (to do, done, dropped) within the chosen projects.
 * Hidden items are not counted.
 */
export function countOutsideNow(
  items: ReadonlyArray<ChecklistItem>,
  projectTitles: ReadonlyArray<string>,
): ChecklistCounts {
  return countChecklistItems(
    items.filter(
      (item) =>
        !item.hidden &&
        !isNowChecklistItem(item) &&
        (projectTitles.length === 0 ||
          (item.project !== null && projectTitles.includes(item.project))),
    ),
  );
}

/** The quiet line under the Now view: what is not listed, as "5 to do · 12 done". */
export function formatQuietCounts(counts: ChecklistCounts): string {
  return [
    counts.todo > 0 ? `${counts.todo} to do` : null,
    counts.done > 0 ? `${counts.done} done` : null,
    counts.dropped > 0 ? `${counts.dropped} dropped` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

/** A workstream row's summary: "1 waiting on you · 2 running · 5 to do". */
export function formatWorkstreamCounts(counts: ChecklistCounts, showFinished: boolean): string {
  return [
    counts.waiting > 0 ? `${counts.waiting} waiting on you` : null,
    counts.running > 0 ? `${counts.running} running` : null,
    counts.todo > 0 ? `${counts.todo} to do` : null,
    showFinished && counts.done > 0 ? `${counts.done} done` : null,
    showFinished && counts.dropped > 0 ? `${counts.dropped} dropped` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export interface ChecklistWorkstream {
  readonly ws: string;
  readonly nodes: ReadonlyArray<ChecklistNode>;
  readonly counts: ChecklistCounts;
}

function collectItems(nodes: ReadonlyArray<ChecklistNode>, into: ChecklistItem[]): void {
  for (const node of nodes) {
    into.push(node.item);
    collectItems(node.children, into);
  }
}

function hasActiveItem(node: ChecklistNode): boolean {
  return !isFinishedChecklistItem(node.item) || node.children.some(hasActiveItem);
}

/**
 * Groups the tree's top-level nodes by workstream. Workstreams that wait on the user come first,
 * then those with running items, then the rest in file order. Inside a workstream, trees with open
 * items come before finished ones so a short first page still shows live work.
 */
export function groupChecklistByWorkstream(
  nodes: ReadonlyArray<ChecklistNode>,
): ReadonlyArray<ChecklistWorkstream> {
  const order: string[] = [];
  const byWs = new Map<string, ChecklistNode[]>();
  for (const node of nodes) {
    const list = byWs.get(node.item.ws);
    if (list === undefined) {
      order.push(node.item.ws);
      byWs.set(node.item.ws, [node]);
    } else list.push(node);
  }
  const groups = order.map((ws, index) => {
    const wsNodes = byWs.get(ws) ?? [];
    const items: ChecklistItem[] = [];
    collectItems(wsNodes, items);
    const sorted = [...wsNodes.filter(hasActiveItem), ...wsNodes.filter((n) => !hasActiveItem(n))];
    return { group: { ws, nodes: sorted, counts: countChecklistItems(items) }, index };
  });
  const rank = (counts: ChecklistCounts) => (counts.waiting > 0 ? 0 : counts.running > 0 ? 1 : 2);
  return [...groups]
    .sort((a, b) => rank(a.group.counts) - rank(b.group.counts) || a.index - b.index)
    .map(({ group }) => group);
}

/** The first `limit` rows; `remaining` is how many a "Show more" has left to reveal. */
export function limitChecklistRows(
  rows: ReadonlyArray<ChecklistRow>,
  limit: number,
): { readonly rows: ReadonlyArray<ChecklistRow>; readonly remaining: number } {
  const shown = Math.max(0, limit);
  return { rows: rows.slice(0, shown), remaining: Math.max(0, rows.length - shown) };
}

/** One workstream's rows, cut to a page: expanded rows for the tree, then the limit applied. */
export function pageWorkstreamRows(
  workstream: ChecklistWorkstream,
  collapsedIds: ReadonlySet<number>,
  limit: number,
) {
  return limitChecklistRows(flattenChecklistTree(workstream.nodes, collapsedIds), limit);
}

/** The next page size after a tap on "Show more". */
export function nextChecklistLimit(current: number): number {
  return current + CHECKLIST_VIEW_CONFIG.moreStep;
}
