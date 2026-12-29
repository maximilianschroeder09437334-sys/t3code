import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { gitHubNextStep, gitHubProjects } from "./gitHubNavigation.ts";
import type { EnvironmentProject } from "./state/models.ts";

it("refreshes the selected branch by name and pins commits and files by object ID", () => {
  const repository = "user/repo";
  const sha = "a".repeat(40);
  const open = (kind: string, name: string) =>
    gitHubNextStep({ kind, name, sha }, repository)?.input;
  expect(open("branch", "topic/one")).toEqual({
    view: "commits",
    repository,
    revision: "topic/one",
    page: 1,
  });
  expect(open("commit", "Subject")?.revision).toBe(sha);
  expect(open("tree", "src")?.revision).toBe(sha);
  expect(open("blob", "code.ts")?.revision).toBe(sha);
  expect(open("removed", "deleted.ts")).toBeUndefined();
  expect(open("submodule", "lib")).toBeUndefined();
});

it("lists a repository once per server, with every project that uses it", () => {
  const home = EnvironmentId.make("home");
  const project = (title: string, repository: string, environmentId = home, host = "github.com") =>
    ({
      id: ProjectId.make(title),
      title,
      environmentId,
      repositoryIdentity: {
        provider: "github",
        canonicalKey: `${host}/${repository}`,
        locator: { source: "git-remote", remoteName: "origin", remoteUrl: "" },
        webUrl: `https://${host}/${repository}`,
        origin: { canonicalKey: `${host}/${repository}`, displayName: repository },
      },
    }) as unknown as EnvironmentProject;
  expect(
    gitHubProjects(
      [
        project("Hooks", "user/t3code"),
        project("Site", "user/site"),
        project("Nightly", "User/T3Code"),
        project("Elsewhere", "user/t3code", EnvironmentId.make("other")),
        project("Company", "user/t3code", home, "github.example.com"),
      ],
      home,
    ),
  ).toEqual([
    { id: "Hooks", name: "Hooks", repository: "user/t3code", names: ["Hooks", "Nightly"] },
    { id: "Site", name: "Site", repository: "user/site", names: ["Site"] },
  ]);
});
