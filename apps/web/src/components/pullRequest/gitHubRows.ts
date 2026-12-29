import type { GitHubRow } from "@t3tools/client-runtime/state/source-control";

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

export function splitGitHubPath(path: string) {
  const slash = path.lastIndexOf("/");
  return { folder: path.slice(0, Math.max(0, slash)), name: path.slice(slash + 1) };
}
