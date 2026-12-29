import type { ChecklistItem } from "@t3tools/contracts/checklist";
import { describe, expect, it } from "vite-plus/test";
import { buildChecklistTree, flattenChecklistTree, type ChecklistFilter } from "./checklistTree.ts";
import {
  checklistStatusLabel,
  countChecklistItems,
  countOpenChecklistItems,
  countOutsideNow,
  EMPTY_CHECKLIST_COUNTS,
  formatQuietCounts,
  flattenNowRows,
  formatWorkstreamCounts,
  groupChecklistByWorkstream,
  isNowChecklistItem,
  isWaitingOnUser,
  limitChecklistRows,
  summarizeChecklistViews,
  buildChecklistEnvironmentView,
  nextChecklistLimit,
  pageWorkstreamRows,
} from "./checklistView.ts";

const item = (id: number, extra: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  parent: null,
  title: `item ${id}`,
  ws: "A",
  project: "P1",
  status: "todo",
  note: "",
  hidden: false,
  updated: 1,
  ownerThreadId: null,
  ...extra,
});

const filter = (extra: Partial<ChecklistFilter> = {}): ChecklistFilter => ({
  projectTitles: [],
  showFinished: false,
  chainSettled: () => false,
  ...extra,
});

describe("Now view", () => {
  it("names the doing status Running and keeps the stored value", () => {
    expect(checklistStatusLabel("doing")).toBe("Running");
    expect(checklistStatusLabel("todo")).toBe("To do");
  });

  it("treats a title or note that starts with 'waiting on Maxi' as waiting, unless finished", () => {
    expect(isWaitingOnUser(item(1, { title: "Waiting on Maxi: GO for the merge" }))).toBe(true);
    expect(isWaitingOnUser(item(2, { note: "  waiting on maxi, token needed" }))).toBe(true);
    expect(isWaitingOnUser(item(3, { title: "Not waiting on Maxi" }))).toBe(false);
    expect(isWaitingOnUser(item(4, { title: "waiting on Maxi", status: "done" }))).toBe(false);
  });

  it("lists running and waiting items, with their parents for context", () => {
    const items = [
      item(1, { title: "Parent" }),
      item(2, { parent: 1, status: "doing" }),
      item(3, { parent: 1 }),
      item(4, { title: "waiting on Maxi: pick" }),
      item(5, { status: "done" }),
      item(6, { status: "todo" }),
    ];
    const rows = flattenChecklistTree(
      buildChecklistTree(items, filter({ include: isNowChecklistItem })),
      new Set(),
    );
    expect(rows.map((row) => [row.item.id, row.depth])).toEqual([
      [1, 0],
      [2, 1],
      [4, 0],
    ]);
  });

  it("still honours hidden items and the project filter", () => {
    const items = [
      item(1, { status: "doing", hidden: true }),
      item(2, { status: "doing", project: "P2" }),
      item(3, { status: "doing" }),
    ];
    const rows = flattenChecklistTree(
      buildChecklistTree(items, filter({ include: isNowChecklistItem, projectTitles: ["P1"] })),
      new Set(),
    );
    expect(rows.map((row) => row.item.id)).toEqual([3]);
  });
});

describe("Now rows and merged reports", () => {
  it("shows a running child of a to-do parent even when By workstream collapsed the parent", () => {
    const items = [item(1, { title: "Parent" }), item(2, { parent: 1, status: "doing" })];
    const tree = buildChecklistTree(items, filter({ include: isNowChecklistItem }));
    const collapsedInWorkstream = new Set([1]);
    expect(flattenChecklistTree(tree, collapsedInWorkstream).map((row) => row.item.id)).toEqual([
      1,
    ]);
    expect(flattenNowRows(tree).map((row) => row.item.id)).toEqual([1, 2]);
    expect(flattenNowRows(tree).every((row) => !row.hasChildren)).toBe(true);
  });

  it("builds the Now view with the collapsed parent's running child and the quiet counts", () => {
    const items = [
      item(1, { title: "Parent" }),
      item(2, { parent: 1, status: "doing" }),
      item(3),
      item(4, { status: "done", ownerThreadId: "settled" }),
    ];
    const view = buildChecklistEnvironmentView(items, {
      mode: "now",
      projectTitles: [],
      showFinished: false,
      chainSettled: (id) => id === "settled",
    });
    expect(view.kind === "now" && view.rows.map((row) => row.item.id)).toEqual([1, 2]);
    // Parent 1 is on screen above its running child, so only item 3 is left out.
    expect(view.kind === "now" && formatQuietCounts(view.quiet)).toBe("1 to do");
  });

  it("summarizes several environments into one row total and one quiet count", () => {
    const now = (todo: number, done: number) => ({
      kind: "now" as const,
      rows: [],
      quiet: { ...EMPTY_CHECKLIST_COUNTS, todo, done },
    });
    const merged = summarizeChecklistViews([now(2, 0), now(1, 3)]);
    expect(merged).toMatchObject({ rows: 0, listed: true });
    expect(formatQuietCounts(merged.quiet)).toBe("3 to do · 3 done");
    expect(summarizeChecklistViews([]).listed).toBe(false);
  });
});

describe("counts", () => {
  const items = [
    item(1, { status: "doing" }),
    item(2, { status: "doing", title: "waiting on Maxi: ok" }),
    item(3),
    item(4),
    item(5, { status: "done" }),
    item(6, { status: "dropped" }),
  ];

  it("counts waiting items apart from running and to do", () => {
    expect(countChecklistItems(items)).toEqual({
      running: 1,
      waiting: 1,
      todo: 2,
      done: 1,
      dropped: 1,
    });
  });

  it("formats the quiet line and the workstream summary", () => {
    const counts = countChecklistItems(items);
    expect(formatQuietCounts(counts)).toBe("2 to do · 1 done · 1 dropped");
    expect(formatWorkstreamCounts(counts, false)).toBe("1 waiting on you · 1 running · 2 to do");
    expect(formatWorkstreamCounts(counts, true)).toBe(
      "1 waiting on you · 1 running · 2 to do · 1 done · 1 dropped",
    );
    expect(formatQuietCounts(countChecklistItems([]))).toBe("");
  });
});

describe("counts outside Now", () => {
  const outside = (items: ChecklistItem[], extra: Partial<ChecklistFilter> = {}) =>
    countOutsideNow(items, { projectTitles: [], chainSettled: () => false, ...extra });

  it("leaves out running, waiting, hidden and other-project items", () => {
    const items = [
      item(1, { status: "doing" }),
      item(2, { title: "waiting on Maxi" }),
      item(3),
      item(4, { status: "done" }),
      item(5, { status: "done", hidden: true }),
      item(6, { project: "P2" }),
    ];
    expect(outside(items, { projectTitles: ["P1"] })).toEqual({
      running: 0,
      waiting: 0,
      todo: 1,
      done: 1,
      dropped: 0,
    });
    expect(outside(items).todo).toBe(2);
  });

  it("leaves out finished items of a settled chain and items under a hidden parent", () => {
    const items = [
      item(1, { status: "done", ownerThreadId: "settled" }),
      item(2, { status: "dropped", ownerThreadId: "settled" }),
      item(3, { status: "done", ownerThreadId: "live" }),
      item(4, { title: "Hidden parent", hidden: true }),
      item(5, { parent: 4 }),
      item(6, { parent: 5, status: "done" }),
      item(7, { status: "todo", ownerThreadId: "settled" }),
    ];
    expect(outside(items, { chainSettled: (id) => id === "settled" })).toEqual({
      running: 0,
      waiting: 0,
      todo: 1,
      done: 1,
      dropped: 0,
    });
  });
});

describe("workstream grouping", () => {
  const items = [
    item(1, { ws: "Quiet" }),
    item(2, { ws: "Busy", status: "doing" }),
    item(3, { ws: "Busy", parent: 2 }),
    item(4, { ws: "Asking", title: "Waiting on Maxi: token" }),
    item(5, { ws: "Quiet", status: "done" }),
    item(6, { ws: "Quiet", status: "doing" }),
  ];
  const groups = groupChecklistByWorkstream(
    buildChecklistTree(items, filter({ showFinished: true })),
  );

  it("puts waiting workstreams first, then running, then the rest", () => {
    expect(groups.map((group) => group.ws)).toEqual(["Asking", "Quiet", "Busy"]);
  });

  it("counts a workstream's items including subtasks", () => {
    const busy = groups.find((group) => group.ws === "Busy");
    expect(busy?.counts).toEqual({ running: 1, waiting: 0, todo: 1, done: 0, dropped: 0 });
  });

  it("lists open trees before finished ones inside a workstream", () => {
    const quiet = groups.find((group) => group.ws === "Quiet");
    expect(quiet?.nodes.map((node) => node.item.id)).toEqual([1, 6, 5]);
  });
});

describe("show more", () => {
  const rows = flattenChecklistTree(
    buildChecklistTree(
      Array.from({ length: 12 }, (_, index) => item(index + 1)),
      filter(),
    ),
    new Set(),
  );

  it("cuts to the limit and reports what is left", () => {
    const page = limitChecklistRows(rows, 5);
    expect(page.rows.map((row) => row.item.id)).toEqual([1, 2, 3, 4, 5]);
    expect(page.remaining).toBe(7);
    expect(limitChecklistRows(rows, 50)).toEqual({ rows, remaining: 0 });
  });

  it("grows the limit by one step and pages a workstream", () => {
    expect(nextChecklistLimit(5)).toBe(15);
    const [group] = groupChecklistByWorkstream(
      buildChecklistTree(
        rows.map((r) => r.item),
        filter(),
      ),
    );
    expect(pageWorkstreamRows(group!, new Set(), 5).remaining).toBe(7);
    expect(pageWorkstreamRows(group!, new Set(), nextChecklistLimit(5)).remaining).toBe(0);
  });
});

describe("countOpenChecklistItems", () => {
  it("counts to do and running items, not done, dropped or hidden ones", () => {
    expect(
      countOpenChecklistItems([
        item(1, { status: "todo" }),
        item(2, { status: "doing" }),
        item(3, { status: "done" }),
        item(4, { status: "dropped" }),
        item(5, { status: "todo", hidden: true }),
      ]),
    ).toBe(2);
  });
});
