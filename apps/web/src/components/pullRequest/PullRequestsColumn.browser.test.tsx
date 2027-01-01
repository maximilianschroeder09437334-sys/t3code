import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { useRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { getWorkspaceFocusRequestVersion, startWorkspaceFocus } from "../../lib/workspaceFocus";
import { PullRequestsColumn } from "./PullRequestsColumn";

function Column() {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <PullRequestsColumn
      refreshing={false}
      onRefresh={vi.fn()}
      searchValue=""
      involvement="all"
      state="open"
      host={undefined}
      hostMenuOptions={[]}
      onInvolvement={vi.fn()}
      onState={vi.fn()}
      onHost={vi.fn()}
      searchInput={null}
      sortMenu={null}
      filtersMenu={null}
      savedViewsMenu={null}
      rightPanelControl={null}
      titlebarControls={null}
      rightPanelOpen={false}
      maximizedAway={false}
      listBody={null}
      status={null}
      scrollRef={scrollRef}
    />
  );
}

it("leaves GitHub unfocused on direct load but shows its keyboard outline and focuses on navigation", async () => {
  const root = createRootRoute();
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const pulls = createRoute({
    getParentRoute: () => root,
    path: "/pull-requests",
    component: Column,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, pulls]),
    history: createMemoryHistory({ initialEntries: ["/pull-requests"] }),
  });
  using _focus = { [Symbol.dispose]: startWorkspaceFocus(router) };
  const before = getWorkspaceFocusRequestVersion();
  await using screen = await render(<RouterProvider router={router} />, { router: false });
  await vi.waitFor(() => expect(router.state.resolvedLocation?.pathname).toBe("/pull-requests"));
  const link = screen.getByRole("link", { name: "GitHub" });
  await expect.element(link).toBeVisible();
  expect(getWorkspaceFocusRequestVersion()).toBe(before);
  await expect.element(link).not.toHaveFocus();
  await userEvent.tab();
  await expect.element(link).toHaveFocus();
  expect(link.element().matches(":focus-visible")).toBe(true);
  expect(getComputedStyle(link.element()).outlineStyle).not.toBe("none");
  await router.navigate({ to: "/" });
  await vi.waitFor(() => expect(router.state.resolvedLocation?.pathname).toBe("/"));
  await router.navigate({ href: "/pull-requests" });
  await expect.element(link).toHaveFocus();
});
