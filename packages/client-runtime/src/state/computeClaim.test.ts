import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ComputeClaimSnapshot } from "@t3tools/contracts/computeClaim";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import {
  createComputeClaimRowsAtom,
  type ComputeClaimEnvironmentSnapshot,
} from "./computeClaim.ts";
import { claimsForThread } from "./computeClaimView.ts";
import type { resolveListedAncestorThreadRef } from "./threadShell.ts";

type Thread = Parameters<typeof resolveListedAncestorThreadRef>[1][number];

const pc = EnvironmentId.make("pc");
const laptop = EnvironmentId.make("laptop");

const thread = (id: string, parent?: string, environmentId = pc): Thread => ({
  id: ThreadId.make(id),
  environmentId,
  lineage: {
    rootThreadId: ThreadId.make(parent ?? id),
    parentThreadId: parent === undefined ? null : ThreadId.make(parent),
    relationshipToParent: parent === undefined ? null : "subagent",
  },
  archivedAt: null,
  delegatedFrom: null,
});

const claimedBy = (...threadIds: ReadonlyArray<string | null>): ComputeClaimSnapshot => {
  const claims = threadIds.map((threadId) => ({
    owner: "Pipeline",
    what: "tests",
    threadId,
    startedAt: 0,
    etaAt: 1,
  }));
  return {
    state: "ok",
    claim: claims[0] ?? null,
    claims,
    queue: [],
    gaming: { enabled: false, until: null },
    stopRequest: null,
  };
};

it("shows a subagent's claim on its nearest listed ancestor until the claim ends", () => {
  const registry = AtomRegistry.make();
  const snapshots = Atom.make<ReadonlyArray<ComputeClaimEnvironmentSnapshot>>([]);
  const threads = Atom.make<ReadonlyArray<Thread>>([
    thread("owner"),
    thread("child", "owner"),
    thread("grandchild", "child"),
    thread("orphan", "gone"),
    thread("other"),
  ]);
  const rowsAtom = createComputeClaimRowsAtom({
    snapshotsAtom: () => snapshots,
    threadShellsAtom: threads,
  })(pc);
  const dispose = registry.mount(rowsAtom);
  expect(registry.get(rowsAtom)).toEqual({});

  const snapshot = claimedBy("grandchild", "other", "orphan", null);
  registry.set(snapshots, [{ environmentId: pc, snapshot }]);
  const rows = registry.get(rowsAtom);
  expect(rows).toEqual({ grandchild: "owner" });
  const claimers = (id: string) => claimsForThread(snapshot, id, rows).map((job) => job.threadId);
  expect(claimers("owner")).toEqual(["grandchild"]);
  expect(claimers("other")).toEqual(["other"]);
  expect(claimers("child")).toEqual([]);

  // A thread update that moves no claim keeps the same value, so no row re-renders.
  registry.set(threads, [...registry.get(threads), thread("new")]);
  expect(registry.get(rowsAtom)).toBe(rows);

  const late = { ...claimedBy(), overdue: claimedBy("grandchild").claims! };
  registry.set(snapshots, [{ environmentId: pc, snapshot: late }]);
  expect(claimsForThread(late, "owner", registry.get(rowsAtom))).toMatchObject([
    { threadId: "grandchild", unconfirmed: true },
  ]);

  registry.set(snapshots, [{ environmentId: pc, snapshot: claimedBy() }]);
  expect(registry.get(rowsAtom)).toEqual({});
  dispose();
  registry.dispose();
});

it("leaves a claim off a row of another machine", () => {
  const registry = AtomRegistry.make();
  const rowsAtom = createComputeClaimRowsAtom({
    snapshotsAtom: () =>
      Atom.make([{ environmentId: laptop, snapshot: claimedBy("task") }] as const),
    threadShellsAtom: Atom.make<ReadonlyArray<Thread>>([
      thread("owner"),
      {
        ...thread("task", undefined, laptop),
        delegatedFrom: { environmentId: pc, threadId: ThreadId.make("owner") } as NonNullable<
          Thread["delegatedFrom"]
        >,
      },
    ]),
  })(laptop);
  expect(registry.get(rowsAtom)).toEqual({});
  registry.dispose();
});
