import type { ChecklistItem } from "@t3tools/contracts/checklist";
import { describe, expect, it } from "vite-plus/test";
import {
  buildChecklistTree,
  createChainSettledResolver,
  flattenChecklistTree,
  isChecklistItemListed,
  type ChecklistFilter,
  type ChecklistThreadShell,
} from "./checklistTree.ts";

const item = (id: number, extra: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  parent: null,
  title: `item ${id}`,
  ws: "ws",
  project: "P1",
  status: "todo",
  note: "",
  hidden: false,
  updated: 1,
  ownerThreadId: "t1",
  ...extra,
});

const thread = (id: string, extra: Partial<ChecklistThreadShell> = {}): ChecklistThreadShell =>
  ({
    id,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    ...extra,
  }) as ChecklistThreadShell;

const filter = (extra: Partial<ChecklistFilter> = {}): ChecklistFilter => ({
  projectTitles: [],
  showFinished: false,
  chainSettled: () => false,
  ...extra,
});

const ids = (items: ReadonlyArray<ChecklistItem>, f: ChecklistFilter) =>
  flattenChecklistTree(buildChecklistTree(items, f), new Set()).map((row) => [
    row.item.id,
    row.depth,
  ]);

describe("chain settled", () => {
  it("needs the owner settled and no unsettled successor", () => {
    const settled = { settledOverride: "settled" };
    const chain = createChainSettledResolver([
      thread("a", settled),
      thread("b", { supersededBy: { threadId: "b2" } as never, ...settled }),
      thread("b2"),
      thread("c", { archivedAt: "2026-01-01" }),
      thread("d"),
    ]);
    expect(chain("a")).toBe(true);
    expect(chain("c")).toBe(true);
    // b is settled but its live successor b2 is not.
    expect(chain("b")).toBe(false);
    expect(chain("d")).toBe(false);
    // Before the thread list has loaded, unknown or missing owners are not settled.
    expect(chain("nope")).toBe(false);
    expect(chain(null)).toBe(false);
  });

  it("treats an owner missing from a loaded thread list as settled (archived or deleted)", () => {
    const chain = createChainSettledResolver([thread("d")], { threadsLoaded: true });
    expect(chain("gone")).toBe(true);
    expect(chain("d")).toBe(false);
    expect(chain(null)).toBe(false);
  });

  it("follows a superseded owner to its settled successor", () => {
    const chain = createChainSettledResolver([
      thread("old", { supersededBy: { threadId: "new" } as never }),
      thread("new", { settledOverride: "settled" }),
    ]);
    expect(chain("old")).toBe(true);
  });
});

describe("checklist tree", () => {
  const items = [
    item(1),
    item(2, { parent: 1 }),
    item(3, { parent: 2, status: "done" }),
    item(4, { project: "P2", status: "doing" }),
    item(5, { status: "done", hidden: true }),
    item(6, { status: "done", ownerThreadId: "settled" }),
    item(7, { status: "dropped", ownerThreadId: "live" }),
  ];
  const chainSettled = (owner: string | null) => owner === "settled";

  it("nests subtasks, hides settled-chain finished items and hidden ones, keeps live finished ones", () => {
    expect(ids(items, filter({ chainSettled }))).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 0],
      [7, 0],
    ]);
  });

  it("filters by project titles and treats items without a project as unlisted then", () => {
    expect(ids(items, filter({ chainSettled, projectTitles: ["P2"] }))).toEqual([[4, 0]]);
    expect(
      isChecklistItemListed(item(9, { project: null }), filter({ projectTitles: ["P1"] })),
    ).toBe(false);
    expect(isChecklistItemListed(item(9, { project: null }), filter())).toBe(true);
  });

  it("Show finished lists settled-chain and hidden items too", () => {
    expect(ids(items, filter({ chainSettled, showFinished: true })).map(([id]) => id)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it("a hidden task hides its subtasks unless finished items are shown", () => {
    const withHiddenParent = [item(1, { hidden: true }), item(2, { parent: 1 }), item(3)];
    expect(ids(withHiddenParent, filter({ chainSettled }))).toEqual([[3, 0]]);
    expect(ids(withHiddenParent, filter({ chainSettled, showFinished: true }))).toEqual([
      [1, 0],
      [2, 1],
      [3, 0],
    ]);
  });

  it("keeps a settled-chain finished parent as context for a listed child and survives cycles", () => {
    const withHiddenParent = [
      item(1, { status: "done", ownerThreadId: "settled" }),
      item(2, { parent: 1 }),
    ];
    expect(ids(withHiddenParent, filter({ chainSettled }))).toEqual([
      [1, 0],
      [2, 1],
    ]);
    const cyclic = [item(1, { parent: 2 }), item(2, { parent: 1 })];
    expect(ids(cyclic, filter()).length).toBeLessThanOrEqual(2);
  });

  it("a collapsed node keeps its row and drops its descendants", () => {
    const rows = flattenChecklistTree(
      buildChecklistTree(items, filter({ chainSettled })),
      new Set([1]),
    );
    expect(rows.map((row) => [row.item.id, row.hasChildren, row.collapsed])).toEqual([
      [1, true, true],
      [4, false, false],
      [7, false, false],
    ]);
  });
});
