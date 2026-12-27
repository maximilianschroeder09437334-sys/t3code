import { T, Var, useGT } from "gt-react";
import { PullRequestGlyph } from "./pullRequestIcons";
import { useAtomValue, useAtomRefresh } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentId, GitHubBrowseInput, GitHubBrowseResult } from "@t3tools/contracts";
import {
  BookMarkedIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState } from "react";
import { isElectron } from "~/env";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { SidebarInset } from "../ui/sidebar";
import { readPullRequestListPreferences } from "./pullRequestListPreferences";

type Step = { title: string; input: GitHubBrowseInput };
type Row = GitHubBrowseResult["rows"][number];
const action =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted disabled:opacity-40";
const control = "min-w-0 rounded-md border bg-background px-2.5 py-1.5 text-sm";

function nextStep(row: Row, repository: string): Step | null {
  const view = (
    {
      repository: "branches",
      branch: "commits",
      commit: "changes",
      tree: "tree",
      blob: "blob",
    } as const
  )[row.kind as "repository" | "branch" | "commit" | "tree" | "blob"];
  if (!view) return null;
  return {
    title: row.kind === "commit" ? row.sha.slice(0, 8) : row.name,
    input: {
      view,
      repository: row.kind === "repository" ? row.name : repository,
      revision: row.sha,
      page: 1,
    },
  };
}

export function GitHubBrowser() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const environmentId = selected ?? primary;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="font-medium">GitHub</h1>
        {environments.length > 1 ? (
          <select
            aria-label={gt`Server`}
            className={control + " no-drag max-w-[32%]"}
            value={environmentId ?? ""}
            onChange={(event) =>
              setSelected(
                environments.find((e) => e.environmentId === event.target.value)?.environmentId ??
                  null,
              )
            }
          >
            {environments.map((e) => (
              <option key={e.environmentId} value={e.environmentId}>
                {e.label}
              </option>
            ))}
          </select>
        ) : null}
        <Link
          to="/pull-requests"
          search={readPullRequestListPreferences()}
          className={action + " ml-auto"}
        >
          <PullRequestGlyph.pullRequest className="size-4" />
          <T>Pull requests</T>
        </Link>
      </WorkspacePageHeader>
      {environmentId ? (
        <RepositoryBrowser key={environmentId} environmentId={environmentId} />
      ) : (
        <p className="p-5">
          <T>Connecting…</T>
        </p>
      )}
    </SidebarInset>
  );
}

function RepositoryBrowser({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const root: Step = {
    title: gt`Repositories`,
    input: { view: "repositories", repository: "", revision: "", page: 1 },
  };
  const [steps, setSteps] = useState<readonly Step[]>([root]);
  const [filter, setFilter] = useState("");
  const projects = useProjects().flatMap((project) => {
    const id = project.repositoryIdentity;
    if (
      project.environmentId !== environmentId ||
      !id ||
      id.provider !== "github" ||
      sourceControlClients.changeRequestHost(id, id.provider) !== "github.com"
    )
      return [];
    const origin = /^github[.]com\/([^/]+\/[^/]+)$/i.exec(id.origin?.canonicalKey ?? "");
    const repository = origin?.[1] ?? sourceControlClients.repositorySelector(id);
    return repository ? [{ name: project.title, repository, id: project.id }] : [];
  });
  const current = steps.at(-1) ?? root;
  const { input } = current;
  const linkedProject = projects.find((p) => p.repository === input.repository);
  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  function go(next: readonly Step[]) {
    setFilter("");
    setSteps(next);
  }
  function page(delta: number) {
    go([...steps.slice(0, -1), { ...current, input: { ...input, page: input.page + delta } }]);
  }
  const data = result._tag === "Success" ? result.value : null;
  const rows = data?.rows.filter((row) =>
    [row.name, row.detail, row.sha].some((v) =>
      v?.toLowerCase().includes(filter.trim().toLowerCase()),
    ),
  );
  return (
    <div key={JSON.stringify(input)} className="min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="wide" className="gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={gt`Jump to project`}
            value={linkedProject?.id ?? (input.repository ? "unlinked" : "")}
            className={control + " max-w-full flex-1"}
            onChange={(event) => {
              const project = projects.find((p) => p.id === event.target.value);
              go(
                project
                  ? [
                      root,
                      {
                        title: project.repository,
                        input: {
                          view: "branches",
                          repository: project.repository,
                          revision: "",
                          page: 1,
                        },
                      },
                    ]
                  : [root],
              );
            }}
          >
            <option value="">
              <T>All repositories</T>
            </option>
            {input.repository && !linkedProject ? (
              <option value="unlinked" disabled>
                {input.repository}
              </option>
            ) : null}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.repository}
              </option>
            ))}
          </select>
          {input.view === "branches" ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                const branch = filter.trim() || "main";
                go([
                  ...steps,
                  {
                    title: branch,
                    input: { ...input, view: "commits", revision: branch, page: 1 },
                  },
                ]);
              }}
            >
              <input
                aria-label={gt`Branch name`}
                className={control + " w-full"}
                placeholder={gt`Branch name`}
                maxLength={1024}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              <button type="submit" className={action + " shrink-0"}>
                {filter.trim() ? gt`Open` : gt`Open main`}
              </button>
            </form>
          ) : input.view !== "blob" ? (
            <input
              type="search"
              className={control + " flex-1"}
              value={filter}
              placeholder={gt`Filter this page`}
              aria-label={gt`Filter this page`}
              onChange={(event) => setFilter(event.target.value)}
            />
          ) : null}
          <button className={action} aria-label={gt`Refresh`} onClick={refresh}>
            <RefreshCwIcon className={result.waiting ? "size-4 animate-spin" : "size-4"} />
          </button>
        </div>
        <nav
          className="flex flex-wrap items-center text-muted-foreground"
          aria-label={gt`Repository path`}
        >
          {steps.map((step, i) => (
            <button
              type="button"
              className={action + " max-w-full last:text-foreground"}
              key={JSON.stringify(step.input)}
              onClick={() => go(steps.slice(0, i + 1))}
            >
              {i > 0 ? <ChevronRightIcon className="size-3 shrink-0" /> : null}
              <span className="truncate">{step.title}</span>
            </button>
          ))}
        </nav>
        {result._tag === "Failure" ? (
          <p role="alert">
            <T>Couldn’t load GitHub. Check your connection and account access, then refresh.</T>
          </p>
        ) : null}
        {result._tag === "Initial" ? (
          <p role="status">
            <T>Loading…</T>
          </p>
        ) : null}
        {data?.notice ? <p>{data.notice}</p> : null}
        {data?.text !== undefined ? (
          <pre className="overflow-x-auto rounded-lg border bg-muted/30 p-4 text-xs leading-5 select-text">
            {data.text}
          </pre>
        ) : null}
        {rows && input.view !== "blob" && (!data?.notice || rows.length > 0) ? (
          <section className="divide-y rounded-lg border">
            <h2 className="px-4 py-2 text-sm font-medium capitalize">
              {input.view === "tree"
                ? gt`Files`
                : input.view === "changes"
                  ? gt`Changed files`
                  : input.view}
            </h2>
            {rows.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {filter ? gt`No matches on this page.` : gt`No entries.`}
              </p>
            ) : null}
            {rows.map((row) => {
              const step = nextStep(row, input.repository);
              const Icon =
                row.kind === "repository"
                  ? BookMarkedIcon
                  : row.kind === "branch"
                    ? GitBranchIcon
                    : row.kind === "commit"
                      ? GitCommitHorizontalIcon
                      : row.kind === "tree"
                        ? FolderIcon
                        : FileIcon;
              return (
                <div key={row.kind + ":" + row.name + ":" + row.sha}>
                  <button
                    disabled={!step}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm enabled:hover:bg-muted/50"
                    onClick={() => step && go([...steps, step])}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 break-words">
                      {row.name}
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        {row.detail ? <span>{row.detail}</span> : null}
                        {row.date ? (
                          <time dateTime={row.date}>
                            {new Date(row.date).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                              hour12: true,
                            })}
                          </time>
                        ) : null}
                        {row.sha ? <code>{row.sha.slice(0, 8)}</code> : null}
                      </span>
                    </span>
                    {step ? (
                      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                    ) : null}
                  </button>
                  {row.patch ? (
                    <details className="px-4 pb-3 text-xs">
                      <summary className="cursor-pointer text-muted-foreground">
                        <T>Show changes</T>
                      </summary>
                      <pre className="mt-2 overflow-auto rounded-md bg-muted/30 p-3 leading-5 select-text">
                        {row.patch}
                      </pre>
                    </details>
                  ) : null}
                </div>
              );
            })}
          </section>
        ) : null}
        {data && (input.page > 1 || data.more) ? (
          <div className="flex items-center justify-between text-sm">
            <button className={action} disabled={input.page === 1} onClick={() => page(-1)}>
              <T>Previous</T>
            </button>
            <T>
              Page <Var>{input.page}</Var>
            </T>
            <button className={action} disabled={!data.more} onClick={() => page(1)}>
              <T>Next</T>
            </button>
          </div>
        ) : null}
      </WorkspacePageContainer>
    </div>
  );
}
