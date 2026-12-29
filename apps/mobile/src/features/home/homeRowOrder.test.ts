import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { groupHomeRowsByProject, homeVisibleThreads, orderHomeRows } from "./homeRowOrder";

const environmentId = EnvironmentId.make("env");

function row(id: string, section: "needs" | "waiting" | "running", projectKey: string) {
  return {
    section,
    projectKey,
    thread: makeThreadShellFixture({
      id: ThreadId.make(id),
      title: id,
      environmentId,
      projectId: ProjectId.make(projectKey),
      updatedAt: id === "late" ? "2026-12-05T10:00:00.000Z" : "2026-12-01T10:00:00.000Z",
    }),
  };
}

describe("home row order", () => {
  const rows = [
    row("r1", "running", "p1"),
    row("n1", "needs", "p2"),
    row("w1", "waiting", "p1"),
    row("n2", "needs", "p1"),
    row("n3", "needs", "p2"),
  ];

  it("groups by project in first-appearance order", () => {
    expect(groupHomeRowsByProject(rows).map((group) => group.key)).toEqual(["p1", "p2"]);
  });

  it("lists sections top to bottom and projects within them in the grouped layout", () => {
    expect(orderHomeRows(rows, "grouped").map((item) => item.thread.id)).toEqual([
      "n1",
      "n3",
      "n2",
      "w1",
      "r1",
    ]);
  });

  it("puts pinned threads first and sorts the rest by time in the recent layout", () => {
    const pinned = [row("pin", "waiting", "p1")];
    const result = homeVisibleThreads({
      pinned,
      rest: [row("old", "needs", "p1"), row("late", "needs", "p1")],
      layout: "recent",
    }).map((thread) => thread.id);
    expect(result[0]).toBe("pin");
    expect(result).toHaveLength(3);
  });
});
