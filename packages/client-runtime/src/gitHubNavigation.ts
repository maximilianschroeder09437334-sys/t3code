import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GitHubBrowseInput, GitHubBrowseResult } from "@t3tools/contracts/sourceControl";
import { sourceControlClients } from "./sourceControlClients.ts";
import type { EnvironmentProject } from "./state/models.ts";

export type GitHubStep = { title: string; input: GitHubBrowseInput };
export type GitHubRow = GitHubBrowseResult["rows"][number];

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

export function gitHubProjects(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
) {
  return projects.flatMap((project) => {
    const id = project.repositoryIdentity;
    if (
      project.environmentId !== environmentId ||
      !id ||
      id.provider !== "github" ||
      sourceControlClients.changeRequestHost(id, id.provider) !== "github.com"
    )
      return [];
    const origin = /^github[.]com\/([^/]+\/[^/]+)$/i.exec(id.origin?.canonicalKey ?? "");
    const repository = origin?.[1] ?? sourceControlClients.repositorySelector(id);
    return repository ? [{ name: project.title, repository, id: project.id }] : [];
  });
}

export function filterGitHubRows(rows: readonly GitHubRow[], filter: string) {
  const term = filter.trim().toLowerCase();
  return term
    ? rows.filter((row) =>
        [row.name, row.detail, row.sha].some((v) => v?.toLowerCase().includes(term)),
      )
    : rows;
}
