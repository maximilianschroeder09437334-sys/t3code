import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route as PullRequestsRoute } from "../../routes/_chat.pull-requests";

function matchedSearch(url: string) {
  const root = createRootRoute();
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const pullRequests = createRoute({
    getParentRoute: () => chat,
    path: "pull-requests",
    validateSearch: PullRequestsRoute.options.validateSearch,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([pullRequests])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  // useSearch reads matched-route search, which can differ from URL search.
  return router.matchRoutes(router.latestLocation).at(-1)?.search as
    | Record<string, unknown>
    | undefined;
}

describe("pull requests route search", () => {
  it("keeps a q that is text, including quoted digits", () => {
    expect(matchedSearch("/pull-requests?q=fix")?.q).toBe("fix");
    expect(matchedSearch("/pull-requests?q=%224089%22")?.q).toBe("4089");
  });

  it("keeps valid filters, sort, number, and ids", () => {
    expect(
      matchedSearch(
        "/pull-requests?draft=only&review=approved&checks=passing&sort=newest&number=42&selectedUrl=https%3A%2F%2Fgithub.com%2Fo%2Fr%2Fpull%2F42&projectId=proj-1&environmentId=env-1&selectedProjectId=proj-2&selectedEnvironmentId=env-2",
      ),
    ).toMatchObject({
      draft: "only",
      review: "approved",
      checks: "passing",
      sort: "newest",
      number: 42,
      selectedUrl: "https://github.com/o/r/pull/42",
      projectId: "proj-1",
      environmentId: "env-1",
      selectedProjectId: "proj-2",
      selectedEnvironmentId: "env-2",
    });
  });

  it("validates GitHub browse search values and drops them outside browse mode", () => {
    const commit = "a".repeat(40);
    const tree = "b".repeat(40);
    expect(
      matchedSearch(
        `/pull-requests?browse=true&view=blob&repository=owner%2Ft3code&revision=${commit}&page=2&branch=main&commit=${commit}&path=src%2Fapp.ts&trees=${tree},notasha`,
      ),
    ).toMatchObject({
      browse: true,
      view: "blob",
      repository: "owner/t3code",
      revision: commit,
      page: 2,
      branch: "main",
      commit,
      path: "src/app.ts",
      trees: tree,
    });

    const invalid = matchedSearch(
      "/pull-requests?browse=true&view=bogus&page=1&commit=short&trees=bad",
    );
    expect(invalid?.view).toBeUndefined();
    expect(invalid?.page).toBeUndefined();
    expect(invalid?.commit).toBeUndefined();
    expect(invalid?.trees).toBeUndefined();

    const prMode = matchedSearch(
      `/pull-requests?view=commits&revision=main&page=3&branch=main&commit=${commit}&path=a.ts&trees=${tree}`,
    );
    expect(prMode?.browse).toBeUndefined();
    expect(prMode?.view).toBeUndefined();
    expect(prMode?.revision).toBeUndefined();
    expect(prMode?.page).toBeUndefined();
    expect(prMode?.branch).toBeUndefined();
    expect(prMode?.commit).toBeUndefined();
    expect(prMode?.path).toBeUndefined();
    expect(prMode?.trees).toBeUndefined();
  });
});
