import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useAtomValue, useAtomRefresh } from "@effect/atom-react";
import { File, FileDiff } from "@pierre/diffs/react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  gitHubProjects,
  filterGitHubRows,
  type GitHubRow,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId, GitHubBrowseInput } from "@t3tools/contracts";
import { T, Var, useGT, useMessages, part, plural } from "gt-react";
import {
  ArrowLeftIcon,
  BookMarkedIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileIcon,
  FileCodeIcon,
  FolderIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  LayersIcon,
  Plug2Icon,
  SearchIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { isElectron } from "~/env";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { getRenderablePatch, useDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { cn } from "~/lib/utils";
import type { GitHubPlace } from "~/routes/_chat.pull-requests";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { RelativeTime } from "../RelativeTime";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Empty, EmptyHeader, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuSearchInput,
  MenuItem,
  MenuItemLabel,
  MenuItemDetail,
  MenuSeparator,
} from "../ui/menu";
import { MiddleTruncate } from "../ui/middle-truncate";
import { RefreshIcon } from "../ui/refresh-icon";
import { Separator } from "../ui/separator";
import { SidebarInset } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Skeleton } from "../ui/skeleton";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { readPullRequestListPreferences } from "./pullRequestListPreferences";
import { PULL_REQUEST_PAGE_ROW_CLASS, PULL_REQUEST_ROW_CLASS } from "./PullRequestListRow";
import { PullRequestDiffStat } from "./pullRequestPresentation";

type Go = (place: GitHubPlace) => void;
const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);
const rowClass = cn(
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_PAGE_ROW_CLASS,
  "text-sm hover:bg-muted/50",
);

function browseInput({
  repository = "",
  branch,
  commit,
  folders,
  blob,
  page = 1,
}: GitHubPlace): GitHubBrowseInput {
  const folder = folders?.at(-1);
  return {
    repository,
    page,
    view: blob
      ? "blob"
      : folder
        ? "tree"
        : commit
          ? "changes"
          : branch
            ? "commits"
            : repository
              ? "branches"
              : "repositories",
    revision: blob?.sha ?? folder?.sha ?? commit ?? branch ?? "",
  };
}

export function GitHubBrowser() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const search = useSearch({ from: "/_chat/pull-requests" });
  const navigate = useNavigate({ from: "/pull-requests" });
  const environmentId = search.environmentId ?? primary;
  const server = environments.find((e) => e.environmentId === environmentId);
  const allProjects = useProjects();
  const projects = environmentId ? gitHubProjects(allProjects, environmentId) : [];
  const linked = projects.find(
    (p) => p.repository.toLowerCase() === search.repository?.toLowerCase(),
  );
  const go = (place: GitHubPlace, serverId = environmentId, filter?: string, replace = false) => {
    void navigate({
      search: {
        browse: true,
        involvement: "all",
        state: "open",
        environmentId: serverId ?? undefined,
        ...place,
        q: filter || undefined,
      },
      replace,
    });
  };
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="px-2 text-sm font-medium">GitHub</h1>
        <Link
          to="/pull-requests"
          search={
            linked && environmentId
              ? {
                  involvement: "all",
                  state: "open",
                  repository: linked.repository,
                  projectId: linked.id,
                  environmentId,
                }
              : readPullRequestListPreferences()
          }
          className="shrink-0 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <T>Pull requests</T>
        </Link>
        {environments.length > 1 || (search.environmentId && !server) ? (
          <div className="ml-auto min-w-0">
            <Menu>
              <MenuTrigger aria-label={gt`Server`} render={<Button variant="outline" size="sm" />}>
                <Plug2Icon />
                <span className="max-w-20 truncate sm:max-w-48">{server?.label ?? gt`Server`}</span>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {environments.map((e) => (
                  <MenuItem key={e.environmentId} onClick={() => go({}, e.environmentId)}>
                    <MenuItemLabel>{e.label}</MenuItemLabel>
                    {server === e ? (
                      <MenuItemDetail>
                        <T>Current</T>
                      </MenuItemDetail>
                    ) : null}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          </div>
        ) : null}
      </WorkspacePageHeader>
      {environmentId && server ? (
        <RepositoryBrowser
          key={environmentId}
          environmentId={environmentId}
          projects={projects}
          place={search}
          go={go}
          filter={search.q ?? ""}
          setFilter={(q) => go(search, environmentId, q, true)}
        />
      ) : (
        <p className="p-5">
          <T>Connecting…</T>
        </p>
      )}
    </SidebarInset>
  );
}

function ProjectMenu({ projects, go }: { projects: ReturnType<typeof gitHubProjects>; go: Go }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const owners = new Set(projects.map((p) => p.repository.split("/")[0]?.toLowerCase()));
  const matches = projects.filter((p) =>
    [p.repository, ...p.names].some((name) =>
      name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu
        onOpenChange={(open) => {
          if (!open) setQuery("");
        }}
      >
        <MenuTrigger render={<Button variant="outline" />}>
          <LayersIcon />
          <T>Projects</T>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end" className="w-72">
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            value={query}
            aria-label={gt`Find a project or repository`}
            placeholder={gt`Find a project or repository`}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <MenuPrimitive.List>
            {matches.map(({ repository, names }) => (
              <MenuItem
                key={repository}
                onClick={() => go({ repository })}
                aria-description={[repository, ...names].join(", ")}
              >
                <MenuItemLabel>
                  {owners.size > 1 ? repository : shortName(repository)}
                </MenuItemLabel>
                <MenuItemDetail>{gt`${plural({ count: names.length }, { one: part`${{ count: names.length }} project`, other: part`${{ count: names.length }} projects` })}`}</MenuItemDetail>
              </MenuItem>
            ))}
            {!matches.length ? (
              <MenuItem disabled>
                <T>No matches</T>
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem onClick={() => go({})}>
              <BookMarkedIcon />
              <T>All repositories</T>
            </MenuItem>
          </MenuPrimitive.List>
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}

function RepositoryPath({ place, go }: { place: GitHubPlace; go: Go }) {
  const gt = useGT();
  const { repository, branch, commit, folders, blob } = place;
  if (!repository) return null;
  const crumbs: { label: string; target: GitHubPlace }[] = [
    { label: gt`Repositories`, target: {} },
    { label: shortName(repository), target: { repository } },
  ];
  if (branch) crumbs.push({ label: branch, target: { repository, branch } });
  if (commit) crumbs.push({ label: commit.slice(0, 8), target: { repository, branch, commit } });
  folders?.forEach((folder, i) =>
    crumbs.push({
      label: folder.name || gt`Files`,
      target: { repository, branch, commit, folders: folders.slice(0, i + 1) },
    }),
  );
  if (blob) crumbs.push({ label: shortName(blob.name), target: place });
  const parent = crumbs.at(-2);
  const current = crumbs.at(-1);
  if (!parent || !current) return null;
  const ancestors = crumbs.slice(0, -1);
  const deep = ancestors.length > 5;
  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Repository path`}>
      <WorkspaceBreadcrumbItem>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Back to ${{ name: parent.label }}`}
          onClick={() => go(parent.target)}
        >
          <ArrowLeftIcon />
        </Button>
      </WorkspaceBreadcrumbItem>
      {ancestors.length > 2 ? (
        <WorkspaceBreadcrumbItem className={deep ? "" : "@lg/github:hidden"}>
          <Menu>
            <MenuTrigger
              aria-label={gt`Show full path`}
              render={<Button size="icon-sm" variant="ghost-muted" />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {ancestors.slice(0, -1).map(({ label, target }) => (
                <MenuItem key={JSON.stringify(target)} onClick={() => go(target)}>
                  <MenuItemLabel>{label}</MenuItemLabel>
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </WorkspaceBreadcrumbItem>
      ) : null}
      {(deep ? [parent] : ancestors).map(({ label, target }) => {
        const hidden =
          ancestors.length > 2 && target !== parent.target ? "@max-lg/github:hidden" : "";
        return (
          <Fragment key={JSON.stringify(target)}>
            <WorkspaceBreadcrumbItem className={cn("max-w-1/3 shrink", hidden)}>
              <button
                type="button"
                className="min-w-0 cursor-pointer truncate hover:text-foreground"
                onClick={() => go(target)}
              >
                {label}
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator className={hidden} />
          </Fragment>
        );
      })}
      <WorkspaceBreadcrumbItem current>
        <MiddleTruncate value={current.label} showTitle={false} />
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}

function RepositoryBrowser({
  environmentId,
  projects,
  place,
  go,
  filter,
  setFilter,
}: {
  environmentId: EnvironmentId;
  projects: ReturnType<typeof gitHubProjects>;
  place: GitHubPlace;
  go: Go;
  filter: string;
  setFilter: (filter: string) => void;
}) {
  const gt = useGT();
  const input = browseInput(place);
  const { repository, branch, commit, folders, blob } = place;
  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const data = result._tag === "Success" ? result.value : null;
  const branches = input.view === "branches";
  const changes = input.view === "changes";
  const tree = changes ? data?.rows.find((row) => row.kind === "tree") : undefined;
  const list = data?.rows.filter((row) => row !== tree) ?? [];
  const rows = filterGitHubRows(list, filter);
  const owner = input.view === "repositories" ? list[0]?.name.split("/")[0] : undefined;
  const sharedOwner =
    owner && list.every((row) => row.name.startsWith(owner + "/")) ? owner : undefined;
  const author = input.view === "commits" ? list[0]?.detail : undefined;
  const sharedAuthor = author && list.every((row) => row.detail === author) ? author : undefined;
  const placeholder = branches
    ? gt`Branch name`
    : changes || folders
      ? gt`Filter files`
      : branch
        ? gt`Filter commits`
        : gt`Filter repositories`;
  const open = (row: GitHubRow) => {
    const object = { name: row.name, sha: row.sha };
    switch (row.kind) {
      case "repository":
        go({ repository: row.name });
        break;
      case "branch":
        go({ repository, branch: row.name });
        break;
      case "commit":
        go({ repository, branch, commit: row.sha });
        break;
      case "tree":
        go({
          repository,
          branch,
          commit,
          folders: [...(folders ?? []), { ...object, name: changes ? "" : row.name }],
        });
        break;
      case "blob":
        go({ repository, branch, commit, folders, blob: object });
        break;
    }
  };
  return (
    <div
      key={JSON.stringify(input)}
      className="@container/github scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
    >
      <WorkspacePageContainer width="expanded" className="gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {!blob ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-2 @max-lg/github:basis-full"
              onSubmit={(event) => {
                event.preventDefault();
                if (branches) go({ repository, branch: filter.trim() || "main" });
              }}
            >
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  type="text"
                  role="searchbox"
                  value={filter}
                  placeholder={placeholder}
                  aria-label={placeholder}
                  maxLength={1024}
                  onChange={(event) => setFilter(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && filter && !event.nativeEvent.isComposing) {
                      event.stopPropagation();
                      setFilter("");
                    }
                  }}
                />
                {filter ? (
                  <InputGroupAddon align="inline-end">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Clear filter`}
                      onClick={() => setFilter("")}
                    >
                      <XIcon />
                    </Button>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
              {branches ? (
                <Button type="submit" variant="outline">
                  <GitBranchIcon />
                  {filter.trim() ? gt`Open` : gt`Open main`}
                </Button>
              ) : null}
            </form>
          ) : (
            <div className="min-w-0 flex-1 @max-lg/github:basis-full">
              <RepositoryPath place={place} go={go} />
            </div>
          )}
          {tree ? (
            <Button variant="outline" onClick={() => open(tree)}>
              <FolderIcon />
              <T>Browse files</T>
            </Button>
          ) : null}
          {projects.length ? <ProjectMenu projects={projects} go={go} /> : null}
          <Button
            size="icon"
            variant="outline"
            aria-label={gt`Refresh`}
            disabled={result.waiting}
            onClick={refresh}
          >
            <RefreshIcon size="md" refreshing={result.waiting} />
          </Button>
        </div>
        {!blob ? <RepositoryPath place={place} go={go} /> : null}
        {result._tag === "Failure" ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            <T>Couldn’t load GitHub. Check your connection and account access, then refresh.</T>
          </p>
        ) : null}
        {result._tag === "Initial" ? (
          <div role="status" aria-label={gt`Loading…`}>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-3">
                <Skeleton className="size-4" />
                <Skeleton className={i % 2 ? "h-4 w-1/3" : "h-4 w-1/2"} />
                <Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
          </div>
        ) : null}
        {data?.notice ? (
          <p role="status" className="text-sm text-muted-foreground">
            {data.notice}
          </p>
        ) : null}
        {data?.text !== undefined ? (
          blob ? (
            <SourceView name={blob.name} text={data.text} />
          ) : (
            <h2 className="px-3 text-sm font-medium whitespace-pre-wrap wrap-anywhere select-text">
              {data.text}
            </h2>
          )
        ) : null}
        {data && !blob && (!data.notice || rows.length > 0) ? (
          <section aria-label={placeholder}>
            {sharedOwner || sharedAuthor ? (
              <div className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground">
                {sharedAuthor ? <UserRoundIcon aria-hidden className="size-3.5 shrink-0" /> : null}
                <h2 className="truncate">{sharedOwner ?? sharedAuthor}</h2>
                <Separator className="min-w-2 flex-1" />
                {sharedOwner ? (
                  <span className="shrink-0">
                    <T>Last push</T>
                  </span>
                ) : null}
              </div>
            ) : null}
            {rows.length === 0 ? (
              <Empty size="compact">
                <EmptyHeader>
                  <EmptyTitle>{filter ? gt`No matches on this page.` : gt`No entries.`}</EmptyTitle>
                </EmptyHeader>
                {filter ? (
                  <Button variant="outline" onClick={() => setFilter("")}>
                    <T>Clear filter</T>
                  </Button>
                ) : null}
              </Empty>
            ) : null}
            {rows.map((row, index) => (
              <Fragment key={row.kind + ":" + row.name + ":" + row.sha}>
                {index > 0 ? <Separator /> : null}
                {changes ? (
                  <ChangedFile row={row} open={() => open(row)} />
                ) : (
                  <BrowseRow
                    row={row}
                    open={() => open(row)}
                    showOwner={!sharedOwner}
                    showDetail={!sharedAuthor}
                  />
                )}
              </Fragment>
            ))}
          </section>
        ) : null}
        {data && (input.page > 1 || data.more) ? (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <Button
              variant="outline"
              disabled={input.page === 1}
              onClick={() => go({ ...place, page: input.page - 1 })}
            >
              <T>Previous</T>
            </Button>
            <T>
              Page <Var>{input.page}</Var>
            </T>
            <Button
              variant="outline"
              disabled={!data.more}
              onClick={() => go({ ...place, page: input.page + 1 })}
            >
              <T>Next</T>
            </Button>
          </div>
        ) : null}
      </WorkspacePageContainer>
    </div>
  );
}

function BrowseRow({
  row,
  open,
  showOwner,
  showDetail,
}: {
  row: GitHubRow;
  open: () => void;
  showOwner: boolean;
  showDetail: boolean;
}) {
  const repository = row.kind === "repository";
  const commit = row.kind === "commit";
  const Icon = repository
    ? BookMarkedIcon
    : commit
      ? GitCommitHorizontalIcon
      : row.kind === "branch"
        ? GitBranchIcon
        : row.kind === "tree"
          ? FolderIcon
          : FileIcon;
  const name = repository ? shortName(row.name) : row.name;
  return (
    <button type="button" className={rowClass} onClick={open} disabled={row.kind === "submodule"}>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span
        className={cn(
          "flex min-w-0 flex-1 items-center gap-x-3 gap-y-0.5",
          commit && "@max-lg/github:flex-wrap",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <SharedTooltipTrigger label={row.name} render={<span className="flex min-w-0" />}>
            {commit ? (
              <span className="truncate">{row.name}</span>
            ) : (
              <MiddleTruncate value={name} showTitle={false} />
            )}
          </SharedTooltipTrigger>
          {repository && showOwner ? (
            <span className="truncate text-xs text-muted-foreground">{row.name.split("/")[0]}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "flex min-w-0 shrink-0 items-center gap-3 text-xs text-muted-foreground",
            commit && "@max-lg/github:basis-full @max-lg/github:justify-between",
          )}
        >
          {showDetail && row.detail ? (
            <span
              className={cn(
                "flex min-w-0 items-center gap-1 truncate",
                repository ? "w-14 @lg/github:w-36" : "flex-1 @lg/github:w-44",
              )}
            >
              {repository ? <GitBranchIcon aria-hidden className="size-3 shrink-0" /> : null}
              <span className="truncate">{row.detail}</span>
            </span>
          ) : null}
          {row.sha ? <code className="text-xs">{row.sha.slice(0, 8)}</code> : null}
          {row.date ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <time
                    dateTime={row.date}
                    className="w-16 shrink-0 text-right whitespace-nowrap tabular-nums"
                  />
                }
              >
                <RelativeTime timestamp={row.date} />
              </TooltipTrigger>
              <TooltipPopup>
                {new Date(row.date).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                  hour12: true,
                })}
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function ChangedFile({ row, open }: { row: GitHubRow; open: () => void }) {
  const gt = useGT();
  const stat = /^(\S+)\s+\+(\d+)\s+−(\d+)$/.exec(row.detail ?? "");
  const name = shortName(row.name);
  const directory = row.name.slice(0, -name.length);
  const label = (
    <>
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <SharedTooltipTrigger label={row.name} render={<span className="flex max-w-full" />}>
          <MiddleTruncate value={name} showTitle={false} />
        </SharedTooltipTrigger>
        <span className="flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {stat && stat[1] !== "modified" ? <span className="shrink-0">{stat[1]}</span> : null}
          {directory ? <MiddleTruncate value={directory} showTitle={false} tail={18} /> : null}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {stat ? (
          <PullRequestDiffStat additions={Number(stat[2])} deletions={Number(stat[3])} />
        ) : (
          row.detail
        )}
      </span>
    </>
  );
  return (
    <Collapsible>
      <div className="flex min-w-0 items-center gap-1 pr-1">
        {row.patch ? (
          <CollapsibleTrigger className="group/change flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground group-data-panel-open/change:rotate-90" />
            {label}
          </CollapsibleTrigger>
        ) : (
          <div className={rowClass}>{label}</div>
        )}
        {row.kind === "blob" ? (
          <Button
            variant="ghost-muted"
            size="icon"
            aria-label={gt`Open ${{ name }}`}
            onClick={open}
          >
            <FileCodeIcon />
          </Button>
        ) : null}
      </div>
      {row.patch ? (
        <CollapsiblePanel animate={false}>
          <SourceView name={row.name} text={row.patch} patch />
        </CollapsiblePanel>
      ) : null}
    </Collapsible>
  );
}

function SourceView({
  name,
  text,
  patch = false,
}: {
  name: string;
  text: string;
  patch?: boolean;
}) {
  const resolve = useMessages();
  const themeType = useRenderedAppearance();
  const theme = useDiffThemeName(themeType);
  const options = {
    theme,
    themeType,
    preferredHighlighter: PREFERRED_HIGHLIGHTER,
    disableFileHeader: true,
    overflow: "wrap" as const,
  };
  const parsed = patch
    ? getRenderablePatch(
        `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${text}\n`,
        "github-browse",
        undefined,
        resolve,
      )
    : null;
  const diff = parsed?.kind === "files" ? parsed.files[0] : undefined;
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border/60 select-text">
      {diff ? (
        <FileDiff
          fileDiff={diff}
          options={{ ...options, diffStyle: "unified", hunkSeparators: "simple" }}
        />
      ) : (
        <File file={{ name: patch ? "changes.diff" : name, contents: text }} options={options} />
      )}
    </div>
  );
}
