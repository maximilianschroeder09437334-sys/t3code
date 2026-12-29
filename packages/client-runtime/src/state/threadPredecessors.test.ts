import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  filterPredecessorEntries,
  makeThreadPredecessorsAtom,
  NO_PREDECESSORS_LABEL,
  PREDECESSOR_FILTER_MIN,
  threadPredecessorEntries,
} from "./threadPredecessors.ts";

const environmentId = EnvironmentId.make("predecessors-test");
const thread = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    environmentId,
    id: ThreadId.make(id),
    title: `Title ${id}`,
    archivedAt: null,
    deletedAt: null,
    runtime: null,
    supersededBy: null,
    ...overrides,
  }) as unknown as EnvironmentThreadShell;
const supersededBy = (threadId: string) => ({
  supersededBy: { threadId: ThreadId.make(threadId) },
});
const active = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });

describe("threadPredecessorEntries", () => {
  it("lists earlier threads newest first with the Home chain entry text", () => {
    const entries = threadPredecessorEntries(
      [
        thread("p0", supersededBy("p1")),
        thread("p1", { ...supersededBy("s"), runtime: { status: "running" } }),
        thread("s"),
      ],
      active("s"),
    );
    expect(entries.map((entry) => [entry.threadId, entry.finishing, entry.text])).toEqual([
      ["p1", true, "Title p1 · finishing"],
      ["p0", false, "Title p0 · settled by successor"],
    ]);
  });

  it("orders by handoff time, newest first, and carries that time on each entry (D578)", () => {
    const handedAt = (threadId: string, at: string) => ({
      supersededBy: { threadId: ThreadId.make(threadId), at },
    });
    const entries = threadPredecessorEntries(
      [
        thread("old", handedAt("mid", "2026-12-01T09:00:00.000Z")),
        thread("mid", {
          ...handedAt("s", "2026-12-15T13:36:00.000Z"),
          updatedAt: "2026-12-15T14:30:00.000Z",
        }),
        thread("s"),
      ],
      active("s"),
    );
    expect(entries.map((entry) => [entry.threadId, entry.history])).toEqual([
      ["mid", { kind: "handedOff", at: "2026-12-15T13:36:00.000Z" }],
      ["old", { kind: "handedOff", at: "2026-12-01T09:00:00.000Z" }],
    ]);
  });

  it("is empty for a thread with no earlier threads", () => {
    expect(threadPredecessorEntries([thread("alone")], active("alone"))).toEqual([]);
    expect(NO_PREDECESSORS_LABEL).toBe("No earlier threads");
  });
});

describe("filterPredecessorEntries", () => {
  const entries = threadPredecessorEntries(
    [
      thread("p1", { title: "Fix Usage graph", ...supersededBy("p2") }),
      thread("p2", { title: "Phone survey", ...supersededBy("s") }),
      thread("s"),
    ],
    active("s"),
  );

  it("matches titles case-insensitively and keeps everything for an empty query", () => {
    expect(filterPredecessorEntries(entries, "  usage ").map((entry) => entry.threadId)).toEqual([
      "p1",
    ]);
    expect(filterPredecessorEntries(entries, "   ")).toBe(entries);
    expect(filterPredecessorEntries(entries, "nothing like this")).toEqual([]);
  });

  it("offers the filter only above eight earlier threads", () => {
    expect(PREDECESSOR_FILTER_MIN).toBe(8);
  });
});

describe("makeThreadPredecessorsAtom", () => {
  it("keeps the same array while the chain is unchanged", () => {
    const shells = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([
      thread("a", supersededBy("b")),
      thread("b"),
      thread("other"),
    ]);
    const predecessorsAtom = makeThreadPredecessorsAtom(shells)(active("b"));
    const registry = AtomRegistry.make();
    const unmount = registry.mount(predecessorsAtom);
    const first = registry.get(predecessorsAtom);
    expect(first.map((entry) => entry.threadId)).toEqual(["a"]);
    registry.set(shells, [
      thread("a", supersededBy("b")),
      thread("b"),
      thread("other", { title: "Renamed" }),
    ]);
    expect(registry.get(predecessorsAtom)).toBe(first);
    const latestConversationMessageAt = "2026-12-15T13:40:00.000Z";
    const settledAt = "2026-12-15T13:50:00.000Z";
    const predecessor = thread("a", { ...supersededBy("b"), latestConversationMessageAt });
    registry.set(shells, [predecessor, thread("b")]);
    const updated = registry.get(predecessorsAtom);
    expect(updated[0]?.latestConversationMessageAt).toBe(latestConversationMessageAt);
    registry.set(shells, [{ ...predecessor, settledAt }, thread("b")]);
    expect(registry.get(predecessorsAtom)[0]?.settledAt).toBe(settledAt);
    registry.set(shells, [thread("a", { title: "New", ...supersededBy("b") }), thread("b")]);
    expect(registry.get(predecessorsAtom)).not.toBe(first);
    unmount();
  });
});
