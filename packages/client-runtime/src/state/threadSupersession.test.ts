import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopedThreadKey } from "../environment/scoped.ts";
import {
  composerRedirectTarget,
  resolveChainPredecessorsByHeadKey,
  resolveLiveSuccessorsByThreadKey,
  resolveThreadPredecessors,
} from "./threadSupersession.ts";

const environmentId = EnvironmentId.make("environment-test");
const shell = (id: string, overrides: Record<string, unknown> = {}) => ({
  environmentId,
  id: ThreadId.make(id),
  title: id,
  archivedAt: null as string | null,
  deletedAt: null as string | null,
  supersededBy: null as { readonly threadId: ThreadId } | null,
  ...overrides,
});
const supersededBy = (threadId: string) => ({
  supersededBy: { threadId: ThreadId.make(threadId) },
});

it("opens only the acknowledged destination while the original scoped thread is still shown", () => {
  const from = { environmentId, threadId: ThreadId.make("old") };
  const to = ThreadId.make("current");
  const key = scopedThreadKey(from);
  expect(composerRedirectTarget(from, to, key)).toEqual({ environmentId, threadId: to });
  expect(composerRedirectTarget(from, undefined, key)).toBeNull();
  expect(composerRedirectTarget(from, from.threadId, key)).toBeNull();
  expect(composerRedirectTarget(from, to, null)).toBeNull();
  expect(composerRedirectTarget(from, to, scopedThreadKey({ ...from, threadId: to }))).toBeNull();
  expect(
    composerRedirectTarget(
      from,
      to,
      scopedThreadKey({ ...from, environmentId: EnvironmentId.make("remote") }),
    ),
  ).toBeNull();
});

describe("resolveLiveSuccessorsByThreadKey", () => {
  it("maps a superseded thread, through a chain, to its live successor only", () => {
    const p0 = shell("p0", supersededBy("p1"));
    const p1 = shell("p1", supersededBy("s"));
    const s = shell("s");
    const successors = resolveLiveSuccessorsByThreadKey([p0, p1, s]);
    expect(successors.get("environment-test:p0")?.id).toBe("s");
    expect(successors.get("environment-test:p1")?.id).toBe("s");
    expect(successors.has("environment-test:s")).toBe(false);
  });

  it.each([
    ["missing", []],
    ["archived", [shell("s", { archivedAt: "2026-11-21T00:00:00.000Z" })]],
    ["deleted", [shell("s", { deletedAt: "2026-11-21T00:00:00.000Z" })]],
  ])("leaves a thread in place when its successor is %s", (_name, others) => {
    expect(resolveLiveSuccessorsByThreadKey([shell("p", supersededBy("s")), ...others]).size).toBe(
      0,
    );
  });

  it("leaves every thread of a supersession cycle in place", () => {
    const a = shell("a", supersededBy("b"));
    const b = shell("b", supersededBy("a"));
    const c = shell("c", supersededBy("a"));
    expect(resolveLiveSuccessorsByThreadKey([a, b, c]).size).toBe(0);
  });

  it("ignores an unsettled predecessor and old shells without the field", () => {
    const { supersededBy: _omitted, ...old } = shell("old");
    expect(resolveLiveSuccessorsByThreadKey([shell("p"), old, shell("s")]).size).toBe(0);
  });
});

describe("chain head and predecessors", () => {
  it("resolves a settled head: the newest live thread heads the chain whatever its state", () => {
    const p0 = shell("p0", supersededBy("p1"));
    const p1 = shell("p1", supersededBy("s"));
    const s = shell("s", { settledOverride: "settled" });
    expect(resolveLiveSuccessorsByThreadKey([p0, p1, s]).get("environment-test:p0")?.id).toBe("s");
    const grouped = resolveChainPredecessorsByHeadKey([p0, p1, s]);
    expect(grouped.get("environment-test:s")?.map((thread) => thread.id)).toEqual(["p0", "p1"]);
    expect(grouped.size).toBe(1);
  });

  it("stops at the last live link when the chain continues into a missing thread", () => {
    const p0 = shell("p0", supersededBy("p1"));
    const p1 = shell("p1", supersededBy("gone"));
    const grouped = resolveChainPredecessorsByHeadKey([p0, p1]);
    expect(grouped.get("environment-test:p1")?.map((thread) => thread.id)).toEqual(["p0"]);
  });

  it("groups no predecessors for a cycle, a missing successor or archived members", () => {
    const a = shell("a", supersededBy("b"));
    const b = shell("b", supersededBy("a"));
    expect(resolveChainPredecessorsByHeadKey([a, b]).size).toBe(0);
    expect(resolveChainPredecessorsByHeadKey([shell("p", supersededBy("gone"))]).size).toBe(0);
    const archived = shell("old", { ...supersededBy("s"), archivedAt: "2026-11-21T00:00:00.000Z" });
    expect(resolveChainPredecessorsByHeadKey([archived, shell("s")]).size).toBe(0);
  });
});

describe("resolveThreadPredecessors", () => {
  const active = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
  const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((thread) => thread.id);

  it("lists a head's earlier threads nearest first, and a middle member's own earlier ones", () => {
    const threads = [shell("p0", supersededBy("p1")), shell("p1", supersededBy("s")), shell("s")];
    expect(ids(resolveThreadPredecessors(threads, active("s")))).toEqual(["p1", "p0"]);
    expect(ids(resolveThreadPredecessors(threads, active("p1")))).toEqual(["p0"]);
  });

  it("is empty for the first thread of a chain and for a thread with no chain", () => {
    const threads = [shell("p0", supersededBy("s")), shell("s"), shell("alone")];
    expect(resolveThreadPredecessors(threads, active("p0"))).toEqual([]);
    expect(resolveThreadPredecessors(threads, active("alone"))).toEqual([]);
    expect(resolveThreadPredecessors([], active("s"))).toEqual([]);
  });

  it("puts the newest of two sibling predecessors first and skips archived ones", () => {
    const threads = [
      shell("old", { ...supersededBy("s"), createdAt: "2026-12-01T00:00:00.000Z" }),
      shell("new", { ...supersededBy("s"), createdAt: "2026-12-02T00:00:00.000Z" }),
      shell("gone", { ...supersededBy("s"), archivedAt: "2026-12-03T00:00:00.000Z" }),
      shell("s"),
    ];
    expect(ids(resolveThreadPredecessors(threads, active("s")))).toEqual(["new", "old"]);
  });

  it("terminates on a supersession cycle", () => {
    const threads = [shell("a", supersededBy("b")), shell("b", supersededBy("a"))];
    expect(ids(resolveThreadPredecessors(threads, active("a")))).toEqual(["b"]);
  });
});
