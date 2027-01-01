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
  type GitHubProject,
  type GitHubRow,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GitHubBrowseResult } from "@t3tools/contracts/sourceControl";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BookMarkedIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FileXIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitForkIcon,
  LockIcon,
  SearchXIcon,
  ServerIcon,
} from "lucide-react";
import {
  Children,
  Fragment,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isElectron } from "~/env";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { textDirection } from "~/textDirection";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { GitHubIcon } from "../Icons";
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
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { GitHubProjectsMenu } from "./GitHubProjectsMenu";
import {
  GITHUB_CARD_CLASS,
  GITHUB_FIELD_LABEL,
  GitHubChip,
  GitHubPageTop,
  GitHubSearchField,
  GitHubSection,
} from "./GitHubPageTop";
import { GitHubStartChips } from "./GitHubStartChips";
import { gitHubPlaceSteps, gitHubStepsPlace } from "./gitHubPlace";
import { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import { GhostBar } from "./PullRequestGhosts";
import { PullRequestGlyph } from "./pullRequestIcons";
import { PullRequestDiffStat } from "./pullRequestPresentation";
import { PullRequestsUnavailableState } from "./PullRequestsUnavailableState";
import type { PullRequestsSearch } from "./usePullRequestListView";

const GitHubDiff = lazy(() => import("./GitHubDiff"));

type PlaceSearch = (steps: ReadonlyArray<GitHubStep>) => PullRequestsSearch;

const STATIC_ROW_CLASS = "flex w-full min-w-0 items-center gap-3 px-3.5 py-3 text-left text-sm";
const ROW_CLASS = cn(
  STATIC_ROW_CLASS,
  "outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
);
const META_CLASS = "text-xs text-muted-foreground";
const ROW_ICON_CLASS = "size-4 shrink-0 text-muted-foreground";
const COLUMN_CLASS = "mx-auto w-full max-w-(--chat-content-max-width)";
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
      {environmentId ? (
        <RepositoryBrowser
          key={environmentId}
          environmentId={environmentId}
          projects={projects}
          project={project}
          serverOptions={environments.map((e) => ({
            value: e.environmentId,
            label: e.label,
            Icon: ServerIcon,
          }))}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="relative">
            <GitHubIcon className={ROW_ICON_CLASS} aria-hidden />
            <span className="text-sm font-medium">GitHub</span>
          </WorkspacePageHeader>
          <div className="px-6 pt-5">
            <p role="status" className={cn(COLUMN_CLASS, "text-sm text-muted-foreground")}>
              {gt`Connecting…`}
            </p>
          </div>
        </>
      )}
    </SidebarInset>
  );
}

function RepositoryBrowser({
  environmentId,
  projects,
  project,
  serverOptions,
}: {
  environmentId: EnvironmentId;
  projects: ReadonlyArray<GitHubProject>;
  /** The T3 project on the open repository. */
  project: GitHubProject | undefined;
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

  const field =
    view === "blob" ? null : (
      <GitHubSearchField
        key={place}
        label={m(GITHUB_FIELD_LABEL[view])}
        value={filter}
        onChange={(text) => setTyped({ place, text: text.slice(0, BRANCH_MAX) })}
        onSubmit={() => {
          // A branch of another page opens by its exact name; otherwise Enter takes the first match.
          if (onBranches && typedBranch) openBranch(rows[0]?.name ?? typedBranch);
        }}
      />
    );
  const header = (
    <WorkspacePageHeader electron={isElectron} className="relative">
      <GitHubIcon className={ROW_ICON_CLASS} aria-hidden />
      <GitHubPath steps={steps} placeSearch={placeSearch} />
      <div className="ml-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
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
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Refresh`}
          onClick={refresh}
          disabled={result.waiting}
          className="size-10 sm:size-7"
        >
          <RefreshIcon size="md" refreshing={result.waiting} />
        </Button>
      </div>
    </WorkspacePageHeader>
  );
  const top = (
    <PlaceTop
      steps={steps}
      data={data}
      tree={tree}
      listed={listed}
      project={project}
      environmentId={environmentId}
      field={field}
      placeSearch={placeSearch}
    />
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
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/70">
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
            <p className={META_CLASS}>{data.notice}</p>
          ) : (
            <GitHubEmpty Icon={FileXIcon}>{data.notice}</GitHubEmpty>
          )
        ) : null}
        {view === "changes" && data.text ? <CommitDetails text={data.text} /> : null}
        {rows.length > 0 ? (
          <GitHubRows
            rows={rows}
            listed={listed}
            steps={steps}
            placeSearch={placeSearch}
            defaultBranch={gitHubDefaultBranch(data)}
            projects={projects}
          />
        ) : data.notice ? null : filter ? (
          <GitHubEmpty>
            <span className="flex flex-col items-center gap-3">
              {gt`No matches on this page.`}
              {onBranches && typedBranch ? (
                <Button
                  size="sm-pill"
                  variant="secondary"
                  onClick={() => openBranch(typedBranch)}
                  className="max-w-full"
                >
                  <span className="truncate">{gt`Open ${{ branch: typedBranch }}`}</span>
                </Button>
              ) : null}
            </span>
          </GitHubEmpty>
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
    // Code needs the width, so a file gets more of it than the lists.
    return (
      <div className="@container/github flex min-h-0 flex-1 flex-col">
        {header}
        <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-hidden px-6 pt-5 pb-6">
          <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-6">
            {top}
            {body}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="@container/github flex min-h-0 flex-1 flex-col">
      {header}
      <div
        ref={scrollRef}
        onScroll={(event) => {
          if (loaded) scrollTops.current.set(place, event.currentTarget.scrollTop);
        }}
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-6 pt-5"
      >
        <div className={cn(COLUMN_CLASS, "flex flex-col gap-6 pb-16")}>
          {top}
          {body}
        </div>
      </div>
    </div>
  );
}

/** Title, status and chips of the place on screen. The chips are the ways to look at it. */
function PlaceTop({
  steps,
  data,
  tree,
  listed,
  project,
  environmentId,
  field,
  placeSearch,
}: {
  steps: ReadonlyArray<GitHubStep>;
  data: GitHubBrowseResult | null;
  tree: GitHubRow | undefined;
  listed: ReadonlyArray<GitHubRow>;
  project: GitHubProject | undefined;
  environmentId: EnvironmentId;
  field: ReactNode;
  placeSearch: PlaceSearch;
}) {
  const gt = useGT();
  const current = steps.at(-1)!;
  const { view, repository } = current.input;
  const count = data && !data.more ? listed.length : undefined;
  if (view === "repositories") {
    const open = listed.flatMap((row) => row.about?.pullRequests ?? []);
    const pullRequests = open.reduce((total, value) => total + value, 0);
    return (
      <GitHubPageTop
        title="GitHub"
        status={
          data ? (
            <Facts>
              {data.more || current.input.page > 1
                ? null
                : gt`${{ count: listed.length }} repositories`}
              {pullRequests > 0 ? gt`${{ count: pullRequests }} open pull requests` : null}
            </Facts>
          ) : null
        }
        field={field}
        chips={<GitHubStartChips current="repositories" count={count} />}
      />
    );
  }
  const filesAt = (commit: string): ReadonlyArray<GitHubStep> | null => {
    const branch =
      view === "branches"
        ? gitHubNextStep(
            listed.find((row) => row.sha === commit)!,
            repository,
          )
        : steps[2];
    if (!branch) return null;
    const input = { repository, revision: commit, page: 1 };
    return [
      steps[0]!,
      steps[1]!,
      branch,
      { title: commit.slice(0, 8), input: { ...input, view: "changes" } },
      { title: "", input: { ...input, view: "tree" } },
    ];
  };
  const filesChip = (commit: string | undefined, selected = false) => {
    const target = commit ? filesAt(commit) : null;
    return target ? (
      <GitHubChip current={selected} search={placeSearch(target)}>
        <T>Files</T>
      </GitHubChip>
    ) : null;
  };
  if (view === "branches") {
    const about = data?.about;
    const first = listed.find((row) => row.name === gitHubDefaultBranch(data));
    return (
      <GitHubPageTop
        title={gitHubRepositoryName(repository)}
        status={
          <Facts>
            {about?.private === undefined ? null : about.private ? gt`Private` : gt`Public`}
            {about?.fork ? gt`Fork` : null}
            {about?.branches === undefined ? null : gt`${{ count: about.branches }} branches`}
            {about?.pullRequests ? gt`${{ count: about.pullRequests }} open pull requests` : null}
          </Facts>
        }
        field={field}
        chips={
          <>
            <GitHubChip current count={about?.branches ?? count} search={placeSearch(steps)}>
              <T>Branches</T>
            </GitHubChip>
            {filesChip(first?.sha)}
            {/* A fork's T3 project lists the pull requests of the original instead. */}
            {project && !about?.fork ? (
              <GitHubChip
                count={about?.pullRequests}
                search={{
                  involvement: "all",
                  state: "open",
                  projectId: project.id,
                  environmentId,
                }}
              >
                <T>Pull requests</T>
              </GitHubChip>
            ) : about?.pullRequests ? (
              // T3 lists pull requests by project; without one, GitHub shows them.
              <Button
                size="sm-pill"
                variant="secondary"
                render={
                  <a
                    href={`https://github.com/${repository}/pulls`}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                <T>Pull requests</T>
                <span className="text-muted-foreground tabular-nums">{about.pullRequests}</span>
                <ArrowUpRightIcon aria-hidden className="size-3.5" />
              </Button>
            ) : null}
          </>
        }
      />
    );
  }
  const commit = steps[3]?.input.revision;
  const chips = (
    <>
      <GitHubChip current={view === "commits"} search={placeSearch(steps.slice(0, 3))}>
        <T>Commits</T>
      </GitHubChip>
      {commit ? (
        <GitHubChip
          current={view === "changes"}
          count={view === "changes" ? count : undefined}
          search={placeSearch(steps.slice(0, 4))}
        >
          <T>Changes</T>
        </GitHubChip>
      ) : null}
      {filesChip(
        commit ?? (current.input.page === 1 ? listed[0]?.sha : undefined),
        view === "tree",
      )}
    </>
  );
  if (view === "commits") {
    return (
      <GitHubPageTop
        title={current.title}
        status={gt`Branch of ${{ repository: gitHubRepositoryName(repository) }}`}
        field={field}
        chips={chips}
      />
    );
  }
  if (view === "changes") {
    return (
      <GitHubPageTop
        long
        title={data?.text?.split("\n")[0] || current.title}
        status={
          <Facts>
            {tree?.detail}
            {tree?.date ? <RowTime date={tree.date} className="w-auto text-sm" /> : null}
            <code className="font-mono text-xs">{current.title}</code>
          </Facts>
        }
        field={field}
        chips={chips}
      />
    );
  }
  return (
    <GitHubPageTop
      title={current.title ? splitGitHubPath(current.title).name : gt`Files`}
      status={
        <Facts>
          {gitHubRepositoryName(repository)}
          {steps[2]?.title}
          <code className="font-mono text-xs">{steps[3]?.title}</code>
        </Facts>
      }
      field={field}
      chips={chips}
    />
  );
}

/** Short facts on one line, with Home's dot between them. */
function Facts({ children }: { children: ReactNode }) {
  const facts = Children.toArray(children);
  return facts.map((fact, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- the facts of one line never move
    <Fragment key={index}>
      {index > 0 ? " · " : null}
      {fact}
    </Fragment>
  ));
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
    gitHubStepTitle(step, { repositories: "GitHub", files: gt`Files` });
  // A narrow page keeps the last three levels on one line; the menu leads to the older ones.
  // A file keeps two, so its own name stays readable.
  const older = steps.slice(0, steps.at(-1)?.input.view === "blob" ? -2 : -3);
  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Repository path`} className="overflow-hidden">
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
              className={cn(
                last ? "shrink" : index === 0 ? "" : "max-w-1/3 @2xl/github:shrink",
                far,
              )}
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

interface RowGroup {
  readonly key: string;
  readonly title?: string;
  readonly rows: ReadonlyArray<GitHubRow>;
}

function useRowGroups(
  view: GitHubStep["input"]["view"],
  rows: ReadonlyArray<GitHubRow>,
  defaultBranch: string | undefined,
  projects: ReadonlyArray<GitHubProject>,
): ReadonlyArray<RowGroup> {
  const gt = useGT();
  const split = (first: string, second: string, isFirst: (row: GitHubRow) => boolean) =>
    [
      { key: "first", title: first, rows: rows.filter(isFirst) },
      { key: "second", title: second, rows: rows.filter((row) => !isFirst(row)) },
    ].filter((group) => group.rows.length > 0);
  if (view === "repositories") {
    const used = new Set(projects.map((project) => project.repository.toLowerCase()));
    return split(gt`T3 projects`, gt`Other repositories`, (row) =>
      used.has(row.name.toLowerCase()),
    );
  }
  if (view === "branches")
    return split(gt`Default branch`, gt`Newest branches`, (row) => row.name === defaultBranch);
  if (view === "commits") {
    const days = new Map<string, GitHubRow[]>();
    for (const row of rows) {
      const day = row.date ? dayLabel(row.date, gt`Today`, gt`Yesterday`) : "";
      days.set(day, [...(days.get(day) ?? []), row]);
    }
    return [...days].map(([title, entries]) => ({ key: title, title, rows: entries }));
  }
  return [{ key: "all", rows }];
}

function dayLabel(date: string, today: string, yesterday: string) {
  const day = new Date(date);
  const now = new Date();
  if (day.toDateString() === now.toDateString()) return today;
  now.setDate(now.getDate() - 1);
  if (day.toDateString() === now.toDateString()) return yesterday;
  return day.toLocaleDateString("en", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function GitHubRows({
  rows,
  listed,
  steps,
  placeSearch,
  defaultBranch,
  projects,
}: {
  rows: ReadonlyArray<GitHubRow>;
  /** Every row of the page, so filtering never adds or drops a detail. */
  listed: ReadonlyArray<GitHubRow>;
  steps: ReadonlyArray<GitHubStep>;
  placeSearch: PlaceSearch;
  defaultBranch: string | undefined;
  projects: ReadonlyArray<GitHubProject>;
}) {
  const several = (values: ReadonlyArray<string>) => new Set(values).size > 1;
  const showOwner = several(
    listed.flatMap((row) => (row.kind === "repository" ? [gitHubRepositoryOwner(row.name)] : [])),
  );
  const authorOf = (row: GitHubRow) => (row.kind === "commit" ? row.detail : row.author);
  const showAuthor = several(listed.flatMap((row) => authorOf(row) ?? []));
  const { view, repository } = steps.at(-1)!.input;
  const groups = useRowGroups(view, rows, defaultBranch, projects);
  return groups.map((group) => (
    <GitHubSection
      key={group.key}
      title={group.title}
      count={view === "branches" ? undefined : group.rows.length}
    >
      {group.rows.map((row) => {
        const step = gitHubNextStep(row, repository);
        const search = step ? placeSearch([...steps, step]) : null;
        const author = showAuthor ? authorOf(row) : undefined;
        return (
          <div key={`${row.kind}:${row.name}:${row.sha}`}>
            {view === "changes" ? (
              <ChangedFileRow row={row} search={search} open={listed.length === 1} />
            ) : (
              <PlaceRow search={search}>
                {row.kind === "repository" ? (
                  <RepositoryCells row={row} showOwner={showOwner} />
                ) : row.kind === "branch" ? (
                  <BranchCells row={row} author={author} />
                ) : row.kind === "commit" ? (
                  <CommitCells row={row} author={author} />
                ) : (
                  <EntryCells row={row} />
                )}
              </PlaceRow>
            )}
          </div>
        );
      })}
    </GitHubSection>
  ));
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

/** Name and time on the first line, what there is to know on the second, like Home's cards. */
function RowLines({
  name,
  marks,
  date,
  author,
  children,
}: {
  name: ReactNode;
  marks?: ReactNode;
  date: string | undefined;
  author?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 font-semibold text-foreground">{name}</span>
        {marks}
        <RowTime date={date} author={author} className="w-auto" />
      </span>
      {/* A row without details keeps its height while GitHub's answer is on the way. */}
      <span className={cn("mt-0.5 block min-h-4 truncate", META_CLASS)}>{children}</span>
    </span>
  );
}

function RepositoryCells({ row, showOwner }: { row: GitHubRow; showOwner: boolean }) {
  const gt = useGT();
  const { about } = row;
  const Icon = about?.private ? LockIcon : about?.fork ? GitForkIcon : BookMarkedIcon;
  return (
    <>
      <Icon aria-hidden className={ROW_ICON_CLASS} />
      <RowLines
        name={
          <span className="truncate">
            {showOwner ? (
              <span className="font-normal text-muted-foreground">
                {gitHubRepositoryOwner(row.name)}/
              </span>
            ) : null}
            {gitHubRepositoryName(row.name)}
          </span>
        }
        marks={
          about?.pullRequests ? (
            <SharedTooltipTrigger
              render={
                <span className="flex shrink-0 items-center gap-1 rounded-full border border-success/40 px-2 py-0.5 text-2xs text-success-foreground tabular-nums" />
              }
              label={gt`${{ count: about.pullRequests }} open pull requests`}
            >
              <PullRequestGlyph.pullRequest aria-hidden className="size-3" />
              {about.pullRequests}
            </SharedTooltipTrigger>
          ) : null
        }
        date={row.date}
      >
        <Facts>
          {about?.private === undefined ? null : about.private ? gt`Private` : gt`Public`}
          {about?.branches === undefined
            ? null
            : about.branches === 1
              ? gt`1 branch`
              : gt`${{ count: about.branches }} branches`}
          {row.message}
        </Facts>
      </RowLines>
    </>
  );
}

function BranchCells({ row, author }: { row: GitHubRow; author: string | undefined }) {
  return (
    <>
      <GitBranchIcon aria-hidden className={ROW_ICON_CLASS} />
      <RowLines
        // Long branch names often differ only at the end.
        name={<MiddleTruncate value={row.name} />}
        date={row.date}
        author={row.author}
      >
        <Facts>
          {author}
          {row.message ?? row.sha.slice(0, 8)}
        </Facts>
      </RowLines>
    </>
  );
}

function CommitCells({ row, author }: { row: GitHubRow; author: string | undefined }) {
  return (
    <>
      <GitCommitHorizontalIcon aria-hidden className={ROW_ICON_CLASS} />
      <RowLines
        name={
          <span dir={textDirection(row.name)} className="line-clamp-2 wrap-anywhere">
            {row.name}
          </span>
        }
        date={row.date}
        author={row.detail}
      >
        <Facts>
          {author}
          <code className="font-mono">{row.sha.slice(0, 8)}</code>
        </Facts>
      </RowLines>
    </>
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
      <div className="flex items-center pr-2 transition-colors hover:bg-sidebar-row-hover">
        <CollapsibleTrigger
          className="group/file"
          render={
            <button
              type="button"
              className={cn(
                STATIC_ROW_CLASS,
                "flex-1 cursor-pointer pr-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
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
        <div className="border-t border-border/70">
          <Suspense fallback={<DiffGhost />}>
            <GitHubDiff path={row.name} patch={row.patch} />
          </Suspense>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** What the author wrote below the first line, which is the title of the page. */
function CommitDetails({ text }: { text: string }) {
  const details = text.split("\n").slice(1).join("\n").trim();
  return details ? (
    <p className="rounded-xl border border-border/70 px-3.5 py-3 text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere select-text">
      {details}
    </p>
  ) : null;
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
      className={cn(GITHUB_CARD_CLASS, "motion-safe:animate-skeleton")}
    >
      {GHOST_WIDTHS.map((width) => (
        <div key={width} className="flex h-15 items-center gap-3 px-3.5">
          <span className="min-w-0 flex-1">
            <GhostBar className={cn("h-4", width)} />
          </span>
          <GhostBar className="w-12" />
        </div>
      ))}
    </div>
  );
}
