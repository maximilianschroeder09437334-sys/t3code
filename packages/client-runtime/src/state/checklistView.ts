import type { ChecklistItem, ChecklistStatus } from "@t3tools/contracts/checklist";
import { mSource, msg, type M } from "gt-i18n";
import {
  buildChecklistTree,
  flattenChecklistTree,
  isChecklistItemListed,
  isFinishedChecklistItem,
  isUnderHiddenItem,
  type ChecklistFilter,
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
export function checklistStatusLabel(status: ChecklistStatus, resolve: M = mSource): string {
  switch (status) {
    case "todo":
      return resolve(msg("To do"));
    case "doing":
      return resolve(msg("Running"));
    case "done":
      return resolve(msg("Done"));
    case "dropped":
      return resolve(msg("Dropped"));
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
 * Only items the By workstream list would show are counted: not hidden ones, not finished ones in a
 * settled chain, not items under a hidden parent, and not items already on screen (`listedIds`, e.g. a
 * to-do parent shown above its running child).
 */
export function countOutsideNow(
  items: ReadonlyArray<ChecklistItem>,
  filter: Pick<ChecklistFilter, "projectTitles" | "chainSettled">,
  listedIds: ReadonlySet<number> = new Set(),
): ChecklistCounts {
  const byId = new Map(items.map((item) => [item.id, item]));
  const listFilter: ChecklistFilter = { ...filter, showFinished: false };
  return countChecklistItems(
    items.filter(
      (item) =>
        !isNowChecklistItem(item) &&
        !listedIds.has(item.id) &&
        isChecklistItemListed(item, listFilter) &&
        !isUnderHiddenItem(item, byId),
    ),
  );
}

export const EMPTY_CHECKLIST_COUNTS: ChecklistCounts = {
  running: 0,
  waiting: 0,
  todo: 0,
  done: 0,
  dropped: 0,
};

const NO_COLLAPSED: ReadonlySet<number> = new Set();

/**
 * The Now view's rows. It ignores the collapse state of By workstream: a running child of a
 * to-do parent that was collapsed there must still show. Rows carry no collapse control
 * (`hasChildren: false`), so a tap in Now cannot change the By workstream state.
 */
export function flattenNowRows(nodes: ReadonlyArray<ChecklistNode>): ReadonlyArray<ChecklistRow> {
  return flattenChecklistTree(nodes, NO_COLLAPSED).map((row) =>
    row.hasChildren ? { ...row, hasChildren: false } : row,
  );
}

/** One environment's checklist as a view lists it. */
export type ChecklistEnvironmentView =
  | {
      readonly kind: "now";
      readonly rows: ReadonlyArray<ChecklistRow>;
      /** What the Now view leaves out, shown as one quiet line. */
      readonly quiet: ChecklistCounts;
    }
  | { readonly kind: "workstream"; readonly groups: ReadonlyArray<ChecklistWorkstream> };

export function buildChecklistEnvironmentView(
  items: ReadonlyArray<ChecklistItem>,
  options: {
    readonly mode: ChecklistViewMode;
    readonly projectTitles: ReadonlyArray<string>;
    readonly showFinished: boolean;
    readonly chainSettled: ChecklistFilter["chainSettled"];
  },
): ChecklistEnvironmentView {
  const { projectTitles, chainSettled } = options;
  if (options.mode === "now") {
    const tree = buildChecklistTree(items, {
      projectTitles,
      showFinished: false,
      chainSettled,
      include: isNowChecklistItem,
    });
    const rows = flattenNowRows(tree);
    return {
      kind: "now",
      rows,
      quiet: countOutsideNow(
        items,
        { projectTitles, chainSettled },
        new Set(rows.map((row) => row.item.id)),
      ),
    };
  }
  const tree = buildChecklistTree(items, {
    projectTitles,
    showFinished: options.showFinished,
    chainSettled,
    // By workstream leaves finished items to "Show finished".
    include: options.showFinished ? undefined : (item) => !isFinishedChecklistItem(item),
  });
  return { kind: "workstream", groups: groupChecklistByWorkstream(tree) };
}

/** Folds the environments' views into one, so the empty message and quiet line show once. */
export function summarizeChecklistViews(views: Iterable<ChecklistEnvironmentView>): {
  readonly listed: boolean;
  readonly rows: number;
  readonly quiet: ChecklistCounts;
} {
  let listed = false;
  let rows = 0;
  const quiet = { ...EMPTY_CHECKLIST_COUNTS };
  for (const view of views) {
    listed = true;
    if (view.kind === "workstream") {
      rows += view.groups.length;
      continue;
    }
    rows += view.rows.length;
    quiet.running += view.quiet.running;
    quiet.waiting += view.quiet.waiting;
    quiet.todo += view.quiet.todo;
    quiet.done += view.quiet.done;
    quiet.dropped += view.quiet.dropped;
  }
  return { listed, rows, quiet };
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

/** Items still to do or running that the user has not hidden, for the Checklist pill's count. */
export function countOpenChecklistItems(items: ReadonlyArray<ChecklistItem>): number {
  return items.filter((item) => !item.hidden && !isFinishedChecklistItem(item)).length;
}
