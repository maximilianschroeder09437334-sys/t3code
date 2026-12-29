import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { SidebarChainPredecessors, type SidebarChainPredecessor } from "./SidebarThreadRow";

const environmentId = EnvironmentId.make("environment");
const previous = (id: string, handedOffAt: string): SidebarChainPredecessor =>
  ({
    environmentId,
    id: ThreadId.make(id),
    title: `Thread ${id}`,
    latestConversationMessageAt: "2026-11-01T10:00:00.000Z",
    settledAt: "2026-11-30T12:15:00.000Z",
    snoozedUntil: null,
    snoozedAt: null,
    latestUserMessageAt: null,
    latestRun: null,
    // A later metadata touch must not move a thread up (D578).
    updatedAt: "2026-12-14T23:00:00.000Z",
    supersededBy: { threadId: ThreadId.make("head"), at: handedOffAt },
  }) as unknown as SidebarChainPredecessor;

it("lists the folded earlier threads newest handoff first with a date and 12-hour time", async () => {
  const onOpen = vi.fn();
  await using screen = await render(
    <SidebarChainPredecessors
      predecessors={[
        previous("oldest", "2026-11-02T09:00:00.000Z"),
        previous("newest", "2026-11-20T15:30:00.000Z"),
        previous("middle", "2026-11-10T08:00:00.000Z"),
      ]}
      onOpen={onOpen}
    />,
  );
  await screen.getByRole("button", { name: "Show 3 earlier threads" }).click();
  const times = screen.getByTestId("sidebar-chain-predecessor-time");
  await expect.element(times.first()).toBeVisible();
  const rows = screen.getByRole("listitem").all();
  expect(rows.map((row) => row.element().textContent?.split("Handed off")[0])).toEqual([
    "Thread newest",
    "Thread middle",
    "Thread oldest",
  ]);
  for (const time of times.all()) {
    const lines = time.element().textContent?.split("\n");
    expect(lines?.[0]).toMatch(/^Handed off .*\d:\d\d\s[AP]M$/);
    expect(lines?.[1]).toMatch(/^Last message .*\d:\d\d\s[AP]M/);
    expect(lines?.[2]).toMatch(/^Settled .*\d:\d\d\s[AP]M/);
  }

  await screen.getByRole("button", { name: /Thread middle/ }).click();
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ threadId: "middle" }));
});
