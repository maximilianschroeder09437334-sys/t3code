import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  makeThreadPredecessorsAtom,
  NO_PREDECESSORS_LABEL,
  threadPredecessorEntries,
  threadTitlePrimaryAction,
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

  it("is empty for a thread with no earlier threads", () => {
    expect(threadPredecessorEntries([thread("alone")], active("alone"))).toEqual([]);
    expect(NO_PREDECESSORS_LABEL).toBe("No earlier threads");
  });
});

describe("threadTitlePrimaryAction", () => {
  it("lists predecessors when there are some and otherwise opens the options", () => {
    expect(threadTitlePrimaryAction(2)).toBe("predecessors");
    expect(threadTitlePrimaryAction(1)).toBe("predecessors");
    expect(threadTitlePrimaryAction(0)).toBe("options");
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
    registry.set(shells, [thread("a", { title: "New", ...supersededBy("b") }), thread("b")]);
    expect(registry.get(predecessorsAtom)).not.toBe(first);
    unmount();
  });
});
