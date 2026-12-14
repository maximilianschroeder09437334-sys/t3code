// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- the lock protocol is plain file I/O, so the test drives real temp files and mtimes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";

import {
  parseChecklistItems,
  readChecklistSnapshot,
  resolveChecklistPaths,
  setChecklistHidden,
  type ChecklistPaths,
} from "./ChecklistFile.ts";

let dir: string;
let paths: ChecklistPaths;

const item = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  parent: null,
  title: `item ${id}`,
  ws: "T3 next features",
  project: "T3 Code Hooks",
  status: "todo",
  note: "",
  hidden: false,
  by: "T3 next features",
  created: 1,
  updated: 1,
  ...extra,
});

beforeEach(() => {
  dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-checklist-"));
  paths = {
    checklistFile: NodePath.join(dir, "checklist.json"),
    boardFile: NodePath.join(dir, "board.json"),
  };
  NodeFS.writeFileSync(
    paths.checklistFile,
    JSON.stringify({ version: 1, next_id: 3, items: [item(1), item(2, { parent: 1 })] }),
  );
  NodeFS.writeFileSync(
    paths.boardFile,
    JSON.stringify({ owners: { "T3 next features": { thread: "mcp:launch:abc", since: 1 } } }),
  );
});

afterEach(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

describe("resolveChecklistPaths", () => {
  it("expands ~, puts the board next to the checklist by default and is off when empty", () => {
    expect(
      resolveChecklistPaths(
        { checklistFile: "~/.codex/state/checklist.json", boardFile: "" },
        "/h",
      ),
    ).toEqual({
      checklistFile: NodePath.resolve("/h/.codex/state/checklist.json"),
      boardFile: NodePath.resolve("/h/.codex/state/board.json"),
    });
    expect(
      resolveChecklistPaths({ checklistFile: "/a/c.json", boardFile: "~/b.json" }, "/h")?.boardFile,
    ).toBe(NodePath.resolve("/h/b.json"));
    expect(resolveChecklistPaths({ checklistFile: "  ", boardFile: "" }, "/h")).toBeNull();
  });
});

describe("readChecklistSnapshot", () => {
  it("joins the board's owner thread onto each item", () => {
    const snapshot = readChecklistSnapshot(paths);
    expect(snapshot.state).toBe("ok");
    expect(snapshot.items.map((entry) => [entry.id, entry.parent, entry.ownerThreadId])).toEqual([
      [1, null, "mcp:launch:abc"],
      [2, 1, "mcp:launch:abc"],
    ]);
  });

  it("reports off and missing instead of failing, and skips malformed items", () => {
    expect(readChecklistSnapshot(null)).toEqual({ state: "disabled", items: [] });
    NodeFS.rmSync(paths.checklistFile);
    expect(readChecklistSnapshot(paths)).toEqual({ state: "missing", items: [] });
    expect(
      parseChecklistItems(
        { items: [item(1, { status: "weird" }), "x", item(2, { ws: "Nobody" })] },
        new Map(),
      ).map((entry) => [entry.id, entry.ownerThreadId]),
    ).toEqual([[2, null]]);
  });
});

describe("setChecklistHidden", () => {
  it("writes only the hidden flag and updated, keeps other fields, and removes lock and tmp", async () => {
    await setChecklistHidden(paths, { id: 2, hidden: true }, 99);
    const written = JSON.parse(NodeFS.readFileSync(paths.checklistFile, "utf8"));
    expect(written.next_id).toBe(3);
    expect(written.items[0]).toEqual(item(1));
    expect(written.items[1]).toEqual(item(2, { parent: 1, hidden: true, updated: 99 }));
    expect(NodeFS.existsSync(`${paths.checklistFile}.lock`)).toBe(false);
    expect(NodeFS.existsSync(`${paths.checklistFile}.tmp`)).toBe(false);
  });

  it("takes over a lock that is older than the stale limit", async () => {
    const lock = `${paths.checklistFile}.lock`;
    NodeFS.writeFileSync(lock, "");
    const old = new Date(1_000_000_000_000);
    NodeFS.utimesSync(lock, old, old);
    await setChecklistHidden(paths, { id: 1, hidden: true }, 5);
    expect(JSON.parse(NodeFS.readFileSync(paths.checklistFile, "utf8")).items[0].hidden).toBe(true);
  });

  it("rejects an unknown item or a turned-off checklist without touching the file", async () => {
    const before = NodeFS.readFileSync(paths.checklistFile, "utf8");
    await expect(setChecklistHidden(paths, { id: 9, hidden: true })).rejects.toMatchObject({
      reason: "not_found",
    });
    await expect(setChecklistHidden(null, { id: 1, hidden: true })).rejects.toMatchObject({
      reason: "disabled",
    });
    expect(NodeFS.readFileSync(paths.checklistFile, "utf8")).toBe(before);
    expect(NodeFS.existsSync(`${paths.checklistFile}.lock`)).toBe(false);
  });
});
