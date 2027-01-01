import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { browsePath, browseResult, browseWith } from "./GitHubBrowse.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";

const sha = "a".repeat(40);
const request = { repository: "example/app", revision: sha, page: 2, view: "commits" } as const;
describe("GitHub repository browser", () => {
  it("uses only fixed repository reads and pins history to a branch tip", () => {
    assert.equal(browsePath(request), `repos/example/app/commits?sha=${sha}&per_page=30&page=2`);
    for (const repository of [
      "foo/..",
      "foo/.",
      "foo/app?query",
      "https://example.com",
      "foo/bar/extra",
      "foo/%2e%2e",
      "_foo/app",
      "foo_/app",
      "foo_bar_baz/app",
      "foo_b-r/app",
    ]) {
      assert.isNull(browsePath({ ...request, repository }));
    }
    // Company-managed accounts are named `person_company`.
    assert.equal(
      browsePath({ ...request, repository: "jo-doe_acme/my_app", view: "branches" }),
      "repos/jo-doe_acme/my_app/branches?per_page=30&page=2",
    );
    assert.isNull(browsePath({ ...request, revision: "main?unexpected=true" }));
    assert.equal(
      browsePath({ ...request, revision: "feature/abc&xyz" }),
      "repos/example/app/commits?sha=feature%2Fabc%26xyz&per_page=30&page=2",
    );
  });
  it("keeps the author, date, revision and pagination", () => {
    const result = browseResult(
      "commits",
      JSON.stringify([
        {
          sha,
          commit: {
            message: "First line\nmore",
            author: { name: "Pat", date: "2026-12-27T00:00:00Z" },
          },
        },
      ]),
      true,
    );
    assert.deepStrictEqual(result, {
      more: true,
      rows: [
        { name: "First line", sha, kind: "commit", detail: "Pat", date: "2026-12-27T00:00:00Z" },
      ],
    });
  });
  it("links changed files to exact blobs, retaining deleted-file patches", () => {
    const result = browseResult(
      "changes",
      JSON.stringify({
        commit: { message: "change", tree: { sha } },
        files: [
          {
            sha,
            filename: "old.txt",
            status: "removed",
            additions: 0,
            deletions: 1,
            patch: "-gone",
          },
        ],
      }),
      false,
    );
    assert.equal(result.rows[0]?.kind, "tree");
    assert.equal(result.rows[1]?.kind, "removed");
    assert.equal(result.rows[1]?.patch, "-gone");
  });
  it.effect("names the default branch with the branches, and lists them without it", () => {
    const branches = (info: string) =>
      browseWith({
        withRepositoryAccount: (_, effect) => effect,
        rest: ({ path }) =>
          Effect.succeed({
            status: 200,
            body: path.includes("/branches?")
              ? JSON.stringify([{ name: "topic", commit: { sha } }])
              : info,
            headers: {},
            truncated: false,
            invalidUtf8: false,
          }),
      })({ ...request, revision: "", view: "branches" });
    return Effect.gen(function* () {
      const named = yield* branches(JSON.stringify({ default_branch: "trunk" }));
      assert.equal(named.defaultBranch, "trunk");
      const unnamed = yield* branches("{}");
      assert.isUndefined(unnamed.defaultBranch);
      assert.equal(unnamed.rows[0]?.name, "topic");
      assert.isUndefined(unnamed.rows[0]?.date);
    });
  });
  it.effect("lists all branches by their last commit, the default branch first", () =>
    Effect.gen(function* () {
      const after: unknown[] = [];
      const names = Array.from({ length: 150 }, (_, index) => `b${String(index).padStart(3, "0")}`);
      const browse = browseWith({
        withRepositoryAccount: (_, effect) => effect,
        rest: ({ path, body }) => {
          // The list by name is only the stand-in; here it must not be needed.
          if (path !== "graphql") return Effect.die(path);
          const { variables } = body as { variables: { after: string | null } };
          after.push(variables.after);
          const from = variables.after === null ? 0 : 100;
          return Effect.succeed({
            status: 200,
            body: JSON.stringify({
              data: {
                repository: {
                  isPrivate: true,
                  isFork: false,
                  pullRequests: { totalCount: 3 },
                  defaultBranchRef: { name: "b000" },
                  refs: {
                    totalCount: 150,
                    nodes: names.slice(from, from + 100).map((name, index) => ({
                      name,
                      target: {
                        oid: sha,
                        messageHeadline: `Change ${name}`,
                        committedDate: `2026-01-01T00:00:00.${String(from + index).padStart(3, "0")}Z`,
                        author: { name: "Pat" },
                      },
                    })),
                  },
                },
              },
            }),
            headers: {},
            truncated: false,
            invalidUtf8: false,
          });
        },
      });
      const first = yield* browse({ ...request, revision: "", view: "branches", page: 1 });
      assert.deepStrictEqual(after, [null, "MTAw"]);
      assert.deepStrictEqual(
        first.rows.slice(0, 3).map((row) => row.name),
        ["b000", "b149", "b148"],
      );
      assert.equal(first.rows.length, 30);
      assert.equal(first.rows[1]?.message, "Change b149");
      assert.isTrue(first.more);
      assert.deepStrictEqual(first.about, {
        private: true,
        fork: false,
        branches: 150,
        pullRequests: 3,
      });
      const last = yield* browse({ ...request, revision: "", view: "branches", page: 5 });
      assert.equal(last.rows.length, 30);
      assert.isFalse(last.more);
    }),
  );
  it.effect(
    "tells each repository's branches, pull requests and last commit, if GitHub does",
    () => {
      const repositories = (answer: string) =>
        browseWith({
          withRepositoryAccount: (_, effect) => effect,
          rest: ({ path }) =>
            Effect.succeed({
              status: 200,
              body:
                path === "graphql"
                  ? answer
                  : JSON.stringify([
                      {
                        full_name: "example/app",
                        default_branch: "main",
                        pushed_at: "2026-12-27T00:00:00Z",
                        private: true,
                        fork: false,
                      },
                    ]),
              headers: {},
              truncated: false,
              invalidUtf8: false,
            }),
        })({ repository: "", revision: "", view: "repositories", page: 1 });
      return Effect.gen(function* () {
        const known = yield* repositories(
          JSON.stringify({
            data: {
              r0: {
                pullRequests: { totalCount: 2 },
                refs: { totalCount: 7 },
                defaultBranchRef: {
                  target: { oid: sha, messageHeadline: "Fix it", author: { name: "Pat" } },
                },
              },
            },
          }),
        );
        assert.equal(known.rows[0]?.message, "Fix it");
        assert.deepStrictEqual(known.rows[0]?.about, {
          private: true,
          fork: false,
          branches: 7,
          pullRequests: 2,
        });
        const unknown = yield* repositories("{}");
        assert.isUndefined(unknown.rows[0]?.message);
        assert.deepStrictEqual(unknown.rows[0]?.about, { private: true, fork: false });
      });
    },
  );
  it.effect(
    "dates a folder's entries by path, in parts, and keeps what one failed part lacks",
    () =>
      Effect.gen(function* () {
        const names = Array.from({ length: 30 }, (_, index) => `f${index}"){evil}`);
        const asked: Array<{ query: string; variables: Record<string, string> }> = [];
        const folder = (datesAt?: { commit: string; path: string }) =>
          browseWith({
            withRepositoryAccount: (_, effect) => effect,
            rest: ({ path, body }) => {
              const sent = body as (typeof asked)[number];
              if (path === "graphql") asked.push(sent);
              // The second part holds the last five entries; GitHub answers it with an error.
              const failed = path === "graphql" && !("p5" in sent.variables);
              return Effect.succeed({
                status: 200,
                body:
                  path !== "graphql"
                    ? JSON.stringify({
                        truncated: false,
                        tree: names.map((name) => ({ path: name, sha, type: "blob" })),
                      })
                    : failed
                      ? JSON.stringify({ data: null, errors: [{ message: "timeout" }] })
                      : JSON.stringify({
                          data: {
                            repository: {
                              object: {
                                p0: { nodes: [{ committedDate: "2026-12-27T00:00:00Z" }] },
                                p1: { nodes: [] },
                              },
                            },
                          },
                        }),
                headers: {},
                truncated: false,
                invalidUtf8: false,
              });
            },
          })({ ...request, view: "tree", ...(datesAt ? { datesAt } : {}) });
        const dated = yield* folder({ commit: sha, path: "src/lib" });
        assert.equal(dated.rows.length, 30);
        assert.deepStrictEqual(
          dated.rows.flatMap((row) => (row.date ? [[row.name, row.date]] : [])),
          [[names[0], "2026-12-27T00:00:00Z"]],
        );
        assert.equal(asked.length, 2);
        assert.equal(asked[0]?.variables.p0, `src/lib/${names[0]}`);
        assert.equal(asked[0]?.variables.commit, sha);
        assert.isFalse(asked.some(({ query }) => query.includes("evil")));
        asked.length = 0;
        yield* folder();
        yield* folder({ commit: "main", path: "" });
        assert.equal(asked.length, 0);
      }),
  );
  it.effect("says when GitHub does not have the repository, and fails for everything else", () => {
    const refused = (failure: GitHubRequestPolicy.GitHubApiError) =>
      browseWith({
        withRepositoryAccount: (_, effect) => effect,
        rest: () => Effect.fail(failure),
      })({ ...request, revision: "", view: "branches" });
    const context = { host: "github.com", operation: "browse" };
    return Effect.gen(function* () {
      const missing = yield* refused(new GitHubRequestPolicy.GitHubApiNotFoundError(context));
      assert.deepStrictEqual(missing, {
        rows: [],
        more: false,
        notice: "Not found on GitHub, or no access.",
      });
      const failed = yield* Effect.exit(
        refused(new GitHubRequestPolicy.GitHubApiAuthenticationError(context)),
      );
      assert.isTrue(Exit.isFailure(failed));
    });
  });
  it.effect("routes to the repository account, uses GET and suppresses binary content", () => {
    const browse = browseWith({
      withRepositoryAccount: (target, effect) => {
        assert.equal(target.repository, "example/app");
        return effect;
      },
      rest: (input) => {
        assert.equal(input.host, "github.com");
        assert.equal(input.method ?? "GET", "GET");
        assert.equal(input.path, `repos/example/app/git/blobs/${sha}`);
        return Effect.succeed({
          status: 200,
          body: "binary\0",
          headers: {},
          truncated: false,
          invalidUtf8: false,
        });
      },
    });
    return Effect.gen(function* () {
      const result = yield* browse({ ...request, view: "blob" });
      assert.isUndefined(result.text);
      assert.isDefined(result.notice);
    });
  });
});
