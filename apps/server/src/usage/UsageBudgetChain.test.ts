import { assert, it } from "@effect/vitest";

import { buildThreadGraph, type ThreadLink } from "./UsageBudgetChain.ts";

const link = (threadId: string, createdAt: string, rest: Partial<ThreadLink> = {}): ThreadLink => ({
  threadId,
  projectId: "p1",
  createdAt,
  supersededBy: null,
  succeeds: null,
  delegatedBy: null,
  ...rest,
});

it("names the first predecessor as root from any member and counts the whole chain", () => {
  const graph = buildThreadGraph([
    link("c", "2026-12-03", { succeeds: "b" }),
    link("a", "2026-12-01", { supersededBy: "b" }),
    link("b", "2026-12-02", { succeeds: "a", supersededBy: "c" }),
    link("solo", "2026-12-01"),
  ]);
  for (const member of ["a", "b", "c"]) {
    assert.strictEqual(graph.rootOf(member), "a");
    assert.strictEqual(graph.headOf(member), "c");
    assert.sameMembers([...graph.budgetThreadIds(member)], ["a", "b", "c"]);
  }
  assert.strictEqual(graph.rootOf("solo"), "solo");
  assert.strictEqual(graph.headOf("solo"), "solo");
  assert.deepStrictEqual(graph.budgetThreadIds("solo"), ["solo"]);
  assert.isNull(graph.rootOf("missing"));
});

it("adds delegated descendants of any member, including their own chains", () => {
  const graph = buildThreadGraph([
    link("a", "2026-12-01", { supersededBy: "b" }),
    link("b", "2026-12-02", { succeeds: "a" }),
    link("k1", "2026-12-02", { delegatedBy: "a", supersededBy: "k2" }),
    link("k2", "2026-12-03", { succeeds: "k1" }),
    link("g", "2026-12-03", { delegatedBy: "k2" }),
    link("other", "2026-12-02"),
  ]);
  assert.sameMembers([...graph.budgetThreadIds("b")], ["a", "b", "k1", "k2", "g"]);
  // A child's own chain is its own budget scope; the parent's budget does not widen it.
  assert.sameMembers([...graph.budgetThreadIds("k1")], ["k1", "k2", "g"]);
});

it("keeps one root when a chain is cyclic or points at a missing thread", () => {
  const graph = buildThreadGraph([
    link("x", "2026-12-01", { supersededBy: "y", succeeds: "y" }),
    link("y", "2026-12-02", { supersededBy: "x", succeeds: "x" }),
    link("z", "2026-12-01", { succeeds: "gone" }),
  ]);
  assert.strictEqual(graph.rootOf("x"), "x");
  assert.strictEqual(graph.rootOf("y"), "x");
  assert.strictEqual(graph.rootOf("z"), "z");
});
