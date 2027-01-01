import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type GitHubBrowseInput,
  type GitHubBrowseResult,
  SourceControlRepositoryError,
} from "@t3tools/contracts/sourceControl";
import { definition } from "../shared/definition.ts";
import { GitHubRest } from "./GitHubRest.ts";

const host = "github.com";
const hash = /^[a-f0-9]{40}$/;
const repository = /^[a-z\d][a-z\d-]*(?:_[a-z\d]+)?\/[a-z\d._-]+$/i;
export function browsePath({ view, repository: repo, revision, page }: GitHubBrowseInput) {
  const paging = `per_page=30&page=${page}`;
  if (view === "repositories") return `user/repos?sort=pushed&${paging}`;
  if (!repository.test(repo) || [".", ".."].includes(repo.split("/")[1] ?? "")) return null;
  const root = `repos/${repo}`;
  if (view === "branches") return `${root}/branches?${paging}`;
  if (view === "commits" && revision && !/[?\s\uD800-\uDFFF]/u.test(revision))
    return `${root}/commits?sha=${encodeURIComponent(revision)}&${paging}`;
  if (!hash.test(revision)) return null;
  switch (view) {
    case "commits":
      return null;
    case "changes":
      return `${root}/commits/${revision}?${paging}`;
    case "blob":
      return `${root}/git/blobs/${revision}`;
    case "tree":
      return `${root}/git/trees/${revision}`;
  }
}
const string = Schema.String;
const sha = Schema.Struct({ sha: string });
const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  body: string,
) => Schema.decodeSync(Schema.fromJsonString(schema))(body);
const decodeRepositoryInfo = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ default_branch: string })),
);
const commit = Schema.Struct({
  sha: string,
  commit: Schema.Struct({
    message: string,
    author: Schema.NullOr(Schema.Struct({ name: string, date: string })),
  }),
});

export function browseResult(
  view: GitHubBrowseInput["view"],
  body: string,
  more: boolean,
): GitHubBrowseResult {
  switch (view) {
    case "repositories":
      return {
        more,
        rows: decode(
          Schema.Array(
            Schema.Struct({
              full_name: string,
              default_branch: string,
              pushed_at: Schema.NullOr(string),
              private: Schema.optional(Schema.Boolean),
              fork: Schema.optional(Schema.Boolean),
            }),
          ),
          body,
        ).map((r) => ({
          name: r.full_name,
          sha: "",
          kind: "repository",
          detail: r.default_branch,
          date: r.pushed_at ?? "",
          about: { private: r.private, fork: r.fork },
        })),
      };
    case "branches":
      return {
        more,
        rows: decode(Schema.Array(Schema.Struct({ name: string, commit: sha })), body).map((r) => ({
          name: r.name,
          sha: r.commit.sha,
          kind: "branch",
        })),
      };
    case "commits":
      return {
        more,
        rows: decode(Schema.Array(commit), body).map((r) => ({
          name: r.commit.message.split("\n")[0] ?? "",
          sha: r.sha,
          kind: "commit",
          date: r.commit.author?.date ?? "",
          detail: r.commit.author?.name ?? "",
        })),
      };
    case "changes": {
      const data = decode(
        Schema.Struct({
          commit: Schema.Struct({
            tree: sha,
            message: string,
            author: Schema.optional(commit.fields.commit.fields.author),
          }),
          files: Schema.Array(
            Schema.Struct({
              sha: string,
              filename: string,
              status: string,
              additions: Schema.Number,
              deletions: Schema.Number,
              patch: Schema.optional(string),
            }),
          ),
        }),
        body,
      );
      return {
        more,
        text: data.commit.message,
        rows: [
          {
            kind: "tree",
            sha: data.commit.tree.sha,
            name: "Browse files at this commit",
            date: data.commit.author?.date,
            detail: data.commit.author?.name,
          },
          ...data.files.map((r) => ({
            kind: r.status === "removed" ? "removed" : "blob",
            name: r.filename,
            sha: r.sha,
            detail: `${r.status}  +${r.additions}  −${r.deletions}`,
            patch: r.patch,
          })),
        ],
      };
    }
    case "tree": {
      const data = decode(
        Schema.Struct({
          truncated: Schema.Boolean,
          tree: Schema.Array(Schema.Struct({ path: string, sha: string, type: string })),
        }),
        body,
      );
      return {
        more: false,
        ...(data.truncated ? { notice: "GitHub returned only part of this directory." } : {}),
        rows: data.tree
          .map((r) => ({
            name: r.path,
            sha: r.sha,
            kind: r.type === "commit" ? "submodule" : r.type,
          }))
          .sort((a, b) => Number(b.kind === "tree") - Number(a.kind === "tree")),
      };
    }
    case "blob":
      return { more: false, rows: [], text: body };
  }
}
const Total = Schema.Struct({ totalCount: Schema.Number });
const LastCommit = Schema.Struct({
  oid: string,
  messageHeadline: Schema.optional(string),
  committedDate: Schema.optional(string),
  author: Schema.optional(Schema.NullOr(Schema.Struct({ name: Schema.NullOr(string) }))),
});
const LAST_COMMIT = "oid ...on Commit{messageHeadline committedDate author{name}}";
const RepositoryFacts = Schema.Record(
  string,
  Schema.NullOr(
    Schema.Struct({
      pullRequests: Total,
      refs: Schema.NullOr(Total),
      defaultBranchRef: Schema.NullOr(Schema.Struct({ target: LastCommit })),
    }),
  ),
);
const decodeRepositoryFacts = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ data: RepositoryFacts })),
);
/** What the list of repositories leaves out, for all of its rows in one request. */
export function repositoryFactsQuery(names: ReadonlyArray<string>) {
  const variables = names.map((_, index) => `$o${index}:String!,$n${index}:String!`).join(",");
  const fields = names.map(
    (_, index) =>
      `r${index}:repository(owner:$o${index},name:$n${index}){pullRequests(states:OPEN){totalCount} refs(refPrefix:"refs/heads/"){totalCount} defaultBranchRef{target{${LAST_COMMIT}}}}`,
  );
  return `query(${variables}){${fields.join(" ")}}`;
}
const decodeBranchPage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({
        repository: Schema.Struct({
          isPrivate: Schema.Boolean,
          isFork: Schema.Boolean,
          pullRequests: Total,
          defaultBranchRef: Schema.NullOr(Schema.Struct({ name: string })),
          refs: Schema.Struct({
            totalCount: Schema.Number,
            nodes: Schema.Array(Schema.Struct({ name: string, target: LastCommit })),
          }),
        }),
      }),
    }),
  ),
);
const BRANCH_PAGE_QUERY = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){isPrivate isFork pullRequests(states:OPEN){totalCount} defaultBranchRef{name} refs(refPrefix:"refs/heads/",first:100,after:$after){totalCount nodes{name target{${LAST_COMMIT}}}}}}`;
const BRANCHES_PER_REQUEST = 100;
const MAX_SORTED_BRANCHES = 2000;
const ROWS_PER_PAGE = 30;
const EntryDates = Schema.Record(
  string,
  Schema.Struct({ nodes: Schema.Array(Schema.Struct({ committedDate: string })) }),
);
const decodeEntryDates = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({ repository: Schema.Struct({ object: EntryDates }) }),
    }),
  ),
);
// GitHub walks the history once per entry, so a large folder is asked for in parts, side by side.
const ENTRIES_PER_REQUEST = 25;
const MAX_DATED_ENTRIES = 500;
/** Asks when each path last changed, up to one commit. Paths travel as variables, never as query text. */
export function entryDatesQuery(paths: ReadonlyArray<string>) {
  const variables = paths.map((_, index) => `,$p${index}:String!`).join("");
  const fields = paths.map(
    (_, index) => `p${index}:history(first:1,path:$p${index}){nodes{committedDate}}`,
  );
  return `query($owner:String!,$name:String!,$commit:GitObjectID!${variables}){repository(owner:$owner,name:$name){object(oid:$commit){...on Commit{${fields.join(" ")}}}}}`;
}
const error = (detail: string) =>
  new SourceControlRepositoryError({ provider: definition.kind, operation: "browse", detail });
export function browseWith(api: Pick<GitHubRest["Service"], "rest" | "withRepositoryAccount">) {
  return Effect.fn("GitHub.browse")(function* (input: GitHubBrowseInput) {
    const path = browsePath(input);
    if (!path) return yield* error("Invalid repository or revision.");
    const request = api.rest({
      host,
      path,
      operation: "browse",
      allowReserve: false,
      ...(input.view === "blob"
        ? { accept: "application/vnd.github.raw+json", maxResponseBytes: 512 * 1024 }
        : {}),
    });
    // The list of branches does not say which one is the default. It still opens without the answer.
    const defaultBranch =
      input.view === "branches"
        ? api
            .rest({
              host,
              path: `repos/${input.repository}`,
              operation: "browse",
              allowReserve: false,
            })
            .pipe(
              Effect.flatMap(({ body }) => decodeRepositoryInfo(body)),
              Effect.map((info) => info.default_branch),
              Effect.orElseSucceed(() => undefined),
            )
        : Effect.undefined;
    const graphql = (query: string, variables: Record<string, unknown>) =>
      api.rest({
        host,
        path: "graphql",
        resource: "graphql",
        method: "POST",
        body: { query, variables },
        operation: "browse",
        allowReserve: false,
        timeout: "10 seconds",
      });
    const repositoryFacts = Effect.fn("GitHub.repositoryFacts")(
      function* (names: ReadonlyArray<string>) {
        const known = names.filter((value) => repository.test(value));
        if (known.length === 0) return new Map<string, never>();
        const variables = Object.fromEntries(
          known.flatMap((value, index) => {
            const [owner, name] = value.split("/");
            return [
              [`o${index}`, owner],
              [`n${index}`, name],
            ];
          }),
        );
        const answer = yield* graphql(repositoryFactsQuery(known), variables);
        const { data } = yield* decodeRepositoryFacts(answer.body);
        return new Map(known.map((value, index) => [value, data[`r${index}`] ?? null] as const));
      },
      Effect.orElseSucceed((): Map<string, (typeof RepositoryFacts.Type)[string]> => new Map()),
    );
    // GitHub lists branches by name and cannot sort them by date, so all of them are read and
    // sorted here. Cursors count rows; if that ever changes, the list by name stands in.
    const newestBranches = Effect.gen(function* () {
      const [owner, name] = input.repository.split("/");
      const readPage = (index: number) =>
        graphql(BRANCH_PAGE_QUERY, {
          owner,
          name,
          after:
            index === 0 ? null : Buffer.from(`${index * BRANCHES_PER_REQUEST}`).toString("base64"),
        }).pipe(
          Effect.flatMap(({ body }) => decodeBranchPage(body)),
          Effect.map(({ data }) => data.repository),
        );
      const first = yield* readPage(0);
      const total = first.refs.totalCount;
      if (total > MAX_SORTED_BRANCHES) return null;
      const rest = yield* Effect.forEach(
        Array.from({ length: Math.ceil(total / BRANCHES_PER_REQUEST) - 1 }, (_, i) => i + 1),
        readPage,
        { concurrency: 6 },
      );
      const defaultBranch = first.defaultBranchRef?.name;
      const branches = new Map(
        [first, ...rest].flatMap((page) => page.refs.nodes.map((node) => [node.name, node])),
      );
      // A branch pushed or deleted between two requests may shift the rest by one.
      if (branches.size < total - 2) return null;
      const date = (node: { readonly target: typeof LastCommit.Type }) =>
        node.target.committedDate ?? "";
      const sorted = [...branches.values()].sort(
        (a, b) =>
          Number(b.name === defaultBranch) - Number(a.name === defaultBranch) ||
          date(b).localeCompare(date(a)),
      );
      const end = input.page * ROWS_PER_PAGE;
      const newest: GitHubBrowseResult = {
        rows: sorted.slice(end - ROWS_PER_PAGE, end).map(({ name: branch, target }) => ({
          name: branch,
          sha: target.oid,
          kind: "branch",
          date: target.committedDate,
          message: target.messageHeadline,
          author: target.author?.name ?? undefined,
        })),
        more: sorted.length > end,
        ...(defaultBranch === undefined ? {} : { defaultBranch }),
        about: {
          private: first.isPrivate,
          fork: first.isFork,
          branches: total,
          pullRequests: first.pullRequests.totalCount,
        },
      };
      return newest;
    }).pipe(Effect.orElseSucceed(() => null));
    // A folder lists only names and hashes. Each part that gets no answer stays without dates.
    const entryDates = Effect.fn("GitHub.entryDates")(
      function* (body: string, { commit, path }: NonNullable<GitHubBrowseInput["datesAt"]>) {
        if (!hash.test(commit)) return [];
        const { rows } = yield* Effect.try({
          try: () => browseResult("tree", body, false),
          catch: () => error("Unexpected GitHub response."),
        });
        const [owner, name] = input.repository.split("/");
        const parts: Array<ReadonlyArray<string>> = [];
        for (let at = 0; at < Math.min(rows.length, MAX_DATED_ENTRIES); at += ENTRIES_PER_REQUEST)
          parts.push(
            rows
              .slice(at, Math.min(at + ENTRIES_PER_REQUEST, MAX_DATED_ENTRIES))
              .map((row) => row.name),
          );
        const dated = yield* Effect.forEach(
          parts,
          (names) =>
            Effect.gen(function* () {
              const paths = names.map((entry) => (path ? `${path}/${entry}` : entry));
              const answer = yield* graphql(entryDatesQuery(paths), {
                owner,
                name,
                commit,
                ...Object.fromEntries(paths.map((value, index) => [`p${index}`, value])),
              });
              const found = (yield* decodeEntryDates(answer.body)).data.repository.object;
              return names.flatMap((entry, index) => {
                const date = found[`p${index}`]?.nodes[0]?.committedDate;
                return date === undefined ? [] : [[entry, date] as const];
              });
            }).pipe(Effect.orElseSucceed(() => [])),
          { concurrency: 6 },
        );
        return dated.flat();
      },
      Effect.orElseSucceed((): Array<readonly [string, string]> => []),
    );
    const list = Effect.gen(function* () {
      const result = yield* request;
      const facts =
        input.view === "repositories"
          ? yield* repositoryFacts(
              yield* Effect.try({
                try: () => browseResult("repositories", result.body, false),
                catch: () => error("Unexpected GitHub response."),
              }).pipe(
                Effect.map(({ rows }) => rows.map((row) => row.name)),
                Effect.orElseSucceed((): ReadonlyArray<string> => []),
              ),
            )
          : new Map<string, never>();
      const entries = new Map(
        input.view === "tree" && input.datesAt ? yield* entryDates(result.body, input.datesAt) : [],
      );
      return { result, facts, entries };
    });
    const read = Effect.all([list, defaultBranch], { concurrency: "unbounded" });
    if (input.view === "branches") {
      const newest = yield* api.withRepositoryAccount(
        { host, repository: input.repository },
        newestBranches,
      );
      if (newest) return newest;
    }
    const answer = yield* (
      input.view === "repositories"
        ? read
        : api.withRepositoryAccount({ host, repository: input.repository }, read)
    ).pipe(
      Effect.catchTags({ GitHubApiNotFoundError: () => Effect.succeed(null) }),
      Effect.mapError(() =>
        error("Could not read GitHub. Check your connection, account access and GitHub limits."),
      ),
    );
    if (!answer) return { rows: [], more: false, notice: "Not found on GitHub, or no access." };
    const [{ result, facts, entries }, branch] = answer;
    if (
      result.truncated ||
      result.invalidUtf8 ||
      (input.view === "blob" && result.body.includes("\0"))
    ) {
      return {
        rows: [],
        more: false,
        notice:
          input.view === "blob"
            ? "Binary file or larger than 512 KB."
            : "This response is too large to display.",
      };
    }
    return yield* Effect.try({
      try: (): GitHubBrowseResult => {
        const listed = browseResult(
          input.view,
          result.body,
          result.headers.link?.includes('rel="next"') ?? false,
        );
        return {
          ...listed,
          rows: listed.rows.map((row) => {
            const date = entries.get(row.name);
            if (date !== undefined) return { ...row, date };
            const known = facts.get(row.name);
            if (!known) return row;
            const last = known.defaultBranchRef?.target;
            return {
              ...row,
              message: last?.messageHeadline,
              author: last?.author?.name ?? undefined,
              about: {
                ...row.about,
                branches: known.refs?.totalCount,
                pullRequests: known.pullRequests.totalCount,
              },
            };
          }),
          ...(branch === undefined ? {} : { defaultBranch: branch }),
        };
      },
      catch: () => error("Unexpected GitHub response."),
    });
  });
}
export const makeBrowseGitHub = Effect.map(GitHubRest, browseWith);
