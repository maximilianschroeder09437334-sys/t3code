import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  DEFAULT_UPSTREAM_ROLLBACK_TAG_PATTERN,
  DEFAULT_UPSTREAM_UPDATE_BRANCH,
  DEFAULT_UPSTREAM_UPDATE_FEATURE_CAP,
  DEFAULT_UPSTREAM_UPDATE_REMOTE_URL,
} from "@t3tools/contracts/settings";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  UpstreamRollbackPoint,
  UpstreamRollbackPoints,
  UpstreamUpdateSource,
  UpstreamUpdateStatus,
} from "@t3tools/contracts/upstreamUpdates";
import { normalizeGitRemoteUrl } from "@t3tools/shared/git";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { VcsProcess } from "../vcs/VcsProcess.ts";
import { groupUpstreamFeatures, parseUpstreamLog, UPSTREAM_LOG_ARGS } from "./upstreamFeatures.ts";

export class UpstreamGitError extends Schema.TaggedError<UpstreamGitError>()("UpstreamGitError", {
  message: Schema.String,
}) {}

export interface UpstreamGitResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one hidden git command in a checkout; tests pass a fake. */
export type UpstreamGitRunner = (input: {
  readonly cwd: string;
  readonly args: ReadonlyArray<string>;
  readonly timeoutMs: number;
  readonly maxOutputBytes?: number;
}) => Effect.Effect<UpstreamGitResult, UpstreamGitError>;

export interface UpstreamUpdateSettings {
  readonly remoteUrl: string;
  readonly branch: string;
  readonly featureCap: number;
  /** Glob for the tags the Go back list shows, relative to `refs/tags/`. */
  readonly rollbackTagPattern: string;
}

export interface UpstreamProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly archivedAt?: string | null | undefined;
}

const PROBE_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 180_000;
const COUNT_TIMEOUT_MS = 30_000;
const LOG_TIMEOUT_MS = 60_000;
const LOG_MAX_OUTPUT_BYTES = 32_000_000;
// The branch ends up in git arguments, so it may not start like an option or hold odd characters.
const SAFE_BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/;

/** Most rollback points listed; older tags are not counted against HEAD. */
export const MAX_ROLLBACK_POINTS = 20;
const TAG_FIELD_MARK = "";
// The pattern ends up in git arguments, so it may not start like an option or use odd characters.
const SAFE_TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._/*?-]*$/;

const REMOTE_LINE = /^(\S+)\t(.+?) \((?:fetch|push)\)/;

/** Name of the first remote in `git remote -v` output whose URL is the same repository as `remoteUrl`. */
export function findRemoteName(remoteVerbose: string, remoteUrl: string): string | null {
  const wanted = normalizeGitRemoteUrl(remoteUrl);
  for (const line of remoteVerbose.split(/\r?\n/)) {
    const match = REMOTE_LINE.exec(line);
    if (match && normalizeGitRemoteUrl(match[2]!) === wanted) return match[1]!;
  }
  return null;
}

/** Reads `git rev-list --left-right --count HEAD...upstream`: commits only here, then only upstream. */
export function parseAheadBehind(stdout: string): { ahead: number; behind: number } | null {
  const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(stdout);
  return match ? { ahead: Number(match[1]), behind: Number(match[2]) } : null;
}

export interface ParsedRollbackTag {
  readonly tag: string;
  readonly commit: string;
  readonly createdAt: string | null;
}

/** Reads `for-each-ref` output made with `ROLLBACK_TAG_FORMAT`, in the order git printed it. */
export const ROLLBACK_TAG_FORMAT = [
  "%(refname:short)",
  "%(creatordate:iso-strict)",
  "%(objectname)",
  "%(*objectname)",
].join("%1f");

export function parseRollbackTags(stdout: string): ReadonlyArray<ParsedRollbackTag> {
  const tags: ParsedRollbackTag[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const [tag = "", createdAt = "", objectName = "", peeled = ""] = line.split(TAG_FIELD_MARK);
    const commit = (peeled.trim() === "" ? objectName : peeled).trim();
    // Tags land in the rollback prompt's shell commands: skip names with shell-special characters.
    if (tag.trim() === "" || commit === "" || !SAFE_BRANCH.test(tag.trim())) continue;
    tags.push({
      tag: tag.trim(),
      commit,
      createdAt: createdAt.trim() === "" ? null : createdAt.trim(),
    });
  }
  return tags;
}

export interface UpstreamUpdatesDependencies {
  readonly git: UpstreamGitRunner;
  readonly listProjects: Effect.Effect<ReadonlyArray<UpstreamProject>>;
  readonly settings: Effect.Effect<UpstreamUpdateSettings>;
}

export function makeUpstreamUpdates(deps: UpstreamUpdatesDependencies) {
  const findSource = Effect.fn("UpstreamUpdates.findSource")(function* (remoteUrl: string) {
    const projects = (yield* deps.listProjects).toSorted(
      (a, b) => Number(a.archivedAt != null) - Number(b.archivedAt != null),
    );
    for (const project of projects) {
      const probe = yield* deps
        .git({
          cwd: project.workspaceRoot,
          args: ["remote", "-v"],
          timeoutMs: PROBE_TIMEOUT_MS,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (probe === null || probe.code !== 0) continue;
      const remoteName = findRemoteName(probe.stdout, remoteUrl);
      if (remoteName !== null) {
        return {
          projectId: project.id,
          projectTitle: project.title,
          workspaceRoot: project.workspaceRoot,
          remoteName,
        } satisfies UpstreamUpdateSource;
      }
    }
    return null;
  });

  // Pins literal types: an object returned from a generator would otherwise widen `state` to string.
  const status = (value: UpstreamUpdateStatus) => value;

  const check = Effect.fn("UpstreamUpdates.check")(function* () {
    const settings = yield* deps.settings;
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const base = {
      checkedAt,
      remoteUrl: settings.remoteUrl,
      branch: settings.branch,
      behind: 0,
      ahead: 0,
      featureCount: 0,
      features: [],
    };
    if (!SAFE_BRANCH.test(settings.branch)) {
      return status({
        ...base,
        state: "check_failed",
        source: null,
        message: `"${settings.branch}" is not a branch name this check can use.`,
      });
    }
    const source = yield* findSource(settings.remoteUrl);
    if (source === null) {
      return status({
        ...base,
        state: "no_source_checkout",
        source: null,
        message: `No project has a git remote at ${settings.remoteUrl}. Add a T3 Code source checkout to check for updates.`,
      });
    }
    const fail = (message: string) =>
      status({
        ...base,
        state: "check_failed",
        source,
        message,
      });
    const cwd = source.workspaceRoot;
    const tracking = `${source.remoteName}/${settings.branch}`;
    const run = (args: ReadonlyArray<string>, timeoutMs: number, maxOutputBytes?: number) =>
      deps.git({
        cwd,
        args,
        timeoutMs,
        ...(maxOutputBytes === undefined ? {} : { maxOutputBytes }),
      });

    const outcome = yield* Effect.gen(function* () {
      const fetched = yield* run(
        [
          "fetch",
          "--no-tags",
          "--no-write-fetch-head",
          "--no-auto-maintenance",
          source.remoteName,
          `+refs/heads/${settings.branch}:refs/remotes/${tracking}`,
        ],
        FETCH_TIMEOUT_MS,
      );
      if (fetched.code !== 0) {
        return fail(`git fetch failed: ${fetched.stderr.trim() || `exit code ${fetched.code}`}`);
      }
      const counted = yield* run(
        ["rev-list", "--left-right", "--count", `HEAD...${tracking}`],
        COUNT_TIMEOUT_MS,
      );
      const counts = counted.code === 0 ? parseAheadBehind(counted.stdout) : null;
      if (counts === null) {
        return fail(`Could not count commits against ${tracking}: ${counted.stderr.trim()}`);
      }
      if (counts.behind === 0) {
        return status({ ...base, state: "ok", source, ahead: counts.ahead, message: null });
      }
      const logged = yield* run(
        [...UPSTREAM_LOG_ARGS, `HEAD..${tracking}`],
        LOG_TIMEOUT_MS,
        LOG_MAX_OUTPUT_BYTES,
      );
      if (logged.code !== 0) {
        return fail(`Could not list upstream commits: ${logged.stderr.trim()}`);
      }
      const features = groupUpstreamFeatures(parseUpstreamLog(logged.stdout));
      return status({
        ...base,
        state: "ok",
        source,
        ahead: counts.ahead,
        behind: counts.behind,
        featureCount: features.length,
        features: features.slice(0, settings.featureCap),
        message: null,
      });
    }).pipe(Effect.catchTags({ UpstreamGitError: (error) => Effect.succeed(fail(error.message)) }));
    return outcome;
  });

  const rollbackPoints = Effect.fn("UpstreamUpdates.rollbackPoints")(function* () {
    const settings = yield* deps.settings;
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const base = {
      checkedAt,
      tagPattern: settings.rollbackTagPattern,
      currentBranch: null,
      points: [] as ReadonlyArray<UpstreamRollbackPoint>,
    };
    const result = (value: UpstreamRollbackPoints) => value;
    if (!SAFE_TAG_PATTERN.test(settings.rollbackTagPattern)) {
      return result({
        ...base,
        state: "check_failed",
        source: null,
        message: `"${settings.rollbackTagPattern}" is not a tag pattern this list can use.`,
      });
    }
    const source = yield* findSource(settings.remoteUrl);
    if (source === null) {
      return result({
        ...base,
        state: "no_source_checkout",
        source: null,
        message: `No project has a git remote at ${settings.remoteUrl}. Add a T3 Code source checkout to see rollback points.`,
      });
    }
    const cwd = source.workspaceRoot;
    const run = (args: ReadonlyArray<string>) =>
      deps.git({ cwd, args, timeoutMs: COUNT_TIMEOUT_MS });
    return yield* Effect.gen(function* () {
      const listed = yield* run([
        "for-each-ref",
        "--sort=-creatordate",
        `--format=${ROLLBACK_TAG_FORMAT}`,
        `refs/tags/${settings.rollbackTagPattern}`,
      ]);
      if (listed.code !== 0) {
        return result({
          ...base,
          state: "check_failed",
          source,
          message: `Could not list tags: ${listed.stderr.trim() || `exit code ${listed.code}`}`,
        });
      }
      const branch = yield* run(["rev-parse", "--abbrev-ref", "HEAD"]);
      const branchName = branch.code === 0 ? branch.stdout.trim() : "";
      const points: UpstreamRollbackPoint[] = [];
      for (const tag of parseRollbackTags(listed.stdout).slice(0, MAX_ROLLBACK_POINTS)) {
        const counted = yield* run(["rev-list", "--count", `${tag.commit}..HEAD`]);
        const commitsSince = counted.code === 0 ? Number(counted.stdout.trim()) : Number.NaN;
        // A tag on something that is not a commit, or not reachable here, cannot be gone back to.
        if (!Number.isInteger(commitsSince) || commitsSince < 0) continue;
        points.push({ ...tag, commitsSince });
      }
      return result({
        ...base,
        state: "ok",
        source,
        currentBranch: branchName === "" || branchName === "HEAD" ? null : branchName,
        points,
        message: null,
      });
    }).pipe(
      Effect.catchTags({
        UpstreamGitError: (error) =>
          Effect.succeed(
            result({ ...base, state: "check_failed", source, message: error.message }),
          ),
      }),
    );
  });

  return { check, rollbackPoints };
}

export type UpstreamUpdates = ReturnType<typeof makeUpstreamUpdates>;

/** Builds the check from the server's own services: hidden git through `VcsProcess`, projects and settings as stored. */
/** Git must never open a credential window or prompt: a fetch that needs a login just fails. */
const NO_PROMPT_GIT_ENV = Object.freeze({
  GCM_INTERACTIVE: "never",
  GIT_ASKPASS: "",
  GIT_TERMINAL_PROMPT: "0",
  SSH_ASKPASS: "",
  SSH_ASKPASS_REQUIRE: "never",
} satisfies NodeJS.ProcessEnv);

export const makeLiveUpstreamUpdates = Effect.fn("UpstreamUpdates.makeLive")(function* () {
  const vcsProcess = yield* VcsProcess;
  const projectStore = yield* ProjectStoreV2;
  const serverSettings = yield* ServerSettingsService;
  return makeUpstreamUpdates({
    git: (input) =>
      vcsProcess
        .run({
          operation: "UpstreamUpdates.git",
          command: "git",
          args: input.args,
          cwd: input.cwd,
          timeoutMs: input.timeoutMs,
          env: NO_PROMPT_GIT_ENV,
          allowNonZeroExit: true,
          ...(input.maxOutputBytes === undefined ? {} : { maxOutputBytes: input.maxOutputBytes }),
        })
        .pipe(
          Effect.map((output) => ({
            code: output.exitCode as number,
            stdout: output.stdout,
            stderr: output.stderr,
          })),
          Effect.mapError((error) => new UpstreamGitError({ message: error.message })),
        ),
    listProjects: projectStore.listShells().pipe(Effect.orElseSucceed(() => [])),
    settings: serverSettings.getSettings.pipe(
      Effect.map((settings) => ({
        remoteUrl: settings.upstreamUpdateRemoteUrl,
        branch: settings.upstreamUpdateBranch,
        featureCap: settings.upstreamUpdateFeatureCap,
        rollbackTagPattern: settings.upstreamRollbackTagPattern,
      })),
      Effect.orElseSucceed(() => ({
        remoteUrl: DEFAULT_UPSTREAM_UPDATE_REMOTE_URL,
        branch: DEFAULT_UPSTREAM_UPDATE_BRANCH,
        featureCap: DEFAULT_UPSTREAM_UPDATE_FEATURE_CAP,
        rollbackTagPattern: DEFAULT_UPSTREAM_ROLLBACK_TAG_PATTERN,
      })),
    ),
  });
});
