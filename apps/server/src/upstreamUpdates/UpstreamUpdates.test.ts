import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  findRemoteName,
  makeUpstreamUpdates,
  MAX_ROLLBACK_POINTS,
  parseAheadBehind,
  parseRollbackTags,
  ROLLBACK_TAG_FORMAT,
  UpstreamGitError,
  type UpstreamGitResult,
  type UpstreamGitRunner,
  type UpstreamProject,
} from "./UpstreamUpdates.ts";
import {
  groupUpstreamFeatures,
  parseUpstreamLog,
  UPSTREAM_LOG_FIELD_MARK as F,
  UPSTREAM_LOG_RECORD_MARK as R,
} from "./upstreamFeatures.ts";

const commit = (sha: string, date: string, subject: string, stat: string) =>
  `${R}${sha}${F}${date}${F}${subject}\n${stat === "" ? "" : `\n${stat}\n`}`;

const LOG = [
  commit(
    "a1",
    "2026-12-01T10:00:00+00:00",
    "feat(web): big thing (#100)",
    " 9 files changed, 300 insertions(+), 20 deletions(-)",
  ),
  commit(
    "a2",
    "2026-12-02T10:00:00+00:00",
    "fix: follow up to big thing (#100)",
    " 1 file changed, 5 insertions(+)",
  ),
  commit(
    "b1",
    "2026-12-03T10:00:00+00:00",
    "fix(server): small (#101)",
    " 1 file changed, 1 deletion(-)",
  ),
  commit(
    "c1",
    "2026-12-04T10:00:00+00:00",
    "chore(deps): bump a",
    " 1 file changed, 2 insertions(+), 2 deletions(-)",
  ),
  commit(
    "c2",
    "2026-12-05T10:00:00+00:00",
    "chore(deps): bump b",
    " 1 file changed, 2 insertions(+), 2 deletions(-)",
  ),
  commit("d1", "2026-12-05T11:00:00+00:00", "Merge branch 'x'", ""),
].join("");

describe("upstream feature grouping", () => {
  it("parses stat lines, merge commits, and commits with one-sided stats", () => {
    const commits = parseUpstreamLog(LOG);
    expect(commits.map((c) => [c.sha, c.filesChanged, c.insertions, c.deletions])).toEqual([
      ["a1", 9, 300, 20],
      ["a2", 1, 5, 0],
      ["b1", 1, 0, 1],
      ["c1", 1, 2, 2],
      ["c2", 1, 2, 2],
      ["d1", 0, 0, 0],
    ]);
  });

  it("groups by pull request first, then type(scope), and lists the biggest first", () => {
    const features = groupUpstreamFeatures(parseUpstreamLog(LOG));
    expect(
      features.map((f) => [f.key, f.commitCount, f.filesChanged, f.insertions, f.deletions]),
    ).toEqual([
      ["pr:100", 2, 10, 305, 20],
      ["chore(deps)", 2, 2, 4, 4],
      ["pr:101", 1, 1, 0, 1],
      ["other", 1, 0, 0, 0],
    ]);
    expect(features[0]).toMatchObject({
      prNumber: 100,
      title: "fix: follow up to big thing",
      newestAt: "2026-12-02T10:00:00+00:00",
    });
    expect(features[1]).toMatchObject({ prNumber: null, title: "chore(deps)" });
  });
});

describe("upstream remote and count parsing", () => {
  const verbose = [
    "origin\thttps://github.com/someone/t3code-fork.git (fetch)",
    "origin\thttps://github.com/someone/t3code-fork.git (push)",
    "up\tgit@github.com:pingdotgg/t3code.git (fetch)",
    "up\tgit@github.com:pingdotgg/t3code.git (push)",
  ].join("\n");

  it("finds the remote whatever its name or URL spelling", () => {
    expect(findRemoteName(verbose, "https://github.com/pingdotgg/t3code")).toBe("up");
    expect(findRemoteName(verbose, "https://github.com/other/t3code")).toBeNull();
  });

  it("reads ahead and behind from rev-list output", () => {
    expect(parseAheadBehind("2\t2400\n")).toEqual({ ahead: 2, behind: 2400 });
    expect(parseAheadBehind("garbage")).toBeNull();
  });
});

const isGitError = Schema.is(UpstreamGitError);

describe("UpstreamUpdates.check", () => {
  const project = (id: string, workspaceRoot: string, archivedAt: string | null = null) =>
    ({ id: id as ProjectId, title: id, workspaceRoot, archivedAt }) satisfies UpstreamProject;
  const ok = (stdout: string): UpstreamGitResult => ({ code: 0, stdout, stderr: "" });
  const settings = (featureCap = 2) =>
    Effect.succeed({
      remoteUrl: "https://github.com/pingdotgg/t3code",
      branch: "main",
      featureCap,
      rollbackTagPattern: "pre-upstream-*",
    });

  const harness = (
    projects: ReadonlyArray<UpstreamProject>,
    respond: (cwd: string, args: ReadonlyArray<string>) => UpstreamGitResult | UpstreamGitError,
    featureCap = 2,
  ) => {
    const calls: Array<{ cwd: string; args: ReadonlyArray<string>; timeoutMs: number }> = [];
    const git: UpstreamGitRunner = ({ cwd, args, timeoutMs }) => {
      calls.push({ cwd, args, timeoutMs });
      const result = respond(cwd, args);
      return isGitError(result) ? Effect.fail(result) : Effect.succeed(result);
    };
    return {
      calls,
      service: makeUpstreamUpdates({
        git,
        listProjects: Effect.succeed(projects),
        settings: settings(featureCap),
      }),
    };
  };

  const standardResponder = (cwd: string, args: ReadonlyArray<string>) => {
    if (args[0] === "remote") {
      return ok(
        cwd === "C:/fork"
          ? "up\thttps://github.com/pingdotgg/t3code (fetch)\n"
          : "origin\thttps://example.com/else (fetch)\n",
      );
    }
    if (args[0] === "fetch") return ok("");
    if (args[0] === "rev-list") return ok("2\t6\n");
    return ok(LOG);
  };

  it.effect(
    "fetches the matching checkout, counts both ways, and caps the biggest-first list",
    () =>
      Effect.gen(function* () {
        const { service, calls } = harness(
          [project("other", "C:/other"), project("fork", "C:/fork")],
          standardResponder,
        );
        const status = yield* service.check();
        expect(status).toMatchObject({
          state: "ok",
          behind: 6,
          ahead: 2,
          featureCount: 4,
          source: { projectId: "fork", remoteName: "up" },
        });
        expect(status.features.map((f) => f.key)).toEqual(["pr:100", "chore(deps)"]);
        const fetch = calls.find((c) => c.args[0] === "fetch");
        expect(fetch?.args).toEqual([
          "fetch",
          "--no-tags",
          "--no-write-fetch-head",
          "--no-auto-maintenance",
          "up",
          "+refs/heads/main:refs/remotes/up/main",
        ]);
        expect(fetch?.cwd).toBe("C:/fork");
        expect(calls.find((c) => c.args[0] === "rev-list")?.args).toEqual([
          "rev-list",
          "--left-right",
          "--count",
          "HEAD...up/main",
        ]);
        expect(calls.find((c) => c.args[0] === "log")?.args.at(-1)).toBe("HEAD..up/main");
      }),
  );

  it.effect("reports no source checkout when no project has the remote", () =>
    Effect.gen(function* () {
      const { service } = harness([project("other", "C:/other")], standardResponder);
      const status = yield* service.check();
      expect(status).toMatchObject({ state: "no_source_checkout", source: null, features: [] });
      expect(status.message).toContain("https://github.com/pingdotgg/t3code");
    }),
  );

  it.effect("skips the commit list when nothing is behind", () =>
    Effect.gen(function* () {
      const { service, calls } = harness([project("fork", "C:/fork")], (cwd, args) =>
        args[0] === "rev-list" ? ok("0\t0\n") : standardResponder(cwd, args),
      );
      expect(yield* service.check()).toMatchObject({ state: "ok", behind: 0, features: [] });
      expect(calls.some((c) => c.args[0] === "log")).toBe(false);
    }),
  );

  it.effect("turns a failed fetch or a git spawn error into check_failed with the reason", () =>
    Effect.gen(function* () {
      const failed = harness([project("fork", "C:/fork")], (cwd, args) =>
        args[0] === "fetch"
          ? { code: 128, stdout: "", stderr: "fatal: unable to access" }
          : standardResponder(cwd, args),
      );
      expect(yield* failed.service.check()).toMatchObject({
        state: "check_failed",
        message: "git fetch failed: fatal: unable to access",
        source: { projectId: "fork" },
      });
      const spawn = harness([project("fork", "C:/fork")], (cwd, args) =>
        args[0] === "fetch"
          ? new UpstreamGitError({ message: "timed out" })
          : standardResponder(cwd, args),
      );
      expect((yield* spawn.service.check()).message).toBe("timed out");
    }),
  );

  it.effect("refuses a branch that could be read as a git option", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const service = makeUpstreamUpdates({
        git: (input) => {
          calls.push(input.args[0] ?? "");
          return Effect.succeed(ok(""));
        },
        listProjects: Effect.succeed([project("fork", "C:/fork")]),
        settings: Effect.succeed({
          remoteUrl: "https://github.com/pingdotgg/t3code",
          branch: "--upload-pack=x",
          featureCap: 5,
          rollbackTagPattern: "pre-upstream-*",
        }),
      });
      expect((yield* service.check()).state).toBe("check_failed");
      expect(calls).toEqual([]);
    }),
  );
});

describe("UpstreamUpdates.rollbackPoints", () => {
  const project = (id: string, workspaceRoot: string) =>
    ({ id: id as ProjectId, title: id, workspaceRoot, archivedAt: null }) satisfies UpstreamProject;
  const ok = (stdout: string): UpstreamGitResult => ({ code: 0, stdout, stderr: "" });
  const US = "\u001f";
  const TAGS = [
    `pre-upstream-2026-12-04${US}2026-12-04T08:00:00+01:00${US}tagobj1${US}c111`,
    `pre-upstream-2026-11-20${US}2026-11-20T08:00:00+01:00${US}c222${US}`,
    `pre-upstream-weird${US}${US}treeobj${US}`,
  ].join("\n");

  const make = (
    respond: (args: ReadonlyArray<string>) => UpstreamGitResult | UpstreamGitError,
    pattern = "pre-upstream-*",
  ) => {
    const calls: Array<ReadonlyArray<string>> = [];
    const service = makeUpstreamUpdates({
      git: ({ cwd, args }) => {
        calls.push(args);
        if (args[0] === "remote") {
          return Effect.succeed(
            ok(cwd === "C:/fork" ? "up\thttps://github.com/pingdotgg/t3code (fetch)\n" : ""),
          );
        }
        const result = respond(args);
        return isGitError(result) ? Effect.fail(result) : Effect.succeed(result);
      },
      listProjects: Effect.succeed([project("fork", "C:/fork")]),
      settings: Effect.succeed({
        remoteUrl: "https://github.com/pingdotgg/t3code",
        branch: "main",
        featureCap: 5,
        rollbackTagPattern: pattern,
      }),
    });
    return { service, calls };
  };

  it("parses annotated and lightweight tags, newest first as git printed them", () => {
    expect(parseRollbackTags(TAGS).map((t) => [t.tag, t.commit, t.createdAt])).toEqual([
      ["pre-upstream-2026-12-04", "c111", "2026-12-04T08:00:00+01:00"],
      ["pre-upstream-2026-11-20", "c222", "2026-11-20T08:00:00+01:00"],
      ["pre-upstream-weird", "treeobj", null],
    ]);
    expect(parseRollbackTags("")).toEqual([]);
    expect(
      parseRollbackTags("pre-upstream-$(x)\u001f2026-12-05T00:00:00Z\u001fabc123\u001f"),
    ).toEqual([]);
  });

  it.effect("lists matching tags with the commits since each, read-only and without fetching", () =>
    Effect.gen(function* () {
      const { service, calls } = make((args) => {
        if (args[0] === "for-each-ref") return ok(TAGS);
        if (args[0] === "rev-parse") return ok("feature-ship\n");
        if (args[0] === "rev-list") {
          return args[2] === "c111..HEAD"
            ? ok("7\n")
            : args[2] === "c222..HEAD"
              ? ok("42\n")
              : { code: 128, stdout: "", stderr: "fatal: not a commit" };
        }
        return ok("");
      });
      const result = yield* service.rollbackPoints();
      expect(result).toMatchObject({
        state: "ok",
        tagPattern: "pre-upstream-*",
        currentBranch: "feature-ship",
        source: { projectId: "fork" },
      });
      expect(result.points).toEqual([
        {
          tag: "pre-upstream-2026-12-04",
          commit: "c111",
          createdAt: "2026-12-04T08:00:00+01:00",
          commitsSince: 7,
        },
        {
          tag: "pre-upstream-2026-11-20",
          commit: "c222",
          createdAt: "2026-11-20T08:00:00+01:00",
          commitsSince: 42,
        },
      ]);
      expect(calls.find((args) => args[0] === "for-each-ref")).toEqual([
        "for-each-ref",
        "--sort=-creatordate",
        `--format=${ROLLBACK_TAG_FORMAT}`,
        "refs/tags/pre-upstream-*",
      ]);
      expect(
        calls.some((args) => ["fetch", "tag", "checkout", "reset"].includes(args[0] ?? "")),
      ).toBe(false);
    }),
  );

  it.effect("reports a detached HEAD, an empty list, a failed listing, and a bad pattern", () =>
    Effect.gen(function* () {
      const detached = make((args) => (args[0] === "rev-parse" ? ok("HEAD\n") : ok("")));
      expect(yield* detached.service.rollbackPoints()).toMatchObject({
        state: "ok",
        currentBranch: null,
        points: [],
      });
      const failed = make((args) =>
        args[0] === "for-each-ref" ? { code: 128, stdout: "", stderr: "fatal: bad" } : ok(""),
      );
      expect(yield* failed.service.rollbackPoints()).toMatchObject({
        state: "check_failed",
        message: "Could not list tags: fatal: bad",
      });
      const spawn = make((args) =>
        args[0] === "for-each-ref" ? new UpstreamGitError({ message: "timed out" }) : ok(""),
      );
      expect((yield* spawn.service.rollbackPoints()).message).toBe("timed out");
      const bad = make(() => ok(""), "--delete");
      expect(yield* bad.service.rollbackPoints()).toMatchObject({
        state: "check_failed",
        points: [],
      });
      expect(bad.calls).toEqual([]);
    }),
  );

  it.effect("reports no source checkout, and caps how many tags it counts", () =>
    Effect.gen(function* () {
      const none = makeUpstreamUpdates({
        git: () => Effect.succeed(ok("")),
        listProjects: Effect.succeed([project("other", "C:/other")]),
        settings: Effect.succeed({
          remoteUrl: "https://github.com/pingdotgg/t3code",
          branch: "main",
          featureCap: 5,
          rollbackTagPattern: "pre-upstream-*",
        }),
      });
      expect(yield* none.rollbackPoints()).toMatchObject({
        state: "no_source_checkout",
        points: [],
      });
      const many = Array.from(
        { length: MAX_ROLLBACK_POINTS + 5 },
        (_, i) => `pre-upstream-${i}${US}2026-12-01T00:00:00Z${US}c${i}${US}`,
      ).join("\n");
      const capped = make((args) =>
        args[0] === "for-each-ref" ? ok(many) : args[0] === "rev-list" ? ok("1\n") : ok("main\n"),
      );
      expect((yield* capped.service.rollbackPoints()).points).toHaveLength(MAX_ROLLBACK_POINTS);
    }),
  );
});
