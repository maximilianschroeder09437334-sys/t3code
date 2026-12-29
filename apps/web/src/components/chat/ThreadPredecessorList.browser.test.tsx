import type { ThreadPredecessorEntry } from "@t3tools/client-runtime/state/thread-predecessors";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ThreadPredecessorList } from "./ThreadPredecessorList";

const entry = (index: number, title = `Earlier ${index}`): ThreadPredecessorEntry => ({
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make(`p${index}`),
  finishing: false,
  latestConversationMessageAt: "2026-11-01T10:00:00.000Z",
  settledAt: "2026-11-30T12:15:00.000Z",
  title,
  text: `${title} · settled by successor`,
  history: { kind: "handedOff", at: `2026-11-${String(index).padStart(2, "0")}T13:36:00.000Z` },
});

it("shows the handoff date and 12-hour time on every earlier thread, no filter for a short chain", async () => {
  const onPick = vi.fn<(threadId: ThreadId) => void>();
  await using screen = await render(
    <ThreadPredecessorList predecessors={[entry(2), entry(1)]} onPick={onPick} />,
  );
  const times = screen.getByTestId("thread-predecessor-time");
  await expect.element(times.first()).toBeVisible();
  expect(times.all()).toHaveLength(2);
  for (const time of times.all()) {
    const lines = time.element().textContent?.split("\n");
    expect(lines?.[0]).toMatch(/^Handed off .*\d:\d\d\s[AP]M$/);
    expect(lines?.[1]).toMatch(/^Last message .*\d:\d\d\s[AP]M/);
    expect(lines?.[2]).toMatch(/^Settled .*\d:\d\d\s[AP]M/);
  }
  await expect.element(screen.getByTestId("thread-predecessors-filter")).not.toBeInTheDocument();

  await screen.getByRole("button", { name: /Earlier 1/ }).click();
  expect(onPick).toHaveBeenCalledWith("p1");
});

it("offers a title filter above eight earlier threads so an old one is easy to find", async () => {
  const entries = [
    ...Array.from({ length: 9 }, (_, index) => entry(index + 2)),
    entry(1, "Fix phone survey"),
  ];
  await using screen = await render(
    <ThreadPredecessorList predecessors={entries} onPick={() => undefined} />,
  );
  const filter = screen.getByRole("searchbox", { name: "Find an earlier thread" });
  await filter.fill("PHONE");
  await expect.element(screen.getByRole("button", { name: /Fix phone survey/ })).toBeVisible();
  expect(screen.getByRole("listitem").all()).toHaveLength(1);

  await filter.fill("no such thread");
  await expect.element(screen.getByText("No earlier thread matches")).toBeVisible();
});
