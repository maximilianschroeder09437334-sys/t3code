import type { UpstreamFeature } from "@t3tools/contracts/upstreamUpdates";

/** Marks the start of each commit in the `git log` output, so subjects and stat lines stay apart. */
export const UPSTREAM_LOG_RECORD_MARK = "\u001e";
export const UPSTREAM_LOG_FIELD_MARK = "\u001f";

/** Arguments for `git log` that `parseUpstreamLog` reads; callers add the revision range. */
export const UPSTREAM_LOG_ARGS = [
  "log",
  "--shortstat",
  `--format=${UPSTREAM_LOG_RECORD_MARK}%H${UPSTREAM_LOG_FIELD_MARK}%cI${UPSTREAM_LOG_FIELD_MARK}%s`,
] as const;

export interface UpstreamCommit {
  readonly sha: string;
  readonly committedAt: string | null;
  readonly subject: string;
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
}

const SHORTSTAT = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/;

export function parseUpstreamLog(stdout: string): ReadonlyArray<UpstreamCommit> {
  const commits: UpstreamCommit[] = [];
  for (const record of stdout.split(UPSTREAM_LOG_RECORD_MARK)) {
    if (record.trim().length === 0) continue;
    const newline = record.indexOf("\n");
    const header = newline === -1 ? record : record.slice(0, newline);
    const [sha = "", committedAt = "", ...subjectParts] = header.split(UPSTREAM_LOG_FIELD_MARK);
    if (sha.trim().length === 0) continue;
    // Merge commits print no stat line; they count as commits with no changes of their own.
    const stat = SHORTSTAT.exec(newline === -1 ? "" : record.slice(newline));
    commits.push({
      sha: sha.trim(),
      committedAt: committedAt.trim() === "" ? null : committedAt.trim(),
      subject: subjectParts.join(UPSTREAM_LOG_FIELD_MARK).trim(),
      filesChanged: stat ? Number(stat[1]) : 0,
      insertions: stat?.[2] ? Number(stat[2]) : 0,
      deletions: stat?.[3] ? Number(stat[3]) : 0,
    });
  }
  return commits;
}

const PR_SUFFIX = /\s*\(#(\d+)\)\s*$/;
const CONVENTIONAL = /^([a-z]+)(?:\(([^)]*)\))?!?:\s*/i;

interface Group {
  key: string;
  title: string;
  prNumber: number | null;
  commitCount: number;
  filesChanged: number;
  insertions: number;
  deletions: number;
  newestAt: string | null;
  newestSubject: string;
}

function groupKey(subject: string): { key: string; prNumber: number | null; label: string } {
  const pr = PR_SUFFIX.exec(subject);
  if (pr) return { key: `pr:${pr[1]}`, prNumber: Number(pr[1]), label: "" };
  const conventional = CONVENTIONAL.exec(subject);
  if (conventional) {
    const type = conventional[1]!.toLowerCase();
    const scope = conventional[2]?.trim();
    const label = scope ? `${type}(${scope})` : type;
    return { key: label, prNumber: null, label };
  }
  return { key: "other", prNumber: null, label: "other" };
}

const newer = (a: string | null, b: string | null) =>
  a === null ? b : b === null || a >= b ? a : b;

/**
 * Groups commits into features, biggest first. A subject ending in `(#1234)` joins that pull
 * request; any other conventional-commit subject joins its `type(scope)`; the rest share `other`.
 * Size is lines changed, then commits, then recency, so the order is stable.
 */
export function groupUpstreamFeatures(
  commits: ReadonlyArray<UpstreamCommit>,
): ReadonlyArray<UpstreamFeature> {
  const groups = new Map<string, Group>();
  for (const commit of commits) {
    const { key, prNumber, label } = groupKey(commit.subject);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        key,
        title: label,
        prNumber,
        commitCount: 0,
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
        newestAt: null,
        newestSubject: commit.subject,
      };
      groups.set(key, group);
    }
    group.commitCount += 1;
    group.filesChanged += commit.filesChanged;
    group.insertions += commit.insertions;
    group.deletions += commit.deletions;
    if (
      commit.committedAt !== null &&
      newer(group.newestAt, commit.committedAt) !== group.newestAt
    ) {
      group.newestSubject = commit.subject;
    }
    group.newestAt = newer(group.newestAt, commit.committedAt);
  }
  return [...groups.values()]
    .toSorted(
      (a, b) =>
        b.insertions + b.deletions - (a.insertions + a.deletions) ||
        b.commitCount - a.commitCount ||
        (b.newestAt ?? "").localeCompare(a.newestAt ?? ""),
    )
    .map(({ newestSubject, title, ...group }) => ({
      ...group,
      title: group.prNumber === null ? title : newestSubject.replace(PR_SUFFIX, "").trim() || title,
    }));
}
