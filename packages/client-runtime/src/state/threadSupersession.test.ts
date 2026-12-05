import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import {
  resolveChainPredecessorsByHeadKey,
  resolveLiveSuccessorsByThreadKey,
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
