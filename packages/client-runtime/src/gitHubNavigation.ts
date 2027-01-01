import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GitHubBrowseInput, GitHubBrowseResult } from "@t3tools/contracts/sourceControl";
import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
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
        [row.name, row.detail, row.sha, row.message].some((v) => v?.toLowerCase().includes(term)),
      )
    : rows;
}

/**
 * The branch a repository opens with. An older server does not name it, so a usual name
 * stands in, but only when the list has it.
 */
export function gitHubDefaultBranch(data: GitHubBrowseResult | null) {
  if (!data || data.defaultBranch !== undefined) return data?.defaultBranch;
  return ["main", "master"].find((name) =>
    data.rows.some((row) => row.kind === "branch" && row.name === name),
  );
}

export function gitHubRepositoryOwner(repository: string) {
  return repository.slice(0, Math.max(0, repository.indexOf("/")));
}

export function gitHubRepositoryName(repository: string) {
  return repository.slice(repository.indexOf("/") + 1);
}

/** The server sends a changed file's status and line counts as one text: `modified  +13  −0`. */
export function gitHubFileChange(row: GitHubRow) {
  const match = /^(\S+)\s+\+(\d+)\s+[−-](\d+)$/u.exec(row.detail ?? "");
  return match
    ? { status: match[1]!, additions: Number(match[2]), deletions: Number(match[3]) }
    : null;
}

/**
 * What to ask for to get a folder's entries with the date of their last change. A folder is read by
 * its hash alone, so this adds the commit and the path. Everywhere else it is the place itself.
 */
export function gitHubDatedInput(steps: readonly GitHubStep[]): GitHubBrowseInput {
  const { input } = steps.at(-1)!;
  const commit = steps.findIndex((step) => step.input.view === "changes");
  if (input.view !== "tree" || commit < 0) return input;
  const path = steps.slice(commit + 1).flatMap(({ title }) => (title ? [title] : []));
  return { ...input, datesAt: { commit: steps[commit]!.input.revision, path: path.join("/") } };
}

/** The list of changed files a file was opened from; null when it was opened from a folder. */
export function gitHubChangesStep(steps: readonly GitHubStep[]) {
  const parent = steps.at(-2);
  return steps.at(-1)?.input.view === "blob" && parent?.input.view === "changes" ? parent : null;
}

/** What the commit changed in one of its files. GitHub leaves it out for very large changes. */
export function gitHubPatchOf(changes: GitHubBrowseResult | null, file: GitHubStep) {
  return changes?.rows.find((row) => row.name === file.title && row.sha === file.input.revision)
    ?.patch;
}

/** GitHub sends bare hunks, so the file header the diff parsers need is added here. */
export function gitHubFilePatch(path: string, hunks: string) {
  const [before, after] = [quoteGitPatchPath(`a/${path}`), quoteGitPatchPath(`b/${path}`)];
  return `diff --git ${before} ${after}\n--- ${before}\n+++ ${after}\n${hunks}\n`;
}

export function splitGitHubPath(path: string) {
  const slash = path.lastIndexOf("/");
  return { folder: path.slice(0, Math.max(0, slash)), name: path.slice(slash + 1) };
}

/** What the path calls a level: short names, and the given labels for the lists without one. */
export function gitHubStepTitle(
  step: GitHubStep,
  labels: { readonly repositories: string; readonly files: string },
) {
  const { view } = step.input;
  if (view === "repositories") return labels.repositories;
  if (view === "branches") return gitHubRepositoryName(step.title);
  if (view === "commits") return step.title;
  return step.title === "" ? labels.files : splitGitHubPath(step.title).name;
}
