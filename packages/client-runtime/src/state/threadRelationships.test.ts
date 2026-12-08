import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  deriveThreadRelationshipGraph,
  deriveThreadLineageWork,
  activeThreadLineageRows,
  immediateThreadRelationships,
  orderWebThreadLineageRows,
  resolveMergeBackTargetThreadId,
  threadRelationshipRowStatus,
} from "./threadRelationships.ts";

describe("thread relationships", () => {
  it.each([
    ["running", "completed"],
    ["completed", "running"],
  ])("keeps parent %s independent of child %s", (parentStatus, childStatus) => {
    const parent = ThreadId.make("parent");
    const child = ThreadId.make("child");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: parent,
          activityRunStatus: parentStatus,
          status: "cancelled",
          lineage: { parentThreadId: null },
        },
        {
          id: child,
          activityRunStatus: childStatus,
          lineage: { parentThreadId: parent, relationshipToParent: "fork" },
        },
      ] as never,
      projection: null,
    });
    expect(threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, child)[0]!)).toBe(
      parentStatus,
    );
    expect(
      threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, parent)[0]!),
    ).toBe(childStatus);
  });

  it("does not label a missing parent with its child's running status", () => {
    const parent = ThreadId.make("missing-parent");
    const child = ThreadId.make("child");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: child,
          status: "running",
          lineage: { parentThreadId: parent, relationshipToParent: "subagent" },
        },
      ] as never,
      projection: null,
    });
    expect(
      threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, child)[0]!),
    ).toBeNull();
  });

  it.each(["fork", "subagent"] as const)(
    "keeps the parent edge of an opened %s omitted from the shell",
    (relationshipToParent) => {
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("omitted-child");
      const projection = {
        thread: {
          id: child,
          forkedFrom:
            relationshipToParent === "fork"
              ? { type: "run", threadId: parent, runId: "source-run" }
              : null,
          lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent },
        },
        subagents: [],
        contextTransfers: [],
      } as never;
      const graph = deriveThreadRelationshipGraph({ threads: [], projection });
      expect(immediateThreadRelationships(graph, child)).toEqual([
        expect.objectContaining({
          threadId: parent,
          edge: expect.objectContaining({
            sourceThreadId: parent,
            targetThreadId: child,
            kind: relationshipToParent,
          }),
        }),
      ]);
      expect(resolveMergeBackTargetThreadId(projection)).toBe(
        relationshipToParent === "fork" ? parent : null,
      );
    },
  );

  it("keeps an older activity run visible over a newer cancelled run", () => {
    const parent = ThreadId.make("thread-parent");
    const child = ThreadId.make("thread-child");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: child,
          title: "Active child",
          activityRunStatus: "running",
          status: "cancelled",
          forkedFrom: { type: "run", threadId: parent, runId: "run-parent" },
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent",
          },
        },
      ] as never,
      projection: null,
    });

    expect(graph.edges).toEqual([
      expect.objectContaining({ targetThreadId: child, status: "running" }),
    ]);
  });

  it("keeps missing parents and cycles navigable without recursive traversal", () => {
    const root = ThreadId.make("thread-root");
    const child = ThreadId.make("thread-child");
    const missing = ThreadId.make("thread-missing");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: root,
          title: "Root",
          status: "completed",
          forkedFrom: { type: "run", threadId: child, runId: "run-cycle" },
          lineage: { rootThreadId: root, parentThreadId: child, relationshipToParent: "fork" },
        },
        {
          id: child,
          title: "Child",
          status: "completed",
          forkedFrom: { type: "run", threadId: missing, runId: "run-missing" },
          lineage: { rootThreadId: root, parentThreadId: missing, relationshipToParent: "fork" },
        },
      ] as never,
      projection: null,
    });

    expect(graph.nodes.get(missing)?.missing).toBe(true);
    expect(immediateThreadRelationships(graph, root).map(({ threadId }) => threadId)).toEqual([
      child,
    ]);
  });

  it("combines subagent and transfer edges with archived shell state", () => {
    const parent = ThreadId.make("thread-parent");
    const child = ThreadId.make("thread-child");
    const transferTarget = ThreadId.make("thread-transfer");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: parent,
          title: "Parent",
          status: "completed",
          archivedAt: null,
          forkedFrom: null,
          lineage: { rootThreadId: parent, parentThreadId: null, relationshipToParent: null },
        },
        {
          id: child,
          title: "Subagent",
          status: "completed",
          archivedAt: "2026-06-24T00:00:00.000Z",
          forkedFrom: null,
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent",
          },
        },
      ] as never,
      projection: {
        thread: { id: parent },
        subagents: [{ childThreadId: child, status: "completed" }],
        contextTransfers: [
          {
            sourceThreadId: child,
            targetThreadId: transferTarget,
            status: "completed",
          },
        ],
      } as never,
    });

    expect(graph.nodes.get(child)?.thread?.archivedAt).not.toBeNull();
    expect(graph.nodes.get(transferTarget)?.missing).toBe(true);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceThreadId: parent,
          targetThreadId: child,
          kind: "subagent",
        }),
        expect.objectContaining({
          sourceThreadId: child,
          targetThreadId: transferTarget,
          kind: "transfer",
        }),
      ]),
    );
  });

  it("keeps the live shell when an archived snapshot contains the same thread id", () => {
    const parent = ThreadId.make("thread-parent");
    const staleParent = ThreadId.make("thread-stale-parent");
    const child = ThreadId.make("thread-child");
    const liveChild = {
      id: child,
      title: "Live child",
      status: "running",
      archivedAt: null,
      forkedFrom: { type: "run", threadId: parent, runId: "run-live" },
      lineage: {
        rootThreadId: parent,
        parentThreadId: parent,
        relationshipToParent: "fork",
      },
    } as const;
    const staleArchivedChild = {
      ...liveChild,
      title: "Stale archived child",
      status: "completed",
      archivedAt: "2026-06-24T00:00:00.000Z",
      forkedFrom: { type: "run", threadId: staleParent, runId: "run-stale" },
      lineage: {
        rootThreadId: staleParent,
        parentThreadId: staleParent,
        relationshipToParent: "fork",
      },
    } as const;

    const graph = deriveThreadRelationshipGraph({
      threads: [liveChild, staleArchivedChild] as never,
      projection: null,
    });

    expect(graph.nodes.get(child)?.thread).toMatchObject({
      title: "Live child",
      status: "running",
      archivedAt: null,
    });
    expect(graph.edges).toEqual([
      expect.objectContaining({
        sourceThreadId: parent,
        targetThreadId: child,
      }),
    ]);
    expect(graph.nodes.has(staleParent)).toBe(false);
  });

  it("resolves merge-back only for forks and prefers the recorded fork source", () => {
    const source = ThreadId.make("thread-source");
    const fallbackParent = ThreadId.make("thread-parent");
    const fork = ThreadId.make("thread-fork");

    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: { type: "run", threadId: source, runId: "run-source" },
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "fork",
          },
        },
      } as never),
    ).toBe(source);
    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: null,
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "fork",
          },
        },
      } as never),
    ).toBe(fallbackParent);
    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: null,
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "subagent",
          },
        },
      } as never),
    ).toBeNull();
  });
});

const current = ThreadId.make("thread-current");

function forkShell(input: {
  readonly id: ThreadId;
  readonly parentThreadId: ThreadId | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly status?: string;
}) {
  return {
    id: input.id,
    title: input.id,
    status: input.status ?? "completed",
    archivedAt: null,
    forkedFrom:
      input.parentThreadId === null
        ? null
        : { type: "run", threadId: input.parentThreadId, runId: `run-${input.id}` },
    lineage: {
      rootThreadId: input.parentThreadId ?? input.id,
      parentThreadId: input.parentThreadId,
      relationshipToParent: input.parentThreadId === null ? null : "fork",
    },
    createdAt: input.createdAt === undefined ? undefined : DateTime.makeUnsafe(input.createdAt),
    updatedAt: DateTime.makeUnsafe(input.updatedAt ?? "2026-06-20T00:00:00.000Z"),
  };
}

function orderedLineageIds(input: {
  readonly threads: ReadonlyArray<unknown>;
  readonly mergeTargetThreadId?: ThreadId | null;
  readonly projection?: unknown;
}): ReadonlyArray<ThreadId> {
  const graph = deriveThreadRelationshipGraph({
    threads: input.threads as never,
    projection: (input.projection ?? null) as never,
  });
  return orderWebThreadLineageRows({
    graph,
    rows: immediateThreadRelationships(graph, current),
    currentThreadId: current,
    mergeTargetThreadId: input.mergeTargetThreadId ?? null,
  }).map(({ threadId }) => threadId);
}

describe("web thread lineage ordering", () => {
  it("does not reorder when related-thread activity arrives", () => {
    const first = ThreadId.make("thread-fork-a");
    const second = ThreadId.make("thread-fork-b");
    const third = ThreadId.make("thread-fork-c");
    const before = orderedLineageIds({
      threads: [
        forkShell({ id: current, parentThreadId: null, createdAt: "2026-06-01T00:00:00.000Z" }),
        forkShell({ id: first, parentThreadId: current, createdAt: "2026-06-02T00:00:00.000Z" }),
        forkShell({ id: second, parentThreadId: current, createdAt: "2026-06-03T00:00:00.000Z" }),
        forkShell({ id: third, parentThreadId: current, createdAt: "2026-06-04T00:00:00.000Z" }),
      ],
    });

    const after = orderedLineageIds({
      threads: [
        forkShell({
          id: second,
          parentThreadId: current,
          createdAt: "2026-06-03T00:00:00.000Z",
          updatedAt: "2026-07-30T00:00:00.000Z",
          status: "running",
        }),
        forkShell({ id: third, parentThreadId: current, createdAt: "2026-06-04T00:00:00.000Z" }),
        forkShell({ id: current, parentThreadId: null, createdAt: "2026-06-01T00:00:00.000Z" }),
        forkShell({
          id: first,
          parentThreadId: current,
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-07-31T00:00:00.000Z",
          status: "failed",
        }),
      ],
    });

    expect(before).toEqual([third, second, first]);
    expect(after).toEqual(before);
  });

  it("pins the parent first and a distinct merge-back target second", () => {
    const parent = ThreadId.make("thread-parent");
    const mergeTarget = ThreadId.make("thread-merge-target");
    const newestFork = ThreadId.make("thread-newest-fork");

    expect(
      orderedLineageIds({
        threads: [
          forkShell({ id: parent, parentThreadId: null, createdAt: "2026-06-01T00:00:00.000Z" }),
          forkShell({
            id: current,
            parentThreadId: parent,
            createdAt: "2026-06-02T00:00:00.000Z",
          }),
          forkShell({
            id: mergeTarget,
            parentThreadId: current,
            createdAt: "2026-06-03T00:00:00.000Z",
          }),
          forkShell({
            id: newestFork,
            parentThreadId: current,
            createdAt: "2026-06-09T00:00:00.000Z",
          }),
        ],
        mergeTargetThreadId: mergeTarget,
      }),
    ).toEqual([parent, mergeTarget, newestFork]);
  });

  it("sinks missing nodes and shells without a decoded createdAt", () => {
    const missingTransfer = ThreadId.make("thread-missing-transfer");
    const undated = ThreadId.make("thread-undated-fork");
    const dated = ThreadId.make("thread-dated-fork");

    expect(
      orderedLineageIds({
        threads: [
          forkShell({ id: current, parentThreadId: null, createdAt: "2026-06-01T00:00:00.000Z" }),
          forkShell({ id: undated, parentThreadId: current }),
          forkShell({ id: dated, parentThreadId: current, createdAt: "2026-06-02T00:00:00.000Z" }),
        ],
        projection: {
          thread: { id: current },
          subagents: [],
          contextTransfers: [
            { sourceThreadId: current, targetThreadId: missingTransfer, status: "completed" },
          ],
        },
      }),
    ).toEqual([dated, missingTransfer, undated]);
  });
});

describe("recursive lineage work", () => {
  const graphFor = (statuses: ReadonlyArray<string>) =>
    deriveThreadRelationshipGraph({
      threads: statuses.map((status, index) => ({
        id: ThreadId.make(`agent-${index}`),
        status,
        activityRunStatus: null,
        lineage: {
          parentThreadId: index === 0 ? null : ThreadId.make(`agent-${index - 1}`),
          relationshipToParent: "subagent",
        },
      })) as never,
      projection: null,
    });
  it.each(["running", "waiting"])("keeps ended ancestors visible for a %s grandchild", (status) => {
    const graph = graphFor(["completed", "completed", status]);
    const work = deriveThreadLineageWork(graph);
    expect(work.get(ThreadId.make("agent-0"))?.label).toBe("Waiting on subagents");
    expect(work.get(ThreadId.make("agent-1"))?.descendantCount).toBe(1);
    expect(
      activeThreadLineageRows(graph, ThreadId.make("agent-0"), work).map((row) => row.threadId),
    ).toEqual(["agent-1", "agent-2"]);
    const settled = deriveThreadLineageWork(graphFor(["completed", "completed", "completed"]));
    expect(settled.get(ThreadId.make("agent-0"))?.active).toBe(false);
  });
  it.each(["completed", "failed", "cancelled", "interrupted"])(
    "keeps %s history out of active work",
    (status) => {
      const graph = graphFor([status, status, status]);
      const work = deriveThreadLineageWork(graph);
      expect([...work.values()].every((value) => !value.active)).toBe(true);
      expect(activeThreadLineageRows(graph, ThreadId.make("agent-0"), work)).toEqual([]);
    },
  );
  it("keeps multiple active branches outside the history window and deduplicates edges", () => {
    const graph = graphFor(["completed"]);
    const threads = [...graph.nodes.values()].map((node) => node.thread!);
    for (let index = 1; index <= 9; index++)
      threads.push({
        id: ThreadId.make(`leaf-${index}`),
        status: "running",
        activityRunStatus: null,
        lineage: { parentThreadId: ThreadId.make("agent-0"), relationshipToParent: "subagent" },
      } as never);
    const branches = deriveThreadRelationshipGraph({ threads, projection: null });
    const duplicate = { ...branches, edges: [...branches.edges, ...branches.edges] };
    const work = deriveThreadLineageWork(duplicate);
    expect(work.get(ThreadId.make("agent-0"))?.descendantCount).toBe(9);
    expect(activeThreadLineageRows(duplicate, ThreadId.make("agent-0"), work)).toHaveLength(9);
  });
  it("retains approval and input reasons on leaves and waiting on their ancestors", () => {
    for (const kind of ["permission", "user_input"] as const) {
      const graph = graphFor(["completed", "waiting"]);
      const node = graph.nodes.get(ThreadId.make("agent-1"))!;
      const nodes = new Map(graph.nodes);
      nodes.set(node.threadId, {
        ...node,
        thread: { ...node.thread!, pendingRuntimeRequest: { kind } } as never,
      });
      const work = deriveThreadLineageWork({ ...graph, nodes });
      expect(work.get(node.threadId)?.label).toBe(
        kind === "permission" ? "Awaiting approval" : "Awaiting input",
      );
      expect(work.get(ThreadId.make("agent-0"))?.label).toBe("Waiting on subagents");
    }
  });
  it("distinguishes pending completion from executing and honours a stopped shell", () => {
    const graph = graphFor(["completed", "completed"]);
    const edges = graph.edges.map((edge) => ({ ...edge, completionPending: true }));
    const work = deriveThreadLineageWork({ ...graph, edges });
    expect(work.get(ThreadId.make("agent-0"))).toMatchObject({
      running: false,
      active: true,
      label: "Awaiting result delivery",
    });
    const stopped = graphFor(["completed", "cancelled"]);
    expect(deriveThreadLineageWork(stopped).get(ThreadId.make("agent-0"))?.active).toBe(false);
  });
  it("counts represented provider-native work without inventing a child thread", () => {
    const base = graphFor(["completed"]);
    const threads = [...base.nodes.values()].map((node) => node.thread!);
    const graph = deriveThreadRelationshipGraph({
      threads,
      projection: {
        thread: threads[0],
        contextTransfers: [],
        subagents: [
          {
            childThreadId: null,
            origin: "provider_native",
            status: "running",
          },
        ],
      } as never,
    });
    expect(deriveThreadLineageWork(graph).get(ThreadId.make("agent-0"))).toMatchObject({
      running: false,
      descendantCount: 1,
      label: "Waiting on subagents",
    });
  });

  it.each(["agent-2", "agent-3"])("enumerates active-branch ancestors from %s", (selected) => {
    const graph = graphFor(["completed", "completed", "completed", "running"]);
    const work = deriveThreadLineageWork(graph);
    const rows = activeThreadLineageRows(graph, ThreadId.make(selected), work);
    expect(rows.map((row) => row.threadId).sort()).toEqual(
      ["agent-0", "agent-1", "agent-2", "agent-3"].filter((id) => id !== selected),
    );
    expect(new Set(rows.map((row) => row.threadId)).size).toBe(rows.length);
    const cyclic = {
      ...graph,
      edges: [
        ...graph.edges,
        {
          sourceThreadId: ThreadId.make("agent-3"),
          targetThreadId: ThreadId.make("agent-0"),
          kind: "subagent" as const,
          status: "completed",
        },
      ],
    };
    expect(
      activeThreadLineageRows(cyclic, ThreadId.make(selected), deriveThreadLineageWork(cyclic))
        .length,
    ).toBeLessThanOrEqual(3);
  });
  it.each(["permission", "user_input"] as const)(
    "keeps an owner's %s actionable with descendant and delivery work",
    (kind) => {
      for (const childStatus of ["running", "completed"]) {
        for (const pendingDelivery of [false, true]) {
          const graph = graphFor(["completed", "running", childStatus]);
          const owner = graph.nodes.get(ThreadId.make("agent-1"))!;
          const nodes = new Map(graph.nodes);
          nodes.set(owner.threadId, {
            ...owner,
            thread: { ...owner.thread!, pendingRuntimeRequest: { kind, blocking: true } } as never,
          });
          const mixed = {
            ...graph,
            nodes,
            edges: graph.edges.map((edge) => ({ ...edge, completionPending: pendingDelivery })),
          };
          const work = deriveThreadLineageWork(mixed);
          expect(work.get(owner.threadId)).toMatchObject({
            running: false,
            active: true,
            label: kind === "permission" ? "Awaiting approval" : "Awaiting input",
            completionPending: pendingDelivery,
          });
          expect(work.get(owner.threadId)?.descendantCount).toBe(childStatus === "running" ? 1 : 0);
        }
      }
    },
  );
  it("terminates on a cycle and keeps partial shells unknown", () => {
    const graph = graphFor(["completed", "running"]);
    const cycle = {
      ...graph,
      edges: [
        ...graph.edges,
        {
          sourceThreadId: ThreadId.make("agent-1"),
          targetThreadId: ThreadId.make("agent-0"),
          kind: "subagent" as const,
          status: "completed",
        },
      ],
    };
    expect([...deriveThreadLineageWork(cycle).values()].some((value) => value.unknown)).toBe(true);
    const nodes = new Map(graph.nodes);
    nodes.set(ThreadId.make("agent-1"), {
      threadId: ThreadId.make("agent-1"),
      thread: null,
      missing: true,
    });
    expect(
      deriveThreadLineageWork({ ...graph, nodes }).get(ThreadId.make("agent-0"))?.unknown,
    ).toBe(true);
  });
});
