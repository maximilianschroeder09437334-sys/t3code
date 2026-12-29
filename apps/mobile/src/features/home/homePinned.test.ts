import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { splitHomePinnedRows } from "./homePinned";

const environmentId = EnvironmentId.make("env");
const projectId = ProjectId.make("project");

function row(id: string, overrides: Parameters<typeof makeThreadShellFixture>[0] = {}) {
  return {
    thread: makeThreadShellFixture({
      id: ThreadId.make(id),
      title: id,
      environmentId,
      projectId,
      ...overrides,
    }),
  };
}

describe("splitHomePinnedRows", () => {
  it("returns every row as rest when nothing is pinned", () => {
    const rows = [row("a"), row("b")];
    expect(splitHomePinnedRows(rows)).toEqual({ pinned: [], rest: rows });
  });

  it("splits pinned rows out in pin order and keeps the rest in their order", () => {
    const a = row("a");
    const b = row("b", { pinnedAt: "2026-06-02T00:00:00.000Z", pinOrderKey: "b" });
    const c = row("c");
    const d = row("d", { pinnedAt: "2026-06-02T00:00:00.000Z", pinOrderKey: "a" });
    const { pinned, rest } = splitHomePinnedRows([a, b, c, d]);
    expect(pinned.map((item) => item.thread.id)).toEqual(["d", "b"]);
    expect(rest.map((item) => item.thread.id)).toEqual(["a", "c"]);
  });

  it("follows the order the list shows while a move is being written", () => {
    const pinnedAt = "2026-06-02T00:00:00.000Z";
    const a = row("a", { pinnedAt, pinOrderKey: "a" });
    const b = row("b", { pinnedAt, pinOrderKey: "b" });
    const c = row("c", { pinnedAt, pinOrderKey: "c" });
    const key = (id: string) => `${environmentId}:${id}`;
    expect(
      splitHomePinnedRows([a, b, c], [key("c"), key("a")]).pinned.map((item) => item.thread.id),
    ).toEqual(["c", "a", "b"]);
  });
});
