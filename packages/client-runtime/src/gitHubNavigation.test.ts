import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  gitHubChangesStep,
  gitHubDatedInput,
  gitHubDefaultBranch,
  gitHubFileChange,
  gitHubNextStep,
  gitHubPatchOf,
  gitHubProjects,
  gitHubStepTitle,
  type GitHubStep,
} from "./gitHubNavigation.ts";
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

it("names every level of the path in short", () => {
  const step = (view: GitHubStep["input"]["view"], title: string): GitHubStep => ({
    title,
    input: { view, repository: "user/repo", revision: "", page: 1 },
  });
  const labels = { repositories: "Repositories", files: "Files" };
  const path = [
    step("repositories", ""),
    step("branches", "user/repo"),
    step("commits", "feat/one"),
    step("changes", "abcdef12"),
    step("tree", ""),
    step("blob", "src/a/list.ts"),
  ];
  expect(path.map((level) => gitHubStepTitle(level, labels))).toEqual([
    "Repositories",
    "repo",
    "feat/one",
    "abcdef12",
    "Files",
    "list.ts",
  ]);
});

it("reads a changed file's status and line counts", () => {
  const change = (detail: string) => gitHubFileChange({ kind: "blob", name: "a", sha: "", detail });
  expect(change("modified  +13  \u22120")).toEqual({
    status: "modified",
    additions: 13,
    deletions: 0,
  });
  expect(change("something else")).toBeNull();
});

it("asks for a folder's dates with its commit and path, and for nothing else", () => {
  const step = (view: GitHubStep["input"]["view"], title: string, revision: string) => ({
    title,
    input: { view, repository: "me/repo", revision, page: 1 },
  });
  const changes = step("changes", "abcdef12", "c1");
  const root = step("tree", "", "t0");
  const folder = step("tree", "src", "t1");
  const inner = step("tree", "lib", "t2");
  expect(gitHubDatedInput([changes, root])).toEqual({
    ...root.input,
    datesAt: { commit: "c1", path: "" },
  });
  expect(gitHubDatedInput([changes, root, folder, inner])).toEqual({
    ...inner.input,
    datesAt: { commit: "c1", path: "src/lib" },
  });
  expect(gitHubDatedInput([changes])).toBe(changes.input);
  const file = step("blob", "a.ts", "f1");
  expect(gitHubDatedInput([changes, root, file])).toBe(file.input);
});

it("finds what a commit changed in the file that was opened from it", () => {
  const step = (view: GitHubStep["input"]["view"], title: string, revision: string) => ({
    title,
    input: { view, repository: "me/repo", revision, page: 1 },
  });
  const changes = step("changes", "abcdef12", "abcdef12");
  const file = step("blob", "src/list.ts", "f1");
  expect(gitHubChangesStep([changes, file])).toBe(changes);
  expect(gitHubChangesStep([step("tree", "src", "t1"), file])).toBeNull();
  expect(gitHubChangesStep([changes])).toBeNull();
  const row = (name: string, sha: string, patch?: string) => ({ kind: "blob", name, sha, patch });
  const list = (...rows: ReturnType<typeof row>[]) => ({ more: false, rows });
  // A copied file has the same content under another name.
  const copied = list(row("src/copy.ts", "f1", "+copy"), row("src/list.ts", "f1", "+list"));
  expect(gitHubPatchOf(copied, file)).toBe("+list");
  expect(gitHubPatchOf(list(row("src/list.ts", "f1")), file)).toBeUndefined();
  expect(gitHubPatchOf(null, file)).toBeUndefined();
});

it("offers the repository's own default branch, never one that is not there", () => {
  const branches = (names: string[], defaultBranch?: string) => ({
    more: false,
    rows: names.map((name) => ({ kind: "branch", name, sha: "" })),
    ...(defaultBranch === undefined ? {} : { defaultBranch }),
  });
  expect(gitHubDefaultBranch(branches(["main"], "trunk"))).toBe("trunk");
  // An older server.
  expect(gitHubDefaultBranch(branches(["topic", "master"]))).toBe("master");
  expect(gitHubDefaultBranch(branches(["topic"]))).toBeUndefined();
  expect(gitHubDefaultBranch(null)).toBeUndefined();
});
