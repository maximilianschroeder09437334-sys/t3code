import type { EnvironmentId, GitHubBrowseInput, GitHubBrowseResult } from "@t3tools/contracts";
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

export interface GitHubProject {
  readonly id: EnvironmentProject["id"];
  readonly name: string;
  readonly repository: string;
  /** Every T3 project on this repository, the first one included. */
  readonly names: readonly string[];
}

/** One entry per repository, however many projects have it checked out. */
export function gitHubProjects(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
): GitHubProject[] {
  const byRepository = new Map<string, GitHubProject & { readonly names: string[] }>();
  for (const project of projects) {
    const id = project.repositoryIdentity;
    if (
      project.environmentId !== environmentId ||
      !id ||
      id.provider !== "github" ||
      sourceControlClients.changeRequestHost(id, id.provider) !== "github.com"
    )
      continue;
    const origin = /^github[.]com\/([^/]+\/[^/]+)$/i.exec(id.origin?.canonicalKey ?? "");
    const repository = origin?.[1] ?? sourceControlClients.repositorySelector(id);
    if (!repository) continue;
    const key = repository.toLowerCase();
    const known = byRepository.get(key);
    if (known) known.names.push(project.title);
    else
      byRepository.set(key, {
        id: project.id,
        name: project.title,
        repository,
        names: [project.title],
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
