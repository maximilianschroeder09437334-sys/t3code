import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import {
  buildGitHubUnifiedPatch,
  gitHubNextStep,
  gitHubNextUrlState,
  gitHubProjects,
  parseGitHubChangeDetail,
  resolveGitHubBrowseLocation,
  splitGitHubRepository,
} from "./gitHubNavigation.ts";
import type { EnvironmentProject } from "./state/models.ts";

function makeProject(input: {
  id: string;
  environmentId: string;
  title: string;
  canonicalKey: string;
  provider?: "github" | "gitlab";
}): EnvironmentProject {
  return {
    id: ProjectId.make(input.id),
    environmentId: EnvironmentId.make(input.environmentId),
    title: input.title,
    workspaceRoot: `/workspace/${input.id}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-29T00:00:00.000Z",
    updatedAt: "2026-12-29T00:00:00.000Z",
    repositoryIdentity: {
      provider: input.provider ?? "github",
      host: "github.com",
      owner: input.canonicalKey.split("/")[1] ?? "owner",
      name: input.canonicalKey.split("/")[2] ?? "repo",
      canonicalKey: input.canonicalKey,
      origin: {
        provider: input.provider ?? "github",
        host: "github.com",
        owner: input.canonicalKey.split("/")[1] ?? "owner",
        name: input.canonicalKey.split("/")[2] ?? "repo",
        canonicalKey: input.canonicalKey,
      },
    },
  } as unknown as EnvironmentProject;
}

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

it("groups projects by repository case-insensitively and scopes to the active server", () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const projects = [
    makeProject({
      id: "p1",
      environmentId: "env-a",
      title: "T3 Code Hooks",
      canonicalKey: "github.com/owner/t3code",
    }),
    makeProject({
      id: "p2",
      environmentId: "env-a",
      title: "T3 Code Hooks active checkout",
      canonicalKey: "github.com/OWNER/T3Code",
    }),
    makeProject({
      id: "p3",
      environmentId: "env-a",
      title: "Rig Monitor",
      canonicalKey: "github.com/owner/rig-monitor",
    }),
    makeProject({
      id: "p4",
      environmentId: "env-b",
      title: "Remote T3 Code",
      canonicalKey: "github.com/owner/t3code",
    }),
  ];

  expect(gitHubProjects(projects, envA)).toEqual([
    {
      id: ProjectId.make("p1"),
      name: "T3 Code Hooks",
      repository: "owner/t3code",
      projectIds: [ProjectId.make("p1"), ProjectId.make("p2")],
      projectNames: ["T3 Code Hooks", "T3 Code Hooks active checkout"],
    },
    {
      id: ProjectId.make("p3"),
      name: "Rig Monitor",
      repository: "owner/rig-monitor",
      projectIds: [ProjectId.make("p3")],
      projectNames: ["Rig Monitor"],
    },
  ]);

  expect(gitHubProjects(projects, envB)).toEqual([
    {
      id: ProjectId.make("p4"),
      name: "Remote T3 Code",
      repository: "owner/t3code",
      projectIds: [ProjectId.make("p4")],
      projectNames: ["Remote T3 Code"],
    },
  ]);
});

it("round-trips browse URL state and reconstructs breadcrumbs through nested trees to a blob", () => {
  const commitSha = "1".repeat(40);
  const rootTreeSha = "2".repeat(40);
  const appsTreeSha = "3".repeat(40);
  const blobSha = "4".repeat(40);

  const s1 = gitHubNextUrlState({}, { kind: "repository", name: "owner/t3code", sha: "" })!;
  const s2 = gitHubNextUrlState(s1, { kind: "branch", name: "main", sha: commitSha })!;
  const s3 = gitHubNextUrlState(s2, { kind: "commit", name: "Fix bug", sha: commitSha })!;
  const s4 = gitHubNextUrlState(s3, { kind: "tree", name: "Browse files", sha: rootTreeSha })!;
  const s5 = gitHubNextUrlState(s4, { kind: "tree", name: "apps", sha: appsTreeSha })!;
  const s6 = gitHubNextUrlState(s5, { kind: "blob", name: "index.ts", sha: blobSha })!;

  const resolved = resolveGitHubBrowseLocation(s6);
  expect(resolved.input).toEqual({
    view: "blob",
    repository: "owner/t3code",
    revision: blobSha,
    page: 1,
  });
  expect(resolved.fileName).toBe("apps/index.ts");
  expect(resolved.trail.map((stop) => stop.label || stop.kind)).toEqual([
    "repositories",
    "t3code",
    "main",
    commitSha.slice(0, 7),
    "files",
    "apps",
    "index.ts",
  ]);
  expect(resolved.trail[4]?.state).toEqual({
    view: "tree",
    repository: "owner/t3code",
    revision: rootTreeSha,
    branch: "main",
    commit: commitSha,
  });
  expect(resolved.trail[5]?.state).toEqual({
    view: "tree",
    repository: "owner/t3code",
    revision: appsTreeSha,
    branch: "main",
    commit: commitSha,
    path: "apps",
    trees: rootTreeSha,
  });
});

it("splits repositories, parses change details, and wraps hunk-only patches", () => {
  expect(splitGitHubRepository("owner/t3code")).toEqual({ owner: "owner", name: "t3code" });
  expect(parseGitHubChangeDetail("modified  +13  \u22126")).toEqual({
    status: "modified",
    additions: 13,
    deletions: 6,
  });
  expect(parseGitHubChangeDetail("added +21 -0")).toEqual({
    status: "added",
    additions: 21,
    deletions: 0,
  });
  expect(buildGitHubUnifiedPatch("a.ts", "@@ -0,0 +1 @@\n+hi", "added")).toContain(
    "--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+hi",
  );
});
