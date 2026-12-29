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

  it("keeps a GitHub file path and discards invalid or disconnected steps", () => {
    const sha = "a".repeat(40);
    const folders = [
      { name: "", sha },
      { name: "src", sha },
    ];
    const file = { name: "main.ts", sha };
    const path = `&folders=${encodeURIComponent(JSON.stringify(folders))}&file=${encodeURIComponent(JSON.stringify(file))}`;
    const base = "/pull-requests?browse=true&repository=acme/repo&branch=topic%2Fone";
    expect(matchedSearch(`${base}&commit=${sha}${path}`)).toMatchObject({
      repository: "acme/repo",
      branch: "topic/one",
      commit: sha,
      folders,
      file,
    });
    expect(matchedSearch(`${base}&page=3`)).toMatchObject({ page: 3 });
    expect(matchedSearch(`${base}&commit=bad&page=-1${path}`)).toMatchObject({
      commit: undefined,
      folders: undefined,
      file: undefined,
      page: undefined,
    });
    expect(matchedSearch(`${base}&commit=${sha}&folders=bad&file=42`)).toMatchObject({
      folders: undefined,
      file: undefined,
    });
    expect(matchedSearch("/pull-requests?browse=true&repository=../bad&branch=main")).toMatchObject(
      {
        repository: undefined,
        branch: undefined,
      },
    );
  });
});
