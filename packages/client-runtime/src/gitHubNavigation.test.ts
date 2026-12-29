import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, SourceControlProviderKind } from "@t3tools/contracts";
import { gitHubNextStep, gitHubProjects } from "./gitHubNavigation.ts";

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

it("groups checkouts by GitHub repository within the selected server", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const project = (title: string, repository: string, environmentId = local) => ({
    environmentId,
    id: ProjectId.make(title),
    title,
    repositoryIdentity: {
      canonicalKey: `github.com/${repository}`,
      provider: SourceControlProviderKind.make("github"),
      displayName: repository,
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: `https://github.com/${repository}`,
      },
    },
  });
  const projects = [
    project("App", "Acme/UI"),
    project("Staging", "acme/ui"),
    project("Fork", "other/ui"),
    project("Desktop", "acme/ui", remote),
  ];
  expect(gitHubProjects(projects, local)).toMatchObject([
    { repository: "Acme/UI", names: ["App", "Staging"] },
    { repository: "other/ui", names: ["Fork"] },
  ]);
  expect(gitHubProjects(projects, remote)).toMatchObject([{ names: ["Desktop"] }]);
});
