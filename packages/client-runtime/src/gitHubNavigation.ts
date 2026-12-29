import type { EnvironmentId, GitHubBrowseInput, GitHubBrowseResult } from "@t3tools/contracts";
import { sourceControlClients } from "./sourceControlClients.ts";
import type { EnvironmentProject } from "./state/models.ts";

export type GitHubStep = { title: string; input: GitHubBrowseInput };
export type GitHubRow = GitHubBrowseResult["rows"][number];
export type GitHubBrowseView = GitHubBrowseInput["view"];

export interface GitHubProjectEntry {
  readonly id: EnvironmentProject["id"];
  readonly name: string;
  readonly repository: string;
  readonly projectIds: readonly EnvironmentProject["id"][];
  readonly projectNames: readonly string[];
}

export interface GitHubBrowseUrlState {
  readonly view?: GitHubBrowseView | undefined;
  readonly repository?: string | undefined;
  readonly revision?: string | undefined;
  readonly page?: number | undefined;
  readonly branch?: string | undefined;
  readonly commit?: string | undefined;
  readonly path?: string | undefined;
  readonly trees?: string | undefined;
}

export interface GitHubBreadcrumbStop {
  readonly key: string;
  readonly kind: "repositories" | "repository" | "branch" | "commit" | "files" | "tree" | "blob";
  readonly label: string;
  readonly fullLabel?: string | undefined;
  readonly state: GitHubBrowseUrlState;
}

export interface GitHubChangeDetail {
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
}

export const GITHUB_BROWSE_VIEWS = [
  "repositories",
  "branches",
  "commits",
  "changes",
  "tree",
  "blob",
] as const satisfies readonly GitHubBrowseView[];

const GIT_SHA_PATTERN = /^[a-f0-9]{40}$/;
const REPOSITORY_PATTERN = /^[a-z\d][a-z\d-]*\/[a-z\d._-]+$/i;
const CHANGE_DETAIL_PATTERN = /^\s*([a-z]+)\s+\+(\d+)\s+[\u2212-](\d+)\s*$/i;

export function isGitHubCommitSha(value: string): boolean {
  return GIT_SHA_PATTERN.test(value);
}

export function isValidGitHubRepository(value: string): boolean {
  if (!REPOSITORY_PATTERN.test(value)) return false;
  const repo = value.split("/")[1] ?? "";
  return repo !== "." && repo !== "..";
}

export function splitGitHubRepository(fullName: string): {
  readonly owner: string;
  readonly name: string;
} {
  const slash = fullName.indexOf("/");
  if (slash <= 0 || slash === fullName.length - 1) return { owner: "", name: fullName };
  return { owner: fullName.slice(0, slash), name: fullName.slice(slash + 1) };
}

export function parseGitHubChangeDetail(detail: string | undefined): GitHubChangeDetail | null {
  if (!detail) return null;
  const match = CHANGE_DETAIL_PATTERN.exec(detail);
  if (!match) return null;
  return {
    status: match[1]!.toLowerCase(),
    additions: Number(match[2]),
    deletions: Number(match[3]),
  };
}

export function buildGitHubUnifiedPatch(filename: string, patch: string, status?: string): string {
  if (patch.startsWith("diff --git ") || patch.startsWith("--- ")) return patch;
  const oldPath = status === "added" ? "/dev/null" : `a/${filename}`;
  const newPath = status === "removed" ? "/dev/null" : `b/${filename}`;
  const modeLine =
    status === "added"
      ? "new file mode 100644\n"
      : status === "removed"
        ? "deleted file mode 100644\n"
        : "";
  return `diff --git a/${filename} b/${filename}\n${modeLine}--- ${oldPath}\n+++ ${newPath}\n${patch}`;
}

export function gitHubNextStep(row: GitHubRow, repository: string): GitHubStep | null {
  const view =
    row.kind === "repository"
      ? "branches"
      : row.kind === "branch"
        ? "commits"
        : row.kind === "commit"
          ? "changes"
          : row.kind === "tree" || row.kind === "blob"
            ? row.kind
            : null;
  if (!view) return null;
  return {
    title: row.kind === "commit" ? row.sha.slice(0, 8) : row.name,
    input: {
      view,
      repository: row.kind === "repository" ? row.name : repository,
      // Refresh follows a moving branch. Commit trees and blobs are immutable snapshots.
      revision: row.kind === "branch" ? row.name : row.sha,
      page: 1,
    },
  };
}

export function gitHubNextUrlState(
  current: GitHubBrowseUrlState,
  row: GitHubRow,
): GitHubBrowseUrlState | null {
  const step = gitHubNextStep(row, current.repository ?? "");
  if (!step) return null;
  const { view, repository, revision } = step.input;
  if (view === "branches") {
    return { view: "branches", repository };
  }
  if (view === "commits") {
    return { view: "commits", repository, revision };
  }
  if (view === "changes") {
    return {
      view: "changes",
      repository,
      revision,
      ...(current.view === "commits" && current.revision
        ? { branch: current.revision }
        : current.branch
          ? { branch: current.branch }
          : {}),
    };
  }
  if (view === "tree") {
    if (current.view === "changes") {
      return {
        view: "tree",
        repository,
        revision,
        ...(current.branch ? { branch: current.branch } : {}),
        ...(current.revision && isGitHubCommitSha(current.revision)
          ? { commit: current.revision }
          : {}),
      };
    }
    const nextPath = current.path ? `${current.path}/${row.name}` : row.name;
    const nextTrees =
      current.revision && isGitHubCommitSha(current.revision)
        ? current.trees
          ? `${current.trees},${current.revision}`
          : current.revision
        : current.trees;
    return {
      view: "tree",
      repository,
      revision,
      ...(current.branch ? { branch: current.branch } : {}),
      ...(current.commit ? { commit: current.commit } : {}),
      path: nextPath,
      ...(nextTrees ? { trees: nextTrees } : {}),
    };
  }
  if (view === "blob") {
    if (current.view === "changes") {
      return {
        view: "blob",
        repository,
        revision,
        ...(current.branch ? { branch: current.branch } : {}),
        ...(current.revision && isGitHubCommitSha(current.revision)
          ? { commit: current.revision }
          : {}),
        path: row.name,
      };
    }
    const nextPath = current.path ? `${current.path}/${row.name}` : row.name;
    const nextTrees =
      current.revision && isGitHubCommitSha(current.revision)
        ? current.trees
          ? `${current.trees},${current.revision}`
          : current.revision
        : current.trees;
    return {
      view: "blob",
      repository,
      revision,
      ...(current.branch ? { branch: current.branch } : {}),
      ...(current.commit ? { commit: current.commit } : {}),
      path: nextPath,
      ...(nextTrees ? { trees: nextTrees } : {}),
    };
  }
  return null;
}

export function resolveGitHubBrowseLocation(url: GitHubBrowseUrlState): {
  readonly input: GitHubBrowseInput;
  readonly trail: readonly GitHubBreadcrumbStop[];
  readonly fileName: string | null;
} {
  const page =
    typeof url.page === "number" && Number.isInteger(url.page) && url.page > 1 ? url.page : 1;
  const rootStop: GitHubBreadcrumbStop = {
    key: "repositories",
    kind: "repositories",
    label: "",
    state: {},
  };
  const repository = url.repository?.trim() ?? "";
  if (
    !repository ||
    !isValidGitHubRepository(repository) ||
    !url.view ||
    url.view === "repositories"
  ) {
    return {
      input: { view: "repositories", repository: "", revision: "", page },
      trail: [rootStop],
      fileName: null,
    };
  }

  const repoParts = splitGitHubRepository(repository);
  const repoStop: GitHubBreadcrumbStop = {
    key: `repo:${repository.toLowerCase()}`,
    kind: "repository",
    label: repoParts.name,
    fullLabel: repository,
    state: { view: "branches", repository },
  };
  const revision = url.revision?.trim() ?? "";

  if (url.view === "branches" || !revision) {
    return {
      input: { view: "branches", repository, revision: "", page },
      trail: [rootStop, repoStop],
      fileName: null,
    };
  }

  const branchStop = (branchName: string): GitHubBreadcrumbStop => ({
    key: `branch:${branchName}`,
    kind: "branch",
    label: branchName,
    state: { view: "commits", repository, revision: branchName },
  });

  if (url.view === "commits") {
    return {
      input: { view: "commits", repository, revision, page },
      trail: [rootStop, repoStop, branchStop(revision)],
      fileName: null,
    };
  }

  const branch = url.branch?.trim() || undefined;
  const commit = url.commit && isGitHubCommitSha(url.commit) ? url.commit : undefined;

  if (!isGitHubCommitSha(revision)) {
    if (branch) {
      return {
        input: { view: "commits", repository, revision: branch, page: 1 },
        trail: [rootStop, repoStop, branchStop(branch)],
        fileName: null,
      };
    }
    return {
      input: { view: "branches", repository, revision: "", page: 1 },
      trail: [rootStop, repoStop],
      fileName: null,
    };
  }

  const commitStop = (commitSha: string): GitHubBreadcrumbStop => ({
    key: `commit:${commitSha}`,
    kind: "commit",
    label: commitSha.slice(0, 7),
    fullLabel: commitSha,
    state: {
      view: "changes",
      repository,
      revision: commitSha,
      ...(branch ? { branch } : {}),
    },
  });

  if (url.view === "changes") {
    const trail: GitHubBreadcrumbStop[] = [rootStop, repoStop];
    if (branch) trail.push(branchStop(branch));
    trail.push(commitStop(revision));
    return {
      input: { view: "changes", repository, revision, page },
      trail,
      fileName: null,
    };
  }

  const trail: GitHubBreadcrumbStop[] = [rootStop, repoStop];
  if (branch) trail.push(branchStop(branch));
  if (commit) trail.push(commitStop(commit));

  const treeShas = (url.trees ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(isGitHubCommitSha);
  const pathSegments = (url.path ?? "")
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (url.view === "tree") {
    if (pathSegments.length === 0) {
      trail.push({
        key: `files:${revision}`,
        kind: "files",
        label: "",
        state: {
          view: "tree",
          repository,
          revision,
          ...(branch ? { branch } : {}),
          ...(commit ? { commit } : {}),
        },
      });
    } else {
      const rootTreeSha = treeShas[0];
      if (rootTreeSha) {
        trail.push({
          key: `files:${rootTreeSha}`,
          kind: "files",
          label: "",
          state: {
            view: "tree",
            repository,
            revision: rootTreeSha,
            ...(branch ? { branch } : {}),
            ...(commit ? { commit } : {}),
          },
        });
      }
      for (let i = 0; i < pathSegments.length - 1; i++) {
        const segment = pathSegments[i]!;
        const treeSha = treeShas[i + 1];
        if (!treeSha) continue;
        trail.push({
          key: `tree:${i}:${treeSha}`,
          kind: "tree",
          label: segment,
          state: {
            view: "tree",
            repository,
            revision: treeSha,
            ...(branch ? { branch } : {}),
            ...(commit ? { commit } : {}),
            path: pathSegments.slice(0, i + 1).join("/"),
            trees: treeShas.slice(0, i + 1).join(","),
          },
        });
      }
      trail.push({
        key: `tree:current:${revision}`,
        kind: "tree",
        label: pathSegments.at(-1)!,
        fullLabel: pathSegments.join("/"),
        state: {
          view: "tree",
          repository,
          revision,
          ...(branch ? { branch } : {}),
          ...(commit ? { commit } : {}),
          path: pathSegments.join("/"),
          ...(treeShas.length > 0 ? { trees: treeShas.join(",") } : {}),
        },
      });
    }
    return {
      input: { view: "tree", repository, revision, page },
      trail,
      fileName: null,
    };
  }

  // Blob view
  const rootTreeSha = treeShas[0];
  if (rootTreeSha) {
    trail.push({
      key: `files:${rootTreeSha}`,
      kind: "files",
      label: "",
      state: {
        view: "tree",
        repository,
        revision: rootTreeSha,
        ...(branch ? { branch } : {}),
        ...(commit ? { commit } : {}),
      },
    });
    for (let i = 0; i < pathSegments.length - 1; i++) {
      const segment = pathSegments[i]!;
      const treeSha = treeShas[i + 1];
      if (!treeSha) continue;
      trail.push({
        key: `tree:${i}:${treeSha}`,
        kind: "tree",
        label: segment,
        state: {
          view: "tree",
          repository,
          revision: treeSha,
          ...(branch ? { branch } : {}),
          ...(commit ? { commit } : {}),
          path: pathSegments.slice(0, i + 1).join("/"),
          trees: treeShas.slice(0, i + 1).join(","),
        },
      });
    }
  }
  const fileName = pathSegments.at(-1) ?? revision.slice(0, 7);
  trail.push({
    key: `blob:${revision}`,
    kind: "blob",
    label: fileName,
    ...(pathSegments.length > 1 ? { fullLabel: pathSegments.join("/") } : {}),
    state: {
      view: "blob",
      repository,
      revision,
      ...(branch ? { branch } : {}),
      ...(commit ? { commit } : {}),
      ...(pathSegments.length > 0 ? { path: pathSegments.join("/") } : {}),
      ...(treeShas.length > 0 ? { trees: treeShas.join(",") } : {}),
    },
  });
  return {
    input: { view: "blob", repository, revision, page: 1 },
    trail,
    fileName: pathSegments.join("/") || fileName,
  };
}

export function gitHubProjects(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
): readonly GitHubProjectEntry[] {
  const byRepository = new Map<
    string,
    {
      id: EnvironmentProject["id"];
      name: string;
      repository: string;
      projectIds: EnvironmentProject["id"][];
      projectNames: string[];
    }
  >();
  for (const project of projects) {
    const id = project.repositoryIdentity;
    if (
      project.environmentId !== environmentId ||
      !id ||
      id.provider !== "github" ||
      sourceControlClients.changeRequestHost(id, id.provider) !== "github.com"
    ) {
      continue;
    }
    const origin = /^github[.]com\/([^/]+\/[^/]+)$/i.exec(id.origin?.canonicalKey ?? "");
    const repository = origin?.[1] ?? sourceControlClients.repositorySelector(id);
    if (!repository) continue;
    const key = repository.toLowerCase();
    const existing = byRepository.get(key);
    if (existing) {
      existing.projectIds.push(project.id);
      if (project.title && !existing.projectNames.includes(project.title)) {
        existing.projectNames.push(project.title);
      }
      continue;
    }
    byRepository.set(key, {
      id: project.id,
      name: project.title,
      repository,
      projectIds: [project.id],
      projectNames: project.title ? [project.title] : [],
    });
  }
  return [...byRepository.values()];
}

export function filterGitHubRows(rows: readonly GitHubRow[], filter: string) {
  const term = filter.trim().toLowerCase();
  return term
    ? rows.filter((row) =>
        [row.name, row.detail, row.sha].some((v) => v?.toLowerCase().includes(term)),
      )
    : rows;
}
