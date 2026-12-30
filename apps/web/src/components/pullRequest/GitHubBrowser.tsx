import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  filterGitHubRows,
  gitHubChangesStep,
  gitHubDatedInput,
  gitHubDefaultBranch,
  gitHubFileChange,
  gitHubNextStep,
  gitHubPatchOf,
  gitHubProjects,
  gitHubRepositoryName,
  gitHubRepositoryOwner,
  gitHubStepTitle,
  splitGitHubPath,
  type GitHubRow,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BookMarkedIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FileXIcon,
  FolderTreeIcon,
  SearchXIcon,
  ServerIcon,
} from "lucide-react";
import { Fragment, lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { textDirection } from "~/textDirection";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { ReadOnlySourcePreview } from "../files/AttachmentFilePreview";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { MiddleTruncate } from "../ui/middle-truncate";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { GitHubProjectsMenu } from "./GitHubProjectsMenu";
import { GITHUB_FIELD_LABEL, GitHubToolbar } from "./GitHubToolbar";
import { gitHubPlaceSteps, gitHubStepsPlace } from "./gitHubPlace";
import { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import { GhostBar } from "./PullRequestGhosts";
import { PullRequestSearchInput } from "./PullRequestListFilters";
import { readPullRequestListPreferences } from "./pullRequestListPreferences";
import { PULL_REQUEST_PAGE_ROW_CLASS, PULL_REQUEST_ROW_CLASS } from "./PullRequestListRow";
import { PullRequestDiffStat } from "./pullRequestPresentation";
import { PullRequestsUnavailableState } from "./PullRequestsUnavailableState";
import type { PullRequestsSearch } from "./usePullRequestListView";

const GitHubDiff = lazy(() => import("./GitHubDiff"));

type PlaceSearch = (steps: ReadonlyArray<GitHubStep>) => PullRequestsSearch;

const ROW_CLASS = cn(
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_PAGE_ROW_CLASS,
  "gap-3 text-sm hover:bg-accent/60",
);
const STATIC_ROW_CLASS = cn(PULL_REQUEST_ROW_CLASS, "min-w-0 gap-3 px-3 py-2.5 text-sm");
const META_CLASS = "text-xs text-muted-foreground";
const BRANCH_MAX = 1024;
// Every place shares one route, so only the full address tells which link is the current one.
const EXACT_PLACE = { exact: true, includeSearch: true };

export function GitHubBrowser() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/pull-requests" });
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const environmentId =
    environments.find((e) => e.environmentId === search.environmentId)?.environmentId ?? primary;
  const projects = gitHubProjects(useProjects(), environmentId ?? ("" as EnvironmentId));
  const project = projects.find(
    (p) => p.repository.toLowerCase() === search.repository?.toLowerCase(),
  );
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="relative bg-background">
        <h1 className="shrink-0 px-2 py-1 text-sm font-medium">GitHub</h1>
        <Link
          to="/pull-requests"
          activeOptions={EXACT_PLACE}
          search={{
            ...readPullRequestListPreferences(),
            // Inside a repository, its own pull requests are the ones to look at.
            ...(project && environmentId ? { projectId: project.id, environmentId } : {}),
          }}
          className="-ml-2 shrink-0 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <T>Pull requests</T>
        </Link>
      </WorkspacePageHeader>
      {environmentId ? (
        <RepositoryBrowser
          key={environmentId}
          environmentId={environmentId}
          projects={projects}
          serverOptions={environments.map((e) => ({
            value: e.environmentId,
            label: e.label,
            Icon: ServerIcon,
          }))}
        />
      ) : (
        <p role="status" className="px-6 pt-6 text-sm text-muted-foreground">
          {gt`Connecting…`}
        </p>
      )}
    </SidebarInset>
  );
}

function RepositoryBrowser({
  environmentId,
  projects,
  serverOptions,
}: {
  environmentId: EnvironmentId;
  projects: ReturnType<typeof gitHubProjects>;
  serverOptions: ReadonlyArray<{
    value: EnvironmentId;
    label: string;
    Icon: typeof ServerIcon;
  }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/pull-requests" });
  const steps = gitHubPlaceSteps(search);
  const current = steps.at(-1)!;
  const { input } = current;
  const { view } = input;
  const place = JSON.stringify(input);
  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refreshListing = useAtomRefresh(atom);
  // A folder shows its names at once; the same list with dates takes GitHub a few seconds longer.
  const datedInput = gitHubDatedInput(steps);
  const datedAtom = sourceControlEnvironment.gitHubBrowse({ environmentId, input: datedInput });
  const dated = useAtomValue(datedAtom);
  const refreshDated = useAtomRefresh(datedAtom);
  const refresh = () => {
    refreshListing();
    if (datedInput !== input) refreshDated();
  };
  const listing = result._tag === "Success" ? result.value : null;
  const data = view === "tree" && dated._tag === "Success" ? dated.value : listing;
  const loaded = data !== null;

  // The filter belongs to one place, so going somewhere else starts without it.
  const [typed, setTyped] = useState({ place, text: "" });
  const filter = typed.place === place ? typed.text : "";

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollTops = useRef(new Map<string, number>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the scroll container's DOM position back where this place was left
  useLayoutEffect(() => {
    // The short loading list cannot hold the position, so it waits for the rows.
    if (scrollRef.current)
      scrollRef.current.scrollTop = loaded ? (scrollTops.current.get(place) ?? 0) : 0;
  }, [place, loaded, scrollRef, scrollTops]);

  const placeSearch: PlaceSearch = (next) => ({
    browse: true,
    involvement: "all",
    state: "open",
    ...(search.environmentId ? { environmentId: search.environmentId } : {}),
    ...gitHubStepsPlace(next),
  });
  const pageSearch = (page: number) =>
    placeSearch([...steps.slice(0, -1), { ...current, input: { ...input, page } }]);
  const openBranch = (branch: string) =>
    void navigate({
      to: "/pull-requests",
      search: placeSearch([
        ...steps,
        { title: branch, input: { ...input, view: "commits", revision: branch, page: 1 } },
      ]),
    });

  const tree = view === "changes" ? data?.rows.find((row) => row.kind === "tree") : undefined;
  const listed = data ? data.rows.filter((row) => row !== tree) : [];
  const rows = filterGitHubRows(listed, filter);
  const changes = gitHubChangesStep(steps);
  const onBranches = view === "branches";
  const typedBranch = filter.trim();
  const branch = typedBranch || (onBranches ? gitHubDefaultBranch(data) : undefined);

  const path = steps.length > 1 ? <GitHubPath steps={steps} placeSearch={placeSearch} /> : null;
  const fieldLabel = view === "blob" ? "" : m(GITHUB_FIELD_LABEL[view]);
  const searchField = (
    <PullRequestSearchInput
      key={place}
      value={filter}
      label={fieldLabel}
      placeholder={fieldLabel}
      onChange={(text) => setTyped({ place, text: text.slice(0, BRANCH_MAX) })}
      onSubmit={() => {}}
    />
  );
  const field =
    view === "blob" ? null : onBranches ? (
      <form
        className="flex min-w-0 items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (branch) openBranch(branch);
        }}
      >
        {searchField}
        <Button type="submit" variant="outline" disabled={!branch} className="max-w-1/2 min-w-0">
          <span className="truncate">
            {typedBranch || !branch ? gt`Open` : gt`Open ${{ branch }}`}
          </span>
        </Button>
      </form>
    ) : (
      searchField
    );
  const toolbar = (
    <GitHubToolbar field={field} path={path}>
      {tree ? (
        <Button
          variant="outline"
          render={
            <Link
              to="/pull-requests"
              activeOptions={EXACT_PLACE}
              search={placeSearch([
                ...steps,
                { title: "", input: { ...input, view: "tree", revision: tree.sha, page: 1 } },
              ])}
            />
          }
        >
          <FolderTreeIcon aria-hidden />
          <T>Browse files</T>
        </Button>
      ) : null}
      <GitHubProjectsMenu
        projects={projects}
        repository={input.repository}
        onSelect={(repository) =>
          void navigate({
            to: "/pull-requests",
            search: placeSearch(gitHubPlaceSteps(repository ? { repository } : {})),
          })
        }
      />
      {serverOptions.length > 1 ? (
        <PullRequestCompactFilterMenu
          label={gt`Server`}
          outlined
          value={environmentId}
          options={serverOptions}
          onChange={(next) =>
            void navigate({
              to: "/pull-requests",
              search: { browse: true, involvement: "all", state: "open", environmentId: next },
            })
          }
        />
      ) : null}
      <Button
        size="icon"
        variant="outline"
        aria-label={gt`Refresh`}
        onClick={refresh}
        disabled={result.waiting}
      >
        <RefreshIcon size="md" refreshing={result.waiting} />
      </Button>
    </GitHubToolbar>
  );

  // A binary or very large file has a notice instead of its text.
  const wholeFile =
    data?.text !== undefined ? (
      <ReadOnlySourcePreview name={current.title} text={data.text} />
    ) : (
      <GitHubEmpty Icon={FileXIcon}>{data?.notice}</GitHubEmpty>
    );
  const body =
    result._tag === "Failure" ? (
      <PullRequestsUnavailableState
        icon={<BookMarkedIcon />}
        title={gt`Couldn’t load GitHub`}
        error={gt`Check your connection and account access, then refresh.`}
        onRetry={refresh}
        refreshing={result.waiting}
      />
    ) : !data ? (
      <GitHubGhostRows />
    ) : view === "blob" && (changes || data.text !== undefined) ? (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border/60">
        {changes ? (
          <ChangedFile
            key={place}
            environmentId={environmentId}
            changes={changes}
            file={current}
            whole={wholeFile}
          />
        ) : (
          wholeFile
        )}
      </div>
    ) : (
      <>
        {data.notice ? (
          rows.length > 0 ? (
            <p className={cn("px-3", META_CLASS)}>{data.notice}</p>
          ) : (
            <GitHubEmpty Icon={FileXIcon}>{data.notice}</GitHubEmpty>
          )
        ) : null}
        {view === "changes" && data.text ? (
          <CommitMessage text={data.text} author={tree?.detail} date={tree?.date} />
        ) : null}
        {rows.length > 0 ? (
          <GitHubRows rows={rows} listed={listed} steps={steps} placeSearch={placeSearch} />
        ) : data.notice ? null : filter ? (
          <GitHubEmpty>{gt`No matches on this page.`}</GitHubEmpty>
        ) : (
          <GitHubEmpty>{gt`No entries.`}</GitHubEmpty>
        )}
        {input.page > 1 || data.more ? (
          <div className="flex items-center justify-center gap-3">
            <PageButton search={input.page > 1 ? pageSearch(input.page - 1) : null}>
              <T>Previous</T>
            </PageButton>
            <span className={cn("tabular-nums", META_CLASS)}>
              <T>
                Page <Var>{input.page}</Var>
              </T>
            </span>
            <PageButton search={data.more ? pageSearch(input.page + 1) : null}>
              <T>Next</T>
            </PageButton>
          </div>
        ) : null}
      </>
    );

  if (view === "blob") {
    return (
      <div className="scrollbar-gutter-both @container/github flex min-h-0 flex-1 flex-col overflow-hidden">
        <WorkspacePageContainer width="expanded" className="min-h-0 flex-1 gap-4 pb-6">
          {toolbar}
          {body}
        </WorkspacePageContainer>
      </div>
    );
  }
  return (
    <div
      ref={scrollRef}
      onScroll={(event) => {
        if (loaded) scrollTops.current.set(place, event.currentTarget.scrollTop);
      }}
      className="topbar-scroll-fade scrollbar-gutter-both @container/github min-h-0 flex-1 overflow-y-auto"
    >
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        {toolbar}
        {body}
      </WorkspacePageContainer>
    </div>
  );
}

function GitHubPath({
  steps,
  placeSearch,
}: {
  steps: ReadonlyArray<GitHubStep>;
  placeSearch: PlaceSearch;
}) {
  const gt = useGT();
  const titleOf = (step: GitHubStep) =>
    gitHubStepTitle(step, { repositories: gt`Repositories`, files: gt`Files` });
  // A narrow page keeps the last three levels on one line; the menu leads to the older ones.
  // A file keeps two, so its own name stays readable.
  const older = steps.slice(0, steps.at(-1)?.input.view === "blob" ? -2 : -3);
  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Repository path`} className="overflow-hidden px-3">
      {older.length > 0 ? (
        <WorkspaceBreadcrumbItem className="@2xl/github:hidden">
          <Menu>
            <MenuTrigger
              aria-label={gt`Show full path`}
              render={<Button size="icon-sm" variant="ghost-muted" />}
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start" finalFocus={(closeType) => closeType === "keyboard"}>
              {older.map((step, index) => (
                <MenuItem
                  key={JSON.stringify(step.input)}
                  render={
                    <Link
                      to="/pull-requests"
                      activeOptions={EXACT_PLACE}
                      search={placeSearch(steps.slice(0, index + 1))}
                    />
                  }
                >
                  <MenuItemLabel>{titleOf(step)}</MenuItemLabel>
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </WorkspaceBreadcrumbItem>
      ) : null}
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        const far = index < older.length ? "hidden @2xl/github:flex" : undefined;
        return (
          <Fragment key={JSON.stringify(step.input)}>
            <WorkspaceBreadcrumbItem
              current={last}
              className={cn(last ? "shrink" : "max-w-1/3 @2xl/github:shrink", far)}
            >
              {last ? (
                <MiddleTruncate value={titleOf(step)} title={step.title || titleOf(step)} />
              ) : (
                <Link
                  to="/pull-requests"
                  activeOptions={EXACT_PLACE}
                  search={placeSearch(steps.slice(0, index + 1))}
                  className="flex min-w-0 hover:text-foreground"
                >
                  <MiddleTruncate value={titleOf(step)} />
                </Link>
              )}
            </WorkspaceBreadcrumbItem>
            {last ? null : <WorkspaceBreadcrumbSeparator {...(far ? { className: far } : {})} />}
          </Fragment>
        );
      })}
    </WorkspaceBreadcrumb>
  );
}

/** A file opened from a commit: only what the commit changed in it, or all of it. */
function ChangedFile({
  environmentId,
  changes,
  file,
  whole,
}: {
  environmentId: EnvironmentId;
  changes: GitHubStep;
  file: GitHubStep;
  whole: ReactNode;
}) {
  const gt = useGT();
  const [mode, setMode] = useState("changes");
  const result = useAtomValue(
    sourceControlEnvironment.gitHubBrowse({ environmentId, input: changes.input }),
  );
  const patch = gitHubPatchOf(result._tag === "Success" ? result.value : null, file);
  if (!patch) return result._tag === "Initial" ? <DiffGhost /> : whole;
  return (
    <>
      <div className="flex border-b border-border/60 p-1.5">
        <ToggleGroup
          aria-label={gt`View`}
          value={[mode]}
          onValueChange={([next]) => {
            if (next) setMode(next);
          }}
        >
          <Toggle value="changes">
            <T>Changes</T>
          </Toggle>
          <Toggle value="file">
            <T>Whole file</T>
          </Toggle>
        </ToggleGroup>
      </div>
      {mode === "changes" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={<DiffGhost />}>
            <GitHubDiff path={file.title} patch={patch} />
          </Suspense>
        </div>
      ) : (
        whole
      )}
    </>
  );
}

function DiffGhost() {
  return (
    <div className="flex flex-col gap-2 p-3">
      <GhostBar className="w-2/5" />
      <GhostBar className="w-3/5" />
    </div>
  );
}

function GitHubRows({
  rows,
  listed,
  steps,
  placeSearch,
}: {
  rows: ReadonlyArray<GitHubRow>;
  /** Every row of the page, so filtering never adds or drops a column. */
  listed: ReadonlyArray<GitHubRow>;
  steps: ReadonlyArray<GitHubStep>;
  placeSearch: PlaceSearch;
}) {
  const several = (values: ReadonlyArray<string>) => new Set(values).size > 1;
  const showOwner = several(
    listed.flatMap((row) => (row.kind === "repository" ? [gitHubRepositoryOwner(row.name)] : [])),
  );
  const showAuthor = several(
    listed.flatMap((row) => (row.kind === "commit" ? [row.detail ?? ""] : [])),
  );
  const { view, repository } = steps.at(-1)!.input;
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((row) => {
        const step = gitHubNextStep(row, repository);
        const search = step ? placeSearch([...steps, step]) : null;
        return (
          <li key={`${row.kind}:${row.name}:${row.sha}`} className="flex min-w-0 flex-col">
            {view === "changes" ? (
              <ChangedFileRow row={row} search={search} open={listed.length === 1} />
            ) : (
              <PlaceRow search={search}>
                {row.kind === "repository" ? (
                  <RepositoryCells row={row} showOwner={showOwner} />
                ) : row.kind === "branch" ? (
                  <BranchCells row={row} />
                ) : row.kind === "commit" ? (
                  <CommitCells row={row} showAuthor={showAuthor} />
                ) : (
                  <EntryCells row={row} />
                )}
              </PlaceRow>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PlaceRow({
  search,
  children,
}: {
  search: PullRequestsSearch | null;
  children: ReactNode;
}) {
  return search ? (
    <Link to="/pull-requests" activeOptions={EXACT_PLACE} search={search} className={ROW_CLASS}>
      {children}
    </Link>
  ) : (
    <div className={STATIC_ROW_CLASS}>{children}</div>
  );
}

function RepositoryCells({ row, showOwner }: { row: GitHubRow; showOwner: boolean }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">
        {showOwner ? (
          <span className="text-muted-foreground">{gitHubRepositoryOwner(row.name)}/</span>
        ) : null}
        {gitHubRepositoryName(row.name)}
      </span>
      {row.detail && row.detail !== "main" ? (
        <span className={cn("max-w-2/5 truncate", META_CLASS)}>{row.detail}</span>
      ) : null}
      <RowTime date={row.date} />
    </>
  );
}

/** On a narrow page the name gets the whole width: long names often differ only at the end. */
function BranchCells({ row }: { row: GitHubRow }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="line-clamp-3 min-w-0 basis-full wrap-anywhere @2xl/github:hidden">
        {row.name}
      </span>
      <MiddleTruncate value={row.name} className="hidden flex-1 @2xl/github:inline-flex" />
      <span className="flex min-w-0 basis-full items-center gap-3 @2xl/github:basis-auto">
        <Sha value={row.sha} />
        <RowTime date={row.date} className="ml-auto" />
      </span>
    </span>
  );
}

function CommitCells({ row, showAuthor }: { row: GitHubRow; showAuthor: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <span
        dir={textDirection(row.name)}
        className="line-clamp-2 min-w-0 basis-full wrap-anywhere @2xl/github:line-clamp-1 @2xl/github:flex-1 @2xl/github:basis-0"
      >
        {row.name}
      </span>
      <span className="flex min-w-0 basis-full items-center gap-3 @2xl/github:basis-auto">
        {showAuthor ? (
          <span className={cn("min-w-0 truncate @2xl/github:w-36", META_CLASS)}>{row.detail}</span>
        ) : null}
        <Sha value={row.sha} />
        <RowTime date={row.date} author={row.detail} className="ml-auto" />
      </span>
    </span>
  );
}

function EntryCells({ row }: { row: GitHubRow }) {
  const theme = useRenderedAppearance();
  const folder = row.kind !== "blob";
  return (
    <>
      <PierreEntryIcon
        pathValue={row.name}
        kind={folder ? "directory" : "file"}
        theme={theme}
        className="shrink-0"
      />
      <MiddleTruncate value={row.name} className="flex-1" />
      {row.kind === "submodule" ? <Sha value={row.sha} /> : null}
      <RowTime date={row.date} />
    </>
  );
}

const FILE_STATUS: Record<string, string> = {
  added: msg("Added"),
  removed: msg("Removed"),
  renamed: msg("Renamed"),
  copied: msg("Copied"),
};

function ChangedFileRow({
  row,
  search,
  open,
}: {
  row: GitHubRow;
  search: PullRequestsSearch | null;
  open: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const theme = useRenderedAppearance();
  const { folder, name } = splitGitHubPath(row.name);
  const change = gitHubFileChange(row);
  const status = change && FILE_STATUS[change.status];
  const cells = (
    <>
      <PierreEntryIcon
        pathValue={row.name}
        kind="file"
        theme={theme}
        className="mt-0.5 shrink-0 self-start"
      />
      <SharedTooltipTrigger
        render={
          <span className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 @2xl/github:flex-row @2xl/github:items-baseline" />
        }
        label={row.name}
        disabled={!folder}
      >
        <MiddleTruncate value={name} showTitle={false} className="shrink-0" />
        {status || folder ? (
          <span className={cn("flex min-w-0 gap-3", META_CLASS)}>
            {status ? <span className="shrink-0">{m(status)}</span> : null}
            {folder ? <MiddleTruncate value={folder} showTitle={false} /> : null}
          </span>
        ) : null}
      </SharedTooltipTrigger>
      {change ? (
        <PullRequestDiffStat
          additions={change.additions}
          deletions={change.deletions}
          className="shrink-0 justify-end font-mono text-xs"
        />
      ) : null}
    </>
  );
  if (!row.patch) {
    return (
      <PlaceRow search={search}>
        {cells}
        {/* Nothing folds open here: the arrow says that the row opens the file. As wide as the
            arrow and button of the other rows, so the counts line up. */}
        <span aria-hidden className="flex w-11 shrink-0 justify-end pr-0.5 sm:w-10 sm:pr-px">
          {search ? (
            <ArrowUpRightIcon className="size-4 text-muted-foreground sm:size-3.5" />
          ) : null}
        </span>
      </PlaceRow>
    );
  }
  return (
    <Collapsible defaultOpen={open}>
      <div className="flex items-center rounded-md pr-2 hover:bg-accent/60">
        <CollapsibleTrigger
          className="group/file"
          render={
            <button
              type="button"
              className={cn(
                PULL_REQUEST_ROW_CLASS,
                PULL_REQUEST_PAGE_ROW_CLASS,
                "gap-3 pr-1 text-sm",
              )}
            />
          }
        >
          {cells}
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open/file:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        {search ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open file`}
                render={<Link to="/pull-requests" activeOptions={EXACT_PLACE} search={search} />}
              />
            }
            label={gt`Open file`}
          >
            <ArrowUpRightIcon aria-hidden />
          </SharedTooltipTrigger>
        ) : (
          <span aria-hidden className="w-7 shrink-0 sm:w-6" />
        )}
      </div>
      <CollapsiblePanel>
        <div className="mt-1 mb-3 overflow-hidden rounded-lg border border-border/60">
          <Suspense fallback={<DiffGhost />}>
            <GitHubDiff path={row.name} patch={row.patch} />
          </Suspense>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function CommitMessage({
  text,
  author,
  date,
}: {
  text: string;
  author: string | undefined;
  date: string | undefined;
}) {
  const [subject = "", ...rest] = text.split("\n");
  const details = rest.join("\n").trim();
  return (
    <div className="flex flex-col gap-1 px-3 text-sm wrap-anywhere select-text">
      <p dir={textDirection(subject)} className="font-medium">
        {subject}
      </p>
      {date ? (
        <div className={cn("flex min-w-0 gap-3", META_CLASS)}>
          {author ? <span className="min-w-0 truncate">{author}</span> : null}
          <RowTime date={date} className="w-auto" />
        </div>
      ) : null}
      {details ? <p className="whitespace-pre-wrap text-muted-foreground">{details}</p> : null}
    </div>
  );
}

function Sha({ value }: { value: string }) {
  return <code className={cn("shrink-0 font-mono", META_CLASS)}>{value.slice(0, 8)}</code>;
}

/** Short in the row; the full date, and who wrote it, stay in the tooltip. */
function RowTime({
  date,
  author,
  className,
}: {
  date: string | undefined;
  author?: string | undefined;
  className?: string;
}) {
  if (!date) return null;
  const full = formatDateTimeTimestamp(date, "12-hour");
  return (
    <SharedTooltipTrigger
      render={
        <time
          dateTime={date}
          className={cn(
            "w-20 shrink-0 text-right whitespace-nowrap tabular-nums",
            META_CLASS,
            className,
          )}
        />
      }
      label={author ? `${author}, ${full}` : full}
    >
      <RelativeTime timestamp={date} />
    </SharedTooltipTrigger>
  );
}

function PageButton({
  search,
  children,
}: {
  search: PullRequestsSearch | null;
  children: ReactNode;
}) {
  return search ? (
    <Button
      size="sm"
      variant="outline"
      render={<Link to="/pull-requests" activeOptions={EXACT_PLACE} search={search} />}
    >
      {children}
    </Button>
  ) : (
    <Button size="sm" variant="outline" disabled>
      {children}
    </Button>
  );
}

function GitHubEmpty({
  Icon = SearchXIcon,
  children,
}: {
  Icon?: typeof SearchXIcon;
  children: ReactNode;
}) {
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <Icon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{children}</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}

const GHOST_WIDTHS = ["w-2/5", "w-1/2", "w-1/3", "w-3/5", "w-1/4", "w-2/3", "w-1/5"];

function GitHubGhostRows() {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading…`}
      className="flex flex-col gap-0.5 motion-safe:animate-skeleton"
    >
      {GHOST_WIDTHS.map((width) => (
        <div key={width} className="flex h-10 items-center gap-3 px-3">
          <span className="min-w-0 flex-1">
            <GhostBar className={cn("h-4", width)} />
          </span>
          <GhostBar className="w-12" />
        </div>
      ))}
    </div>
  );
}
