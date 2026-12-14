#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/extends-native-error, effecttsgo/global-date -- synchronous Node builtin outside an Effect context; one-shot tool output; plain Error subclass for a thrown boundary error; wall-clock Date for display, comparison or a fixed instant
/**
 * Ours-wins merge helper: cherry-picks one approved upstream feature onto the checked-out branch,
 * our side winning conflicts, and lists each dropped upstream file in a change list. Never pushes
 * or switches branches; `--dry-run` uses a throwaway worktree. Exit: 0 ok, 1 aborted, 2 bad args.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

/** Git must never open a credential window or prompt; nothing here needs the network anyway. */
export const NO_PROMPT_GIT_ENV = Object.freeze({
  GCM_INTERACTIVE: "never",
  GIT_ASKPASS: "",
  GIT_TERMINAL_PROMPT: "0",
  SSH_ASKPASS: "",
  SSH_ASKPASS_REQUIRE: "never",
  GIT_EDITOR: "true",
  GIT_MERGE_AUTOEDIT: "no",
} satisfies NodeJS.ProcessEnv);

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one hidden git command in `cwd`; tests use the real one on temp repos. */
export type GitRunner = (cwd: string, args: ReadonlyArray<string>) => GitResult;

export const runGit: GitRunner = (cwd, args) => {
  const result = NodeChildProcess.spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...NO_PROMPT_GIT_ENV },
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.error ? String(result.error) : (result.stderr ?? ""),
  };
};

export type CommitResult = "applied" | "already_applied" | "emptied";

export interface UpstreamFileStat {
  readonly insertions: number | null;
  readonly deletions: number | null;
  readonly binary: boolean;
}

export type DroppedReason = "content_conflict" | "modify_delete" | "add_add" | "other_conflict";

export interface DroppedFile {
  readonly path: string;
  readonly reason: DroppedReason;
  /** What upstream's commit changed in this file, so the thread can describe it. */
  readonly upstream: UpstreamFileStat;
  readonly commit: string;
}

export interface AppliedCommit {
  readonly sha: string;
  readonly subject: string;
  readonly result: CommitResult;
  /** The new commit on the target branch, when one was made. */
  readonly newSha: string | null;
  readonly droppedFiles: ReadonlyArray<DroppedFile>;
}

export type EntryStatus = "applied" | "failed" | "nothing_to_apply";

export interface ChangeListEntry {
  readonly feature: string;
  readonly status: EntryStatus;
  readonly targetBranch: string;
  readonly appliedAt: string;
  readonly startHead: string;
  readonly endHead: string;
  readonly commits: ReadonlyArray<AppliedCommit>;
  /** Every dropped file over all commits, one row per file and commit. */
  readonly droppedFiles: ReadonlyArray<DroppedFile>;
  /** Set when status is `failed`: what went wrong and that the cherry-pick was aborted. */
  readonly error: string | null;
}

export interface ChangeList {
  readonly version: 1;
  readonly entries: ReadonlyArray<ChangeListEntry>;
}

export class MergeHelperError extends Error {}

const EMPTY_CHANGE_LIST: ChangeList = { version: 1, entries: [] };

/** `1234,1240-1245` becomes the numbers 1234 and 1240 through 1245; rejects anything else. */
export function parsePrSpec(spec: string): ReadonlyArray<number> {
  const numbers = new Set<number>();
  for (const part of spec.split(",")) {
    const piece = part.trim();
    const match = /^(\d+)(?:-(\d+))?$/.exec(piece);
    if (!match) throw new MergeHelperError(`"${piece}" is not a pull request number or range.`);
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || to < from || to - from > 500) {
      throw new MergeHelperError(`"${piece}" is not a usable pull request range.`);
    }
    for (let n = from; n <= to; n += 1) numbers.add(n);
  }
  return [...numbers];
}

const SAFE_REF = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/;
const SHA = /^[0-9a-f]{7,64}$/i;

function gitOrThrow(git: GitRunner, cwd: string, args: ReadonlyArray<string>): string {
  const result = git(cwd, args);
  if (result.code !== 0) {
    throw new MergeHelperError(
      `git ${args.join(" ")} failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}`,
    );
  }
  return result.stdout;
}

const head = (git: GitRunner, cwd: string) => gitOrThrow(git, cwd, ["rev-parse", "HEAD"]).trim();

function gitDirPath(git: GitRunner, cwd: string, name: string): string {
  const out = gitOrThrow(git, cwd, ["rev-parse", "--git-path", name]).trim();
  return NodePath.resolve(cwd, out);
}

const cherryPickInProgress = (git: GitRunner, cwd: string) =>
  NodeFS.existsSync(gitDirPath(git, cwd, "CHERRY_PICK_HEAD"));

/** Commits of a pull request: the ones whose subject ends in `(#N)`, oldest first. */
export function commitsForPrs(
  git: GitRunner,
  repo: string,
  upstreamRef: string,
  prs: ReadonlyArray<number>,
): ReadonlyArray<string> {
  const wanted = new Set(prs);
  const log = gitOrThrow(git, repo, [
    "log",
    "--reverse",
    "--format=%H\u001f%s",
    `HEAD..${upstreamRef}`,
  ]);
  const shas: string[] = [];
  for (const line of log.split(/\r?\n/)) {
    const [sha, subject = ""] = line.split("\u001f");
    const pr = /\(#(\d+)\)\s*$/.exec(subject);
    if (sha && pr && wanted.has(Number(pr[1]))) shas.push(sha);
  }
  return shas;
}

function resolveCommits(git: GitRunner, repo: string, input: FeatureInput): ReadonlyArray<string> {
  if (input.commits !== undefined) {
    return input.commits.map((ref) => {
      if (!SHA.test(ref)) throw new MergeHelperError(`"${ref}" is not a commit hash.`);
      return gitOrThrow(git, repo, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
    });
  }
  if (input.range !== undefined) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9._/~^-]*\.\.[A-Za-z0-9_][A-Za-z0-9._/~^-]*$/.test(input.range)) {
      throw new MergeHelperError(`"${input.range}" is not a base..tip range.`);
    }
    return gitOrThrow(git, repo, ["rev-list", "--reverse", input.range])
      .split(/\r?\n/)
      .filter((line) => line.length > 0);
  }
  if (input.prs !== undefined) {
    if (!input.upstreamRef || !SAFE_REF.test(input.upstreamRef)) {
      throw new MergeHelperError("--pr needs --upstream-ref, for example upstream/main.");
    }
    return commitsForPrs(git, repo, input.upstreamRef, input.prs);
  }
  throw new MergeHelperError("Give one of --commits, --range or --pr.");
}

function parentCount(git: GitRunner, repo: string, sha: string): number {
  const parents = gitOrThrow(git, repo, ["rev-list", "--parents", "-n", "1", sha]).trim();
  return parents.split(/\s+/).length - 1;
}

function upstreamStat(git: GitRunner, repo: string, sha: string, file: string): UpstreamFileStat {
  const base =
    parentCount(git, repo, sha) === 0 ? "4b825dc642cb6eb9a060e54bf8d69288fbee4904" : `${sha}^1`;
  const out = git(repo, ["diff", "--numstat", "--no-renames", base, sha, "--", file]).stdout;
  const line = out.split(/\r?\n/).find((l) => l.length > 0);
  if (!line) return { insertions: 0, deletions: 0, binary: false };
  const [added, removed] = line.split("\t");
  if (added === "-" || removed === "-") return { insertions: null, deletions: null, binary: true };
  return { insertions: Number(added), deletions: Number(removed), binary: false };
}

interface UnmergedEntry {
  readonly path: string;
  readonly stages: ReadonlySet<number>;
}

function unmergedFiles(git: GitRunner, repo: string): ReadonlyArray<UnmergedEntry> {
  const out = gitOrThrow(git, repo, ["ls-files", "-u", "-z"]);
  const byPath = new Map<string, Set<number>>();
  for (const record of out.split("\0")) {
    const match = /^\d+ [0-9a-f]+ (\d)\t(.+)$/s.exec(record);
    if (!match) continue;
    const stages = byPath.get(match[2]!) ?? new Set<number>();
    stages.add(Number(match[1]));
    byPath.set(match[2]!, stages);
  }
  return [...byPath].map(([path, stages]) => ({ path, stages }));
}

function conflictReason(stages: ReadonlySet<number>): DroppedReason {
  if (stages.has(1) && stages.has(2) && stages.has(3)) return "content_conflict";
  if (stages.has(2) && stages.has(3)) return "add_add";
  if (stages.has(1) && (stages.has(2) || stages.has(3))) return "modify_delete";
  return "other_conflict";
}

const cherryPickArgs = (sha: string, merge: boolean, ours: boolean) => [
  "cherry-pick",
  "-x",
  ...(merge ? ["-m", "1"] : []),
  ...(ours ? ["-X", "ours"] : []),
  sha,
];

/** In the branch itself, or picked earlier by this helper (`-x` leaves the upstream hash in the message). */
function alreadyApplied(git: GitRunner, repo: string, sha: string): boolean {
  if (git(repo, ["merge-base", "--is-ancestor", sha, "HEAD"]).code === 0) return true;
  const picked = git(repo, [
    "log",
    "-n",
    "1",
    "--format=%H",
    "--fixed-strings",
    `--grep=(cherry picked from commit ${sha})`,
    "HEAD",
  ]);
  return picked.code === 0 && picked.stdout.trim() !== "";
}

/**
 * Cherry-picks one commit, ours winning. Pass 1 plain: a clean apply needs nothing more. On a
 * conflict, the conflicted files are the ones upstream loses; pass 2 re-applies with `-X ours`
 * and settles what `-X ours` cannot (add/delete, binary) by hand, keeping ours.
 */
function applyCommit(git: GitRunner, repo: string, sha: string): AppliedCommit {
  const subject = gitOrThrow(git, repo, ["log", "-1", "--format=%s", sha]).trim();
  if (alreadyApplied(git, repo, sha)) {
    return { sha, subject, result: "already_applied", newSha: null, droppedFiles: [] };
  }
  const merge = parentCount(git, repo, sha) > 1;
  const before = head(git, repo);
  const first = git(repo, cherryPickArgs(sha, merge, false));
  if (first.code === 0) {
    const newSha = head(git, repo);
    return {
      sha,
      subject,
      result: "applied",
      newSha: newSha === before ? null : newSha,
      droppedFiles: [],
    };
  }
  if (!cherryPickInProgress(git, repo)) {
    throw new MergeHelperError(
      `git cherry-pick ${sha} failed before it started: ${first.stderr.trim() || first.stdout.trim()}`,
    );
  }
  const conflicted = unmergedFiles(git, repo);
  gitOrThrow(git, repo, ["cherry-pick", "--abort"]);
  const dropped: DroppedFile[] = conflicted.map((entry) => ({
    path: entry.path,
    reason: conflictReason(entry.stages),
    upstream: upstreamStat(git, repo, sha, entry.path),
    commit: sha,
  }));

  const second = git(repo, cherryPickArgs(sha, merge, true));
  if (second.code !== 0) {
    if (!cherryPickInProgress(git, repo)) {
      throw new MergeHelperError(
        `git cherry-pick -X ours ${sha} failed: ${second.stderr.trim() || second.stdout.trim()}`,
      );
    }
    for (const entry of unmergedFiles(git, repo)) {
      if (git(repo, ["cat-file", "-e", `HEAD:${entry.path}`]).code === 0) {
        gitOrThrow(git, repo, ["checkout", "--ours", "--", entry.path]);
        gitOrThrow(git, repo, ["add", "--", entry.path]);
      } else {
        // We have no such file, so ours is "absent".
        gitOrThrow(git, repo, ["rm", "-f", "--cached", "--ignore-unmatch", "--", entry.path]);
        NodeFS.rmSync(NodePath.join(repo, entry.path), { force: true });
      }
    }
    if (unmergedFiles(git, repo).length > 0) {
      throw new MergeHelperError(`Conflicts in ${sha} could not be settled our way.`);
    }
    if (git(repo, ["diff", "--cached", "--quiet"]).code === 0) {
      gitOrThrow(git, repo, ["cherry-pick", "--skip"]);
      return { sha, subject, result: "emptied", newSha: null, droppedFiles: dropped };
    }
    gitOrThrow(git, repo, ["-c", "core.editor=true", "cherry-pick", "--continue"]);
  }
  const newSha = head(git, repo);
  return {
    sha,
    subject,
    result: newSha === before ? "emptied" : "applied",
    newSha: newSha === before ? null : newSha,
    droppedFiles: dropped,
  };
}

export interface FeatureInput {
  readonly feature: string;
  readonly commits?: ReadonlyArray<string>;
  readonly range?: string;
  readonly prs?: ReadonlyArray<number>;
  readonly upstreamRef?: string;
}

export interface FeatureRun {
  readonly entry: ChangeListEntry;
}

function dirtyState(git: GitRunner, repo: string): string | null {
  for (const name of ["CHERRY_PICK_HEAD", "MERGE_HEAD", "REBASE_HEAD", "REVERT_HEAD"]) {
    if (NodeFS.existsSync(gitDirPath(git, repo, name))) return `a ${name} is in progress`;
  }
  for (const name of ["rebase-merge", "rebase-apply"]) {
    if (NodeFS.existsSync(gitDirPath(git, repo, name))) return "a rebase is in progress";
  }
  if (git(repo, ["status", "--porcelain", "--untracked-files=no"]).stdout.trim() !== "") {
    return "the working tree has uncommitted changes";
  }
  return null;
}

/**
 * Applies the feature on the branch checked out in `repo`. On an unexpected error, it aborts any
 * cherry-pick in progress, keeps the commits already made (each is a whole upstream commit), and
 * returns a `failed` entry.
 */
export function applyFeature(
  git: GitRunner,
  repo: string,
  input: FeatureInput,
  targetBranch: string | null,
  now: () => string = () => new Date().toISOString(),
): FeatureRun {
  if (targetBranch !== null) {
    if (!SAFE_REF.test(targetBranch)) {
      throw new MergeHelperError(`"${targetBranch}" is not a usable branch name.`);
    }
    const current = gitOrThrow(git, repo, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    if (current !== targetBranch) {
      throw new MergeHelperError(
        `${repo} has ${current} checked out, not ${targetBranch}. Check out the target branch in its own worktree first; this helper never switches branches.`,
      );
    }
  }
  const dirty = dirtyState(git, repo);
  if (dirty !== null) throw new MergeHelperError(`Refusing to start: ${dirty}.`);

  const commits = resolveCommits(git, repo, input);
  const startHead = head(git, repo);
  const base = {
    feature: input.feature,
    targetBranch: targetBranch ?? "(detached)",
    appliedAt: now(),
    startHead,
  };
  const done: AppliedCommit[] = [];
  const finish = (status: EntryStatus, error: string | null): FeatureRun => ({
    entry: {
      ...base,
      status,
      endHead: head(git, repo),
      commits: done,
      droppedFiles: done.flatMap((commit) => commit.droppedFiles),
      error,
    },
  });
  if (commits.length === 0) return finish("nothing_to_apply", null);

  for (const sha of commits) {
    try {
      done.push(applyCommit(git, repo, sha));
    } catch (error) {
      if (cherryPickInProgress(git, repo)) git(repo, ["cherry-pick", "--abort"]);
      const message = error instanceof Error ? error.message : String(error);
      return finish(
        "failed",
        `${message} The cherry-pick was aborted. ${done.length} of ${commits.length} commits were applied before this; the branch was not reset (start ${startHead}).`,
      );
    }
  }
  return finish(
    done.every((commit) => commit.result === "already_applied") ? "nothing_to_apply" : "applied",
    null,
  );
}

/** Runs the same steps in a throwaway detached worktree so the target branch is untouched. */
export function dryRunFeature(
  git: GitRunner,
  repo: string,
  input: FeatureInput,
  now?: () => string,
): FeatureRun {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-upstream-dry-"));
  const tree = NodePath.join(scratch, "tree");
  try {
    gitOrThrow(git, repo, ["worktree", "add", "--detach", tree, "HEAD"]);
    return applyFeature(git, tree, input, null, now);
  } finally {
    git(repo, ["worktree", "remove", "--force", tree]);
    // Delete the folder before pruning so a failed `worktree remove` leaves no stale entry.
    NodeFS.rmSync(scratch, { recursive: true, force: true });
    git(repo, ["worktree", "prune"]);
  }
}

export function readChangeList(file: string): ChangeList {
  if (!NodeFS.existsSync(file)) return EMPTY_CHANGE_LIST;
  const parsed = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Partial<ChangeList>;
  if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
    throw new MergeHelperError(`${file} is not a change list this helper wrote.`);
  }
  return { version: 1, entries: parsed.entries };
}

const REASON_TEXT: Record<DroppedReason, string> = {
  content_conflict: "both sides changed the same lines",
  modify_delete: "one side changed the file, the other deleted it",
  add_add: "both sides added the file",
  other_conflict: "conflict",
};

function statText(stat: UpstreamFileStat): string {
  return stat.binary ? "binary file changed" : `+${stat.insertions ?? 0}/-${stat.deletions ?? 0}`;
}

/** The readable list the thread sends: "This is what upstream changed, want theirs?". */
export function renderChangeListMarkdown(list: ChangeList): string {
  const lines = ["# This is what upstream changed, want theirs?", ""];
  for (const entry of list.entries) {
    lines.push(`## ${entry.feature}`, "");
    lines.push(
      `- Status: ${entry.status.replace("_", " ")} on ${entry.targetBranch} (${entry.appliedAt})`,
      `- Commits: ${entry.commits.length}, applied ${entry.commits.filter((c) => c.result === "applied").length}`,
    );
    if (entry.error !== null) lines.push(`- Error: ${entry.error}`);
    lines.push("");
    if (entry.droppedFiles.length === 0) {
      lines.push("Nothing dropped: no conflicts, upstream's version of every file is in.", "");
      continue;
    }
    lines.push(
      "Upstream's conflicting changes were dropped (ours kept) in these files; its non-conflicting changes in them were applied. The stat is upstream's whole change to the file:",
      "",
    );
    for (const file of entry.droppedFiles) {
      lines.push(
        `- \`${file.path}\`: ${statText(file.upstream)}, ${REASON_TEXT[file.reason]} (upstream ${file.commit.slice(0, 10)})`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function markdownPathFor(changeListFile: string): string {
  return changeListFile.replace(/\.json$/i, "") + ".md";
}

/** Replaces an earlier entry for the same feature and branch, so a re-run does not duplicate. */
export function appendChangeListEntry(file: string, entry: ChangeListEntry): ChangeList {
  const existing = readChangeList(file);
  const entries = [
    ...existing.entries.filter(
      (other) => !(other.feature === entry.feature && other.targetBranch === entry.targetBranch),
    ),
    entry,
  ];
  const list: ChangeList = { version: 1, entries };
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
  NodeFS.writeFileSync(markdownPathFor(file), renderChangeListMarkdown(list));
  return list;
}

export function runCli(argv: ReadonlyArray<string>, git: GitRunner = runGit): number {
  let values: ReturnType<typeof NodeUtil.parseArgs>["values"];
  try {
    values = NodeUtil.parseArgs({
      args: [...argv],
      options: {
        repo: { type: "string" },
        branch: { type: "string" },
        feature: { type: "string" },
        commits: { type: "string" },
        range: { type: "string" },
        pr: { type: "string" },
        "upstream-ref": { type: "string" },
        "change-list": { type: "string" },
        "dry-run": { type: "boolean", default: false },
      },
    }).values;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const repo = values.repo as string | undefined;
  const branch = values.branch as string | undefined;
  const feature = values.feature as string | undefined;
  const changeList = values["change-list"] as string | undefined;
  const dryRun = values["dry-run"] === true;
  const sources = [values.commits, values.range, values.pr].filter((v) => v !== undefined);
  if (!repo || !branch || !feature || (!dryRun && !changeList) || sources.length !== 1) {
    console.error(
      "Usage: upstream-merge-feature.ts --repo <path> --branch <target> --feature <name> --change-list <file.json> (--commits <sha,sha> | --range <a..b> | --pr <1234,1240-1245> --upstream-ref <remote/branch>) [--dry-run]",
    );
    return 2;
  }
  try {
    const input: FeatureInput = {
      feature,
      ...(values.commits === undefined
        ? {}
        : {
            commits: (values.commits as string)
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }),
      ...(values.range === undefined ? {} : { range: values.range as string }),
      ...(values.pr === undefined ? {} : { prs: parsePrSpec(values.pr as string) }),
      ...(values["upstream-ref"] === undefined
        ? {}
        : { upstreamRef: values["upstream-ref"] as string }),
    };
    const repoPath = NodePath.resolve(repo);
    const run = dryRun
      ? (() => {
          const current = gitOrThrow(git, repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
          if (current !== branch) {
            throw new MergeHelperError(`${repo} has ${current} checked out, not ${branch}.`);
          }
          return dryRunFeature(git, repoPath, input);
        })()
      : applyFeature(git, repoPath, input, branch);
    if (!dryRun && changeList) appendChangeListEntry(NodePath.resolve(changeList), run.entry);
    console.log(JSON.stringify({ dryRun, ...run.entry }, null, 2));
    return run.entry.status === "failed" ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exit(runCli(process.argv.slice(2)));
}
