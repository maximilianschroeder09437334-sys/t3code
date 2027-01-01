import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import {
  gitHubChangesStep,
  gitHubDatedInput,
  gitHubDefaultBranch,
  gitHubFileChange,
  gitHubFilesSteps,
  gitHubNextStep,
  gitHubPatchOf,
  gitHubProjects,
  gitHubStepTitle,
  groupGitHubRows,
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

it("opens the files of a branch's newest commit, and of a commit, with the same path", () => {
  const sha = "b".repeat(40);
  const root: GitHubStep = {
    title: "",
    input: { repository: "", view: "repositories", revision: "", page: 1 },
  };
  const repository = gitHubNextStep({ kind: "repository", name: "me/app", sha: "" }, "")!;
  const main = { kind: "branch", name: "main", sha };
  const branch = gitHubNextStep(main, "me/app")!;
  const fromBranches = gitHubFilesSteps([root, repository], [main], sha);
  expect(fromBranches?.map((step) => step.input.view)).toEqual([
    "repositories",
    "branches",
    "commits",
    "changes",
    "tree",
  ]);
  expect(gitHubFilesSteps([root, repository, branch], [], sha)).toEqual(fromBranches);
  expect(gitHubFilesSteps([root, repository], [], sha)).toBeNull();
  expect(gitHubFilesSteps([root, repository, branch], [], undefined)).toBeNull();
});

it("groups repositories by use in T3, branches by default and commits by day", () => {
  const titles = {
    projects: "T3 projects",
    others: "Other repositories",
    defaultBranch: "Default branch",
    newest: "Newest branches",
    today: "Today",
    yesterday: "Yesterday",
  };
  const row = (kind: string, name: string, date?: string) => ({
    kind,
    name,
    sha: name,
    ...(date ? { date } : {}),
  });
  const project = { id: ProjectId.make("a"), name: "a", repository: "Me/App", names: ["a"] };
  const group = (view: GitHubStep["input"]["view"], rows: ReturnType<typeof row>[]) =>
    groupGitHubRows(view, rows, "main", [project], titles).map((entry) => [
      entry.title,
      entry.rows.map(({ name }) => name),
    ]);
  expect(group("repositories", [row("repository", "me/b"), row("repository", "me/app")])).toEqual([
    ["T3 projects", ["me/app"]],
    ["Other repositories", ["me/b"]],
  ]);
  expect(group("branches", [row("branch", "x")])).toEqual([["Newest branches", ["x"]]]);
  const now = DateTime.formatIso(DateTime.nowUnsafe());
  expect(
    group("commits", [
      row("commit", "1", now),
      row("commit", "2", now),
      row("commit", "3", "2020-05-04T12:00:00Z"),
    ]),
  ).toEqual([
    ["Today", ["1", "2"]],
    [expect.stringContaining("2020"), ["3"]],
  ]);
  expect(group("tree", [row("tree", "src")])).toEqual([[undefined, ["src"]]]);
  expect(group("tree", [])).toEqual([]);
});
