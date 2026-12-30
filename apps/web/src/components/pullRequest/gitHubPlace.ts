import type { GitHubStep } from "@t3tools/client-runtime/state/source-control";

/** Where the GitHub page is, as search values, so the browser's Back and a reload keep it. */
export interface GitHubPlace {
  readonly repository?: string | undefined;
  readonly branch?: string | undefined;
  readonly commit?: string | undefined;
  /** Folders and at most one file below the commit, each `tree:<sha>:<name>` or `blob:<sha>:<name>`. */
  readonly files?: ReadonlyArray<string> | undefined;
  /** List pages for the repositories, branches, commits and changed files, in that order. */
  readonly pages?: ReadonlyArray<number> | undefined;
}

const REPOSITORY = /^[a-z\d][a-z\d-]*(?:_[a-z\d]+)?\/[a-z\d._-]+$/i;
const COMMIT = /^[a-f0-9]{40}$/;
const FILE = /^(tree|blob):([a-f0-9]{40}):(.*)$/s;
const BRANCH_MAX = 1024;
const FILES_MAX = 64;
const PAGE_LEVELS = 4;

function validFiles(raw: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > FILES_MAX) return undefined;
  const files: Array<string> = [];
  for (const [index, value] of raw.entries()) {
    const match = typeof value === "string" ? FILE.exec(value) : null;
    // Nothing lies below a file.
    if (!match || (match[1] === "blob" && index < raw.length - 1)) return undefined;
    files.push(match[0]);
  }
  return files;
}

function validPages(raw: unknown): ReadonlyArray<number> | undefined {
  if (!Array.isArray(raw) || raw.length > PAGE_LEVELS) return undefined;
  if (!raw.every((page) => Number.isSafeInteger(page) && page > 0)) return undefined;
  return raw.some((page) => page > 1) ? (raw as Array<number>) : undefined;
}

/** `/pull-requests` is the GitHub page unless its address asks for the list or one pull request. */
export function isGitHubPage(search: {
  readonly browse?: unknown;
  readonly selectedUrl?: unknown;
  readonly number?: unknown;
}) {
  return Boolean(search.browse) && !search.selectedUrl && !search.number;
}

/** Each level needs the one above it, so a broken value falls back to the nearest place that works. */
export function readGitHubPlace(raw: { readonly [Key in keyof GitHubPlace]?: unknown }) {
  const repository =
    typeof raw.repository === "string" && REPOSITORY.test(raw.repository)
      ? raw.repository
      : undefined;
  const branch =
    repository && typeof raw.branch === "string" && raw.branch.length <= BRANCH_MAX
      ? raw.branch.trim() || undefined
      : undefined;
  const commit =
    branch && typeof raw.commit === "string" && COMMIT.test(raw.commit) ? raw.commit : undefined;
  return {
    repository,
    branch,
    commit,
    files: commit ? validFiles(raw.files) : undefined,
    pages: validPages(raw.pages),
  } satisfies GitHubPlace;
}

/** The keys only the GitHub page uses; the pull request list has its own rule for `repository`. */
export function gitHubPlaceKeys(raw: Record<string, unknown>) {
  const { branch, commit, files, pages } = readGitHubPlace(raw);
  return { branch, commit, files, pages };
}

/** The way from the repositories down to the place, one step per level. Titles are empty for lists. */
export function gitHubPlaceSteps(place: GitHubPlace): ReadonlyArray<GitHubStep> {
  const { repository, branch, commit, files, pages } = readGitHubPlace(place);
  const page = (level: number) => pages?.[level] ?? 1;
  const steps: Array<GitHubStep> = [
    {
      title: "",
      input: { view: "repositories", repository: "", revision: "", page: page(0) },
    },
  ];
  if (!repository) return steps;
  steps.push({
    title: repository,
    input: { view: "branches", repository, revision: "", page: page(1) },
  });
  if (!branch) return steps;
  steps.push({
    title: branch,
    input: { view: "commits", repository, revision: branch, page: page(2) },
  });
  if (!commit) return steps;
  steps.push({
    title: commit.slice(0, 8),
    input: { view: "changes", repository, revision: commit, page: page(3) },
  });
  for (const file of files ?? []) {
    const [, kind, revision, name] = FILE.exec(file)!;
    steps.push({
      title: name!,
      input: { view: kind === "blob" ? "blob" : "tree", repository, revision: revision!, page: 1 },
    });
  }
  return steps;
}

export function gitHubStepsPlace(steps: ReadonlyArray<GitHubStep>): GitHubPlace {
  const [root, repository, branch, commit, ...files] = steps;
  const pages = [root, repository, branch, commit].flatMap((step) =>
    step ? [step.input.page] : [],
  );
  while (pages.at(-1) === 1) pages.pop();
  return {
    repository: repository?.input.repository,
    branch: branch?.input.revision,
    commit: commit?.input.revision,
    files:
      files.length > 0
        ? files.map(({ title, input }) => `${input.view}:${input.revision}:${title}`)
        : undefined,
    pages: pages.length > 0 ? pages : undefined,
  };
}
