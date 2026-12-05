import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ProjectId } from "@t3tools/contracts";

import {
  findRemoteName,
  makeUpstreamUpdates,
  parseAheadBehind,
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
        }),
      });
      expect((yield* service.check()).state).toBe("check_failed");
      expect(calls).toEqual([]);
    }),
  );
});
