import {
  gitHubNextStep,
  type GitHubProject,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  GITHUB_ROOT,
  gitHubLeadsBack,
  gitHubLinesThatFit,
  gitHubOpenPatches,
  gitHubPathParts,
  gitHubProjectActions,
  gitHubProjectsLabel,
  gitHubRepositorySteps,
  gitHubStepsTo,
  gitHubStepsToPage,
  gitHubStepsUp,
  toggleGitHubPatch,
  type GitHubOpenPatches,
  type GitHubSteps,
} from "./gitHubPage";

const SHA = "a".repeat(40);
const open = (steps: GitHubSteps, kind: string, name: string): GitHubSteps => [
  ...steps,
  gitHubNextStep({ kind, name, sha: SHA }, "me/t3code")!,
];
const views = (steps: readonly GitHubStep[] | null) => steps?.map((step) => step.input.view);

it("keeps the last three levels in the path and the older ones in the menu", () => {
  const commits = open(gitHubRepositorySteps("me/t3code"), "branch", "main");
  expect(gitHubPathParts(commits).older).toEqual([]);
  expect(views(gitHubPathParts(commits).shown)).toEqual(["repositories", "branches", "commits"]);

  const file = open(open(open(commits, "commit", "Fix"), "tree", "src"), "blob", "list.ts");
  const { older, shown } = gitHubPathParts(file);
  expect(views(older)).toEqual(["repositories", "branches", "commits"]);
  expect(views(shown)).toEqual(["changes", "tree", "blob"]);
  // A menu entry opens exactly its own level.
  expect(views(gitHubStepsTo(file, 0))).toEqual(["repositories"]);
  expect(views(gitHubStepsTo(file, 1))).toEqual(["repositories", "branches"]);
  expect(gitHubStepsTo(file, 2)).toEqual(commits);
});

it("goes one step up with Back and leaves the page only from the list", () => {
  const list = gitHubStepsToPage(GITHUB_ROOT, 2);
  // The second page of the list is still the list.
  expect(gitHubStepsUp(list)).toBeNull();

  const branches = open(list, "repository", "me/t3code");
  const commits = open(branches, "branch", "topic");
  const older = gitHubStepsToPage(commits, 3);
  expect(older).toHaveLength(3);
  expect(older.at(-1)!.input).toMatchObject({ view: "commits", revision: "topic", page: 3 });
  expect(gitHubStepsUp(older)).toEqual(branches);
  expect(gitHubStepsUp(branches)).toEqual(list);
});

it("names the open repository on the Projects button", () => {
  expect(gitHubProjectsLabel(GITHUB_ROOT[0].input.repository, "Projects")).toBe("Projects");
  const [, inside] = gitHubRepositorySteps("me/t3code");
  expect(gitHubProjectsLabel(inside!.input.repository, "Projects")).toBe("t3code");
});

it("offers every repository once and checks the open one", () => {
  const project = (name: string, repository: string, names = [name]): GitHubProject => ({
    id: ProjectId.make(name),
    name,
    repository,
    names,
  });
  const projects = [
    project("Hooks", "me/t3code", ["Hooks", "Nightly"]),
    project("site", "me/Site"),
  ];
  expect(gitHubProjectActions(projects, "", "All repositories")).toEqual([
    { id: "Hooks", title: "t3code", subtitle: "Hooks +1", state: "off" },
    { id: "site", title: "Site", state: "off" },
    { id: "all", title: "All repositories", state: "on" },
  ]);
  const inside = gitHubProjectActions(projects, "Me/T3Code", "All repositories");
  expect(inside.map((action) => action.state)).toEqual(["on", "off", "off"]);

  const others = gitHubProjectActions([...projects, project("Fork", "you/t3code")], "", "All");
  expect(others.map((action) => action.title)).toEqual([
    "me/t3code",
    "me/Site",
    "you/t3code",
    "All",
  ]);
});

it("limits the lines of one open patch and of all open patches together", () => {
  const long = Array.from({ length: 2_000 }, () => "+line").join("\n");
  let open: GitHubOpenPatches = new Map();
  open = toggleGitHubPatch(open, "small.ts", "@@ -1 +1 @@\n-a\n+b");
  expect(open.get("small.ts")).toBe(3);
  for (const file of ["1", "2", "3", "4", "5", "6"]) open = toggleGitHubPatch(open, file, long);
  // The fifth takes what is left, and the sixth opens without lines instead of adding more.
  expect([...open.values()]).toEqual([3, 120, 120, 120, 120, 117, 0]);

  // Folding one closed makes room again.
  open = toggleGitHubPatch(open, "1", long);
  expect(open.has("1")).toBe(false);
  open = toggleGitHubPatch(toggleGitHubPatch(open, "6", long), "6", long);
  expect(open.get("6")).toBe(120);
});

it("counts long code as the lines it wraps into and never cuts inside a line", () => {
  const wide = "x".repeat(100);
  expect(gitHubLinesThatFit(["a", "", "b"], 3)).toBe(3);
  expect(gitHubLinesThatFit(["a", wide, "b"], 4)).toBe(2);
  expect(gitHubLinesThatFit(["a", wide, "b"], 3)).toBe(1);
  // One endless line, as in a minified file.
  expect(gitHubLinesThatFit(["x".repeat(100_000)], 120)).toBe(0);
});

it("opens the only file of a commit and leaves several folded", () => {
  const file = (name: string) => ({ name, patch: "+one\n-two" });
  expect([...gitHubOpenPatches([file("a.ts")])]).toEqual([["a.ts", 2]]);
  expect(gitHubOpenPatches([file("a.ts"), file("b.ts")]).size).toBe(0);
  expect(gitHubOpenPatches([{ name: "logo.png" }]).size).toBe(0);
  expect(gitHubOpenPatches([]).size).toBe(0);
});

it("finds a page as it was left on the way back only", () => {
  const branches = gitHubRepositorySteps("me/t3code");
  const commits = open(branches, "branch", "main");
  const commit = open(commits, "commit", "Fix");
  expect(gitHubLeadsBack(commit, gitHubStepsUp(commit)!)).toBe(true);
  expect(gitHubLeadsBack(commit, gitHubStepsTo(commit, 1))).toBe(true);
  expect(gitHubLeadsBack(commit, GITHUB_ROOT)).toBe(true);

  expect(gitHubLeadsBack(branches, open(branches, "branch", "main"))).toBe(false);
  expect(gitHubLeadsBack(commit, gitHubRepositorySteps("me/t3code"))).toBe(false);
  expect(gitHubLeadsBack(commits, gitHubStepsToPage(commits, 2))).toBe(false);
});
