import { HOME_SETTLED_PAGE_SIZE } from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { HomeParkedSections } from "./HomeParkedSections";

const settled = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    makeThreadFixture({
      id: `settled-${index}` as never,
      title: `Settled ${index}`,
      settledOverride: "settled",
      settledAt: "2026-11-20T00:00:00Z",
    }),
  );

it("keeps Snoozed and Settled collapsed, opens a thread and pages settled threads", async () => {
  const onOpen = vi.fn<(thread: EnvironmentThreadShell) => void>();
  const snoozed = makeThreadFixture({
    id: "snoozed-1" as never,
    title: "Wake me later",
    snoozedUntil: "2026-11-22T09:00:00Z",
  });
  await using screen = await render(
    <HomeParkedSections
      parked={{
        snoozed: [snoozed],
        settled: settled(HOME_SETTLED_PAGE_SIZE + 3),
        predecessorsByKey: new Map(),
      }}
      now="2026-11-21T12:00:00Z"
      projectNames={new Map()}
      onOpen={onOpen}
    />,
  );
  await expect.element(screen.getByText("Wake me later")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Snoozed/ }).click();
  await screen.getByRole("button", { name: /Wake me later/ }).click();
  expect(onOpen).toHaveBeenCalledWith(snoozed);

  await screen.getByRole("button", { name: /^Settled/ }).click();
  await expect.element(screen.getByText("Settled 0")).toBeInTheDocument();
  await expect
    .element(screen.getByText(`Settled ${HOME_SETTLED_PAGE_SIZE}`))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Show more (3)" }).click();
  await expect.element(screen.getByText(`Settled ${HOME_SETTLED_PAGE_SIZE}`)).toBeInTheDocument();
});
