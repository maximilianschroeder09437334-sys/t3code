import type { ChecklistItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildChecklistTree, flattenChecklistTree, type ChecklistFilter } from "./checklistTree.ts";
import {
  checklistStatusLabel,
  countChecklistItems,
  countOutsideNow,
  formatQuietCounts,
  formatWorkstreamCounts,
  groupChecklistByWorkstream,
  isNowChecklistItem,
  isWaitingOnUser,
  limitChecklistRows,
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
  it("leaves out running, waiting, hidden and other-project items", () => {
    const items = [
      item(1, { status: "doing" }),
      item(2, { title: "waiting on Maxi" }),
      item(3),
      item(4, { status: "done" }),
      item(5, { status: "done", hidden: true }),
      item(6, { project: "P2" }),
    ];
    expect(countOutsideNow(items, ["P1"])).toEqual({
      running: 0,
      waiting: 0,
      todo: 1,
      done: 1,
      dropped: 0,
    });
    expect(countOutsideNow(items, []).todo).toBe(2);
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
