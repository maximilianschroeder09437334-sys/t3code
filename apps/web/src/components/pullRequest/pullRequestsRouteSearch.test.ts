import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { gitHubPlaceSteps, gitHubStepsPlace } from "./gitHubPlace";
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

  const commit = "a".repeat(40);
  const folder = `tree:${"b".repeat(40)}:`;
  const file = `blob:${"c".repeat(40)}:src/a: b.ts`;

  it("keeps a place on the GitHub page through the address and back", () => {
    const place = {
      repository: "user/t3code",
      branch: "123",
      commit,
      files: [folder, file],
      pages: [1, 1, 3],
    };
    const query = Object.entries(place)
      .map(([key, value]) => {
        const text = key === "repository" || key === "commit" ? value : JSON.stringify(value);
        return `${key}=${encodeURIComponent(String(text))}`;
      })
      .join("&");
    const search = matchedSearch(`/pull-requests?browse=true&${query}`)!;
    expect(search).toMatchObject(place);
    const steps = gitHubPlaceSteps(search);
    expect(steps.map((step) => [step.input.view, step.title, step.input.page])).toEqual([
      ["repositories", "", 1],
      ["branches", "user/t3code", 1],
      ["commits", "123", 3],
      ["changes", "aaaaaaaa", 1],
      ["tree", "", 1],
      ["blob", "src/a: b.ts", 1],
    ]);
    expect(gitHubStepsPlace(steps)).toEqual(place);
  });

  it("falls back to the nearest valid place when the address is broken", () => {
    const last = (place: Parameters<typeof gitHubPlaceSteps>[0]) =>
      gitHubPlaceSteps(place).at(-1)?.input;
    expect(last({ repository: "not a repository", branch: "main" })?.view).toBe("repositories");
    expect(last({ repository: "user/t3code", commit })?.view).toBe("branches");
    expect(last({ repository: "user/t3code", branch: "main", commit: "HEAD" })?.view).toBe(
      "commits",
    );
    expect(
      last({ repository: "user/t3code", branch: "main", commit, files: [file, folder] })?.view,
    ).toBe("changes");
    expect(last({ pages: [-1] })?.page).toBe(1);
    // Company-managed accounts are named `person_company`; other underscores are no owner.
    expect(last({ repository: "jo-doe_acme/app" })?.view).toBe("branches");
    for (const repository of ["_acme/app", "jo_/app", "jo_a_b/app", "jo_a-b/app", "../app"])
      expect(last({ repository })?.view).toBe("repositories");
  });
});
