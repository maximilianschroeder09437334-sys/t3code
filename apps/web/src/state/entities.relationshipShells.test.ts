import {
  deriveThreadRelationshipGraph,
  deriveThreadLineageWork,
  activeThreadLineageRows,
} from "@t3tools/client-runtime/state/thread-relationships";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { selectThreadRelationshipShells } from "./entities";

type Projection = Parameters<typeof selectThreadRelationshipShells>[1];

const shell = (id: string, parentThreadId: string | null = null) =>
  ({
    id,
    forkedFrom: null,
    lineage: { parentThreadId, relationshipToParent: parentThreadId === null ? null : "fork" },
  }) as unknown as OrchestrationV2ThreadShell;

const threadId = "current" as OrchestrationV2ThreadShell["id"];

describe("selectThreadRelationshipShells", () => {
  it("keeps the thread, its parent, its children and the threads its projection names", () => {
    const threads = [
      shell("current", "parent"),
      shell("parent"),
      shell("child", "current"),
      shell("subagent-child"),
      shell("workflow-member"),
      shell("transfer-source"),
      shell("unrelated"),
      shell("grandchild", "child"),
    ];
    const projection = {
      thread: threads[0],
      subagents: [
        {
          childThreadId: "subagent-child",
          workflow: { agents: [{ childThreadId: "workflow-member" }, {}] },
        },
        { childThreadId: null },
      ],
      contextTransfers: [{ sourceThreadId: "transfer-source", targetThreadId: "current" }],
    } as unknown as Pick<
      OrchestrationV2ThreadProjection,
      "thread" | "subagents" | "contextTransfers"
    >;

    expect(
      selectThreadRelationshipShells(threadId, projection, threads).map((thread) => thread.id),
    ).toEqual([
      "current",
      "parent",
      "child",
      "subagent-child",
      "workflow-member",
      "transfer-source",
      "grandchild",
    ]);
  });

  it("finds the parent from the shell before the projection loads", () => {
    const threads = [shell("current", "parent"), shell("parent"), shell("unrelated")];
    expect(
      selectThreadRelationshipShells(threadId, null as Projection, threads).map(
        (thread) => thread.id,
      ),
    ).toEqual(["current", "parent"]);
  });
  it.each(["C", "D"])(
    "retains the loaded ancestor chain from %s without cycles or duplicates",
    (selected) => {
      const threads = [
        shell("A"),
        shell("B", "A"),
        shell("C", "B"),
        shell("D", "C"),
        shell("unrelated"),
      ].map((thread) => ({
        ...thread,
        status: thread.id === "D" ? ("running" as const) : ("completed" as const),
        lineage: { ...thread.lineage, relationshipToParent: "subagent" as const },
      }));
      expect(
        selectThreadRelationshipShells(selected as typeof threadId, null, [
          ...threads,
          threads[0]!,
        ]).map((thread) => thread.id),
      ).toEqual(["A", "B", "C", "D"]);
      const retained = selectThreadRelationshipShells(selected as typeof threadId, null, threads);
      const graph = deriveThreadRelationshipGraph({ threads: retained, projection: null });
      expect(
        activeThreadLineageRows(graph, selected as typeof threadId, deriveThreadLineageWork(graph))
          .map((row) => row.threadId)
          .sort(),
      ).toEqual(["A", "B", "C", "D"].filter((id) => id !== selected));
      const partial = deriveThreadRelationshipGraph({
        threads: retained.filter((thread) => thread.id !== "A"),
        projection: null,
      });
      expect(deriveThreadLineageWork(partial).get("A" as typeof threadId)?.unknown).toBe(true);
      const cycle = [shell("A", "C"), shell("B", "A"), shell("C", "B")];
      expect(selectThreadRelationshipShells("C" as typeof threadId, null, cycle)).toHaveLength(3);
    },
  );
});
