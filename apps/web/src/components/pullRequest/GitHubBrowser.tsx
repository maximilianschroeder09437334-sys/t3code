import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { FileDiff } from "@pierre/diffs/react";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  buildGitHubUnifiedPatch,
  filterGitHubRows,
  gitHubNextUrlState,
  gitHubProjects,
  parseGitHubChangeDetail,
  resolveGitHubBrowseLocation,
  splitGitHubRepository,
  type GitHubBreadcrumbStop,
  type GitHubBrowseUrlState,
  type GitHubProjectEntry,
  type GitHubRow,
} from "@t3tools/client-runtime/state/source-control";
import { resolveEnvironmentMachineKind, type EnvironmentId } from "@t3tools/contracts";
import { T, Var, msg, part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BookMarkedIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  FileCode2Icon,
  FileIcon,
  FolderGit2Icon,
  FolderIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  PackageIcon,
  SearchIcon,
} from "lucide-react";
import { Fragment, useState } from "react";

import { isElectron } from "~/env";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  DIFF_SURFACE_THEME_UNSAFE_CSS,
  getRenderablePatch,
  resolveFileDiffPath,
  useDiffThemeName,
} from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import ReadOnlySourcePreview from "../files/ReadOnlySourcePreview";
import { RelativeTime } from "../RelativeTime";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { MiddleTruncate } from "../ui/middle-truncate";
import { RefreshIcon } from "../ui/refresh-icon";
import { Separator } from "../ui/separator";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { PullRequestCopyableCode } from "./PullRequestCopyableCode";
import { PullRequestListGhost } from "./PullRequestGhosts";
import { PullRequestGlyph } from "./pullRequestIcons";
import { readPullRequestListPreferences } from "./pullRequestListPreferences";
import { PullRequestDiffStat } from "./pullRequestPresentation";
import type { PullRequestsSearch } from "./usePullRequestListView";

function browseSearch(
  state: GitHubBrowseUrlState,
  environmentId: EnvironmentId | undefined,
): PullRequestsSearch {
  return {
    browse: true,
    involvement: "all",
    state: "open",
    ...(environmentId ? { environmentId } : {}),
    ...(state.view && state.view !== "repositories" ? { view: state.view } : {}),
    ...(state.repository ? { repository: state.repository } : {}),
    ...(state.revision ? { revision: state.revision } : {}),
    ...(state.page && state.page > 1 ? { page: state.page } : {}),
    ...(state.branch ? { branch: state.branch } : {}),
    ...(state.commit ? { commit: state.commit } : {}),
    ...(state.path ? { path: state.path } : {}),
    ...(state.trees ? { trees: state.trees } : {}),
  };
}

function projectDetailText(project: GitHubProjectEntry, repoShortName: string): string | null {
  if (project.projectNames.length > 1) {
    return `${project.projectNames[0]} +${project.projectNames.length - 1}`;
  }
  if (project.name && project.name.toLowerCase() !== repoShortName.toLowerCase()) {
    return project.name;
  }
  return null;
}

function splitFilePath(fullPath: string): { readonly dir: string; readonly base: string } {
  const slash = fullPath.lastIndexOf("/");
  if (slash < 0) return { dir: "", base: fullPath };
  return { dir: fullPath.slice(0, slash + 1), base: fullPath.slice(slash + 1) };
}

function RelativeTimestamp({ isoDate }: { readonly isoDate: string }) {
  const locale = useFormattingLocale();
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const full = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    hour12: true,
  }).format(parsed);
  return (
    <SharedTooltipTrigger
      label={full}
      render={
        <time
          dateTime={isoDate}
          className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums"
        />
      }
    >
      <RelativeTime timestamp={isoDate} />
    </SharedTooltipTrigger>
  );
}

export function GitHubRepositoryMenu({
  projects,
  currentRepository,
  onSelect,
}: {
  readonly projects: readonly GitHubProjectEntry[];
  readonly currentRepository: string;
  readonly onSelect: (repository: string | null) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const currentLower = currentRepository.toLowerCase();
  const linked = projects.find((p) => p.repository.toLowerCase() === currentLower);
  const selectedValue = linked?.repository ?? (currentRepository ? currentRepository : "");
  const trimmed = query.trim().toLowerCase();

  const shortNameCounts = new Map<string, number>();
  for (const project of projects) {
    const shortName = splitGitHubRepository(project.repository).name.toLowerCase();
    shortNameCounts.set(shortName, (shortNameCounts.get(shortName) ?? 0) + 1);
  }

  const visible = trimmed
    ? projects.filter((project) =>
        [project.repository, project.name, ...project.projectNames].some((text) =>
          text.toLowerCase().includes(trimmed),
        ),
      )
    : projects;
  const allLabel = gt`All repositories`;
  const showAllOption = !trimmed || allLabel.toLowerCase().includes(trimmed);
  const triggerLabel = currentRepository
    ? splitGitHubRepository(currentRepository).name
    : gt`Projects`;

  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <MenuTrigger
          render={<Button variant="outline" />}
          aria-label={gt`Jump to repository`}
          className="min-w-0 max-w-52"
        >
          <FolderGit2Icon aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{triggerLabel}</span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </MenuTrigger>
        <MenuPopup align="start" side="bottom" className="min-w-64">
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={gt`Search projects`}
            aria-label={gt`Search projects`}
          />
          <MenuPrimitive.List>
            <MenuRadioGroup
              value={selectedValue}
              onValueChange={(next) => {
                onSelect(next === "" ? null : next);
                setOpen(false);
              }}
            >
              {showAllOption ? (
                <MenuRadioItem value="">
                  <span className="flex min-w-0 items-center gap-2">
                    <MenuItemLabel>{allLabel}</MenuItemLabel>
                    <MenuRadioItemIndicator className="ms-auto" />
                  </span>
                </MenuRadioItem>
              ) : null}
              {showAllOption && visible.length > 0 ? <MenuSeparator /> : null}
              {visible.map((project) => {
                const { name: shortName } = splitGitHubRepository(project.repository);
                const label =
                  (shortNameCounts.get(shortName.toLowerCase()) ?? 0) > 1
                    ? project.repository
                    : shortName;
                const detail = projectDetailText(project, shortName);
                const detailTooltip =
                  project.projectNames.length > 1 ? project.projectNames.join(" · ") : undefined;
                return (
                  <MenuRadioItem
                    key={project.repository.toLowerCase()}
                    value={project.repository}
                    title={detailTooltip}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <MenuItemLabel>{label}</MenuItemLabel>
                      {detail ? (
                        <MenuItemDetail>
                          <span className="block max-w-36 truncate sm:max-w-52">{detail}</span>
                        </MenuItemDetail>
                      ) : null}
                      <MenuRadioItemIndicator className={detail ? "shrink-0" : "ms-auto"} />
                    </span>
                  </MenuRadioItem>
                );
              })}
              {visible.length === 0 && !showAllOption ? (
                <MenuItem disabled>
                  <T>No matching projects</T>
                </MenuItem>
              ) : null}
            </MenuRadioGroup>
          </MenuPrimitive.List>
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}

function GitHubServerMenu({
  environmentId,
  onSelect,
}: {
  readonly environmentId: EnvironmentId;
  readonly onSelect: (next: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  if (environments.length <= 1) return null;
  const active = environments.find((env) => env.environmentId === environmentId) ?? environments[0];
  if (!active) return null;
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="outline" />}
        aria-label={gt`Server`}
        className="min-w-0 max-w-44"
      >
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(active.serverConfig)}
          aria-hidden
          className="size-4 shrink-0"
        />
        <span className="truncate">{active.label}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        <MenuRadioGroup
          value={active.environmentId}
          onValueChange={(next) => {
            const match = environments.find((env) => env.environmentId === next);
            if (match) onSelect(match.environmentId);
          }}
        >
          {environments.map((env) => (
            <MenuRadioItem key={env.environmentId} value={env.environmentId}>
              <span className="flex min-w-0 items-center gap-2">
                <EnvironmentMachineIcon
                  kind={resolveEnvironmentMachineKind(env.serverConfig)}
                  aria-hidden
                  className="size-3.5 shrink-0"
                />
                <MenuItemLabel>{env.label}</MenuItemLabel>
                <MenuRadioItemIndicator className="ms-auto" />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function splitPatchLines(
  patch: string,
): readonly { readonly key: string; readonly line: string }[] {
  const result: Array<{ readonly key: string; readonly line: string }> = [];
  let offset = 0;
  for (const line of patch.split("\n")) {
    result.push({ key: `${offset}:${line.length}`, line });
    offset += line.length + 1;
  }
  return result;
}

function GitHubPatchFallback({ patch }: { readonly patch: string }) {
  const lines = splitPatchLines(patch);
  return (
    <pre className="overflow-x-auto rounded-md border border-border/60 bg-muted/20 py-2 font-mono text-xs leading-5 select-text">
      {lines.map(({ key, line }) => {
        const tone = line.startsWith("@@")
          ? "bg-muted/40 text-muted-foreground"
          : line.startsWith("+")
            ? "bg-diff-addition/10 text-diff-addition-foreground"
            : line.startsWith("-")
              ? "bg-diff-deletion/10 text-diff-deletion-foreground"
              : "text-foreground";
        return (
          <div key={key} className={cn("px-3 whitespace-pre", tone)}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

function GitHubInlinePatch({
  filename,
  patch,
  status,
  cacheKey,
}: {
  readonly filename: string;
  readonly patch: string;
  readonly status?: string | undefined;
  readonly cacheKey: string;
}) {
  const messages = useMessages();
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const unified = buildGitHubUnifiedPatch(filename, patch, status);
  const parsed = getRenderablePatch(
    unified,
    cacheKey,
    { compactPartialHunkOffsets: true },
    messages,
  );

  if (parsed?.kind !== "files" || parsed.files.length === 0) {
    return <GitHubPatchFallback patch={patch} />;
  }

  return (
    <div className="diff-render-surface [--code-background:var(--background)] overflow-x-auto rounded-md border border-border/60">
      <DiffWorkerPoolProvider>
        {parsed.files.map((fileDiff) => (
          <FileDiff
            key={resolveFileDiffPath(fileDiff)}
            fileDiff={fileDiff}
            options={{
              collapsed: false,
              disableFileHeader: true,
              diffStyle: "unified",
              overflow: "scroll",
              theme: diffThemeName,
              themeType: resolvedTheme,
              preferredHighlighter: PREFERRED_HIGHLIGHTER,
              unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
            }}
          />
        ))}
      </DiffWorkerPoolProvider>
    </div>
  );
}

function changeStatusBadgeVariant(status: string): "success" | "error" | "outline" | "secondary" {
  if (status === "added") return "success";
  if (status === "removed") return "error";
  if (status === "renamed") return "secondary";
  return "outline";
}

function GitHubChangeRow({
  row,
  onOpenFile,
}: {
  readonly row: GitHubRow;
  readonly onOpenFile: (() => void) | null;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const parsed = parseGitHubChangeDetail(row.detail);
  const { dir, base } = splitFilePath(row.name);
  const hasPatch = Boolean(row.patch);

  const fileSummary = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{base}</span>
          {parsed ? (
            <Badge
              size="sm"
              variant={changeStatusBadgeVariant(parsed.status)}
              className="hidden @md/gh-browse:inline-flex"
            >
              {parsed.status}
            </Badge>
          ) : null}
        </span>
        {dir || parsed || row.detail ? (
          <span
            className={cn(
              "mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground",
              !dir && parsed && "@md/gh-browse:hidden",
            )}
          >
            {dir ? (
              <span className="min-w-0 flex-1">
                <MiddleTruncate value={dir} />
              </span>
            ) : !parsed && row.detail ? (
              <span className="min-w-0 flex-1 truncate">{row.detail}</span>
            ) : null}
            {parsed ? (
              <span className="flex shrink-0 items-center gap-1.5 @md/gh-browse:hidden">
                <Badge size="sm" variant={changeStatusBadgeVariant(parsed.status)}>
                  {parsed.status}
                </Badge>
                <PullRequestDiffStat
                  additions={parsed.additions}
                  deletions={parsed.deletions}
                  className="font-mono text-xs"
                />
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      {parsed ? (
        <PullRequestDiffStat
          additions={parsed.additions}
          deletions={parsed.deletions}
          className="hidden shrink-0 font-mono text-xs @md/gh-browse:inline-flex"
        />
      ) : null}
    </>
  );

  if (!hasPatch) {
    return (
      <div className="flex items-center gap-1 rounded-md hover:bg-accent/60">
        <button
          type="button"
          disabled={!onOpenFile}
          onClick={() => onOpenFile?.()}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
        >
          <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {fileSummary}
          {onOpenFile ? (
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
          ) : null}
        </button>
      </div>
    );
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex items-center gap-1 rounded-md hover:bg-accent/60">
        <CollapsibleTrigger
          className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={
            open
              ? gt`Hide changes for ${{ file: row.name }}`
              : gt`Show changes for ${{ file: row.name }}`
          }
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
              open && "rotate-90",
            )}
          />
          {fileSummary}
        </CollapsibleTrigger>
        {onOpenFile ? (
          <SharedTooltipTrigger
            label={gt`View file`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                className="mr-2 shrink-0"
                aria-label={gt`View ${{ file: row.name }}`}
                onClick={onOpenFile}
              />
            }
          >
            <FileCode2Icon aria-hidden className="size-3.5" />
          </SharedTooltipTrigger>
        ) : null}
      </div>
      <CollapsiblePanel>
        {open && row.patch ? (
          <div className="px-3 pb-3">
            <GitHubInlinePatch
              filename={row.name}
              patch={row.patch}
              status={parsed?.status}
              cacheKey={`gh-change:${row.sha}:${row.name}`}
            />
          </div>
        ) : null}
      </CollapsiblePanel>
    </Collapsible>
  );
}

function GitHubBlobView({
  fileName,
  sha,
  text,
}: {
  readonly fileName: string;
  readonly sha: string;
  readonly text: string;
}) {
  const gt = useGT();
  const lineCount = text.length === 0 ? 0 : text.split("\n").length;
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "file contents",
      unavailableMessage: msg("Clipboard API is unavailable while copying file contents."),
      failureMessage: msg("Failed to copy file contents to the clipboard."),
    },
    timeout: 1600,
  });

  return (
    <div className="flex min-h-96 flex-1 flex-col overflow-hidden rounded-lg border border-border/60">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <FileCode2Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-foreground">{fileName}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {gt`${plural(
              { count: lineCount },
              {
                one: part`${{ count: lineCount }} line`,
                other: part`${{ count: lineCount }} lines`,
              },
            )}`}
          </span>
        </div>
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={isCopied ? gt`Copied` : gt`Copy file`}
          onClick={() => copyToClipboard(text)}
        >
          {isCopied ? (
            <CheckIcon aria-hidden className="size-3.5" />
          ) : (
            <CopyIcon aria-hidden className="size-3.5" />
          )}
          <span>{isCopied ? gt`Copied` : gt`Copy`}</span>
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <ReadOnlySourcePreview name={fileName} text={text} cacheKey={`gh-blob:${sha}`} />
      </div>
    </div>
  );
}

function GitHubBreadcrumbBar({
  trail,
  onNavigate,
}: {
  readonly trail: readonly GitHubBreadcrumbStop[];
  readonly onNavigate: (state: GitHubBrowseUrlState) => void;
}) {
  const gt = useGT();
  if (trail.length <= 1) return null;
  const parentStop = trail.at(-2);

  const labelFor = (stop: GitHubBreadcrumbStop) => {
    if (stop.kind === "repositories") return gt`Repositories`;
    if (stop.kind === "files") return gt`Files`;
    return stop.label;
  };

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {parentStop ? (
        <SharedTooltipTrigger
          label={gt`Up to ${{ target: labelFor(parentStop) }}`}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Up one level`}
              onClick={() => onNavigate(parentStop.state)}
            />
          }
        >
          <ArrowLeftIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
      ) : null}
      <WorkspaceBreadcrumb
        ariaLabel={gt`Repository path`}
        className="flex-1 overflow-x-auto whitespace-nowrap"
      >
        {trail.map((stop, index) => {
          const isCurrent = index === trail.length - 1;
          const collapseMiddle = trail.length > 3;
          const isMiddle = collapseMiddle && index > 0 && index < trail.length - 2;
          const label = labelFor(stop);
          const item = isCurrent ? (
            <span
              className={cn(
                "truncate",
                (stop.kind === "commit" || stop.kind === "branch") && "font-mono text-xs",
              )}
            >
              {label}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate(stop.state)}
              className={cn(
                "cursor-pointer truncate rounded-sm px-1 py-0.5 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                (stop.kind === "commit" || stop.kind === "branch") && "font-mono text-xs",
              )}
            >
              {label}
            </button>
          );
          return (
            <Fragment key={stop.key}>
              {collapseMiddle && index === 1 ? (
                <>
                  <WorkspaceBreadcrumbSeparator className="@md/gh-browse:hidden" />
                  <WorkspaceBreadcrumbItem className="shrink-0 @md/gh-browse:hidden">
                    <span aria-hidden>…</span>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}
              {index > 0 ? (
                <WorkspaceBreadcrumbSeparator
                  {...(isMiddle ? { className: "hidden @md/gh-browse:flex" } : {})}
                />
              ) : null}
              <WorkspaceBreadcrumbItem
                current={isCurrent}
                className={cn(
                  isCurrent ? "min-w-0" : "max-w-36 shrink-0",
                  isMiddle && "hidden @md/gh-browse:flex",
                )}
              >
                {stop.fullLabel ? (
                  <SharedTooltipTrigger label={stop.fullLabel} render={item} />
                ) : (
                  item
                )}
              </WorkspaceBreadcrumbItem>
            </Fragment>
          );
        })}
      </WorkspaceBreadcrumb>
    </div>
  );
}

export function GitHubBrowser() {
  const search = useSearch({ from: "/_chat/pull-requests" });
  const navigate = useNavigate({ from: "/pull-requests" });
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const environmentId =
    environments.find((env) => env.environmentId === search.environmentId)?.environmentId ??
    primary;

  const urlState: GitHubBrowseUrlState = {
    view: search.view,
    repository: search.repository,
    revision: search.revision,
    page: search.page,
    branch: search.branch,
    commit: search.commit,
    path: search.path,
    trees: search.trees,
  };

  const go = (next: GitHubBrowseUrlState, targetEnvironmentId = environmentId ?? undefined) => {
    void navigate({
      to: "/pull-requests",
      search: browseSearch(next, targetEnvironmentId),
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="@container/gh-browse flex min-h-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="bg-background">
          <h1 className="shrink-0 px-2 py-1 text-sm font-medium text-foreground">GitHub</h1>
          <Link
            to="/pull-requests"
            search={readPullRequestListPreferences()}
            className="shrink-0 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <T>Pull requests</T>
          </Link>
        </WorkspacePageHeader>
        {environmentId ? (
          <RepositoryBrowser
            key={environmentId}
            environmentId={environmentId}
            urlState={urlState}
            onNavigate={go}
            onSelectEnvironment={(nextEnv) => go({}, nextEnv)}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
              <PullRequestListGhost rows={7} />
            </WorkspacePageContainer>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function RepositoryBrowser({
  environmentId,
  urlState,
  onNavigate,
  onSelectEnvironment,
}: {
  readonly environmentId: EnvironmentId;
  readonly urlState: GitHubBrowseUrlState;
  readonly onNavigate: (next: GitHubBrowseUrlState) => void;
  readonly onSelectEnvironment: (next: EnvironmentId) => void;
}) {
  const gt = useGT();
  const location = resolveGitHubBrowseLocation(urlState);
  const { input, trail, fileName } = location;
  const locationKey = JSON.stringify(input);
  const [filterState, setFilterState] = useState({ key: locationKey, value: "" });
  const filter = filterState.key === locationKey ? filterState.value : "";
  const setFilter = (value: string) => setFilterState({ key: locationKey, value });

  const projects = gitHubProjects(useProjects(), environmentId);
  const projectsByRepo = new Map(
    projects.map((project) => [project.repository.toLowerCase(), project] as const),
  );
  const linkedProject = input.repository
    ? projectsByRepo.get(input.repository.toLowerCase())
    : undefined;

  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);

  const data = result._tag === "Success" ? result.value : null;
  const allRows = data?.rows ?? [];
  const browseTreeRow =
    input.view === "changes" ? allRows.find((row) => row.kind === "tree") : undefined;
  const listSourceRows =
    input.view === "changes" && browseTreeRow
      ? allRows.filter((row) => row !== browseTreeRow)
      : allRows;
  const rows = data ? filterGitHubRows(listSourceRows, filter) : null;

  const repoOwners =
    input.view === "repositories" && rows
      ? new Set(
          rows
            .map((row) => splitGitHubRepository(row.name).owner)
            .filter((owner) => owner.length > 0),
        )
      : null;
  const singleRepoOwner = repoOwners && repoOwners.size === 1 ? [...repoOwners][0]! : null;

  const openStep = (row: GitHubRow) => {
    const next = gitHubNextUrlState(urlState, row);
    if (next) onNavigate(next);
  };

  const turnPage = (delta: number) => {
    const nextPage = Math.max(1, input.page + delta);
    onNavigate({ ...urlState, page: nextPage > 1 ? nextPage : undefined });
  };

  const filterPlaceholder =
    input.view === "repositories"
      ? gt`Filter repositories`
      : input.view === "branches"
        ? gt`Filter or open branch`
        : input.view === "commits"
          ? gt`Filter commits`
          : input.view === "changes"
            ? gt`Filter changed files`
            : gt`Filter files`;

  const commitLines = input.view === "changes" && data?.text ? data.text.split("\n") : null;
  const commitSubject = commitLines?.[0]?.trim() ?? "";
  const commitBody = commitLines ? commitLines.slice(1).join("\n").trim() : "";

  const isBlobView = input.view === "blob" && data?.text !== undefined;
  const showEmptyList =
    rows !== null &&
    input.view !== "blob" &&
    (!data?.notice || rows.length > 0) &&
    rows.length === 0;
  const showRows =
    rows !== null && input.view !== "blob" && (!data?.notice || rows.length > 0) && rows.length > 0;

  return (
    <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer
        width="expanded"
        className={cn("min-h-full gap-4", isBlobView && "h-full")}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {input.view === "branches" ? (
              <form
                className="flex min-w-0 basis-full items-center gap-2 @lg/gh-browse:basis-0 @lg/gh-browse:flex-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const branch = filter.trim() || "main";
                  onNavigate({
                    view: "commits",
                    repository: input.repository,
                    revision: branch,
                  });
                }}
              >
                <InputGroup className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
                  <InputGroupAddon>
                    <GitBranchIcon aria-hidden />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="text"
                    role="searchbox"
                    aria-label={gt`Branch name`}
                    placeholder={filterPlaceholder}
                    maxLength={1024}
                    value={filter}
                    onChange={(event) => setFilter(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && filter) {
                        event.stopPropagation();
                        setFilter("");
                      }
                    }}
                  />
                </InputGroup>
                <Button type="submit" variant="outline">
                  {filter.trim() ? gt`Open` : gt`Open main`}
                </Button>
              </form>
            ) : input.view !== "blob" ? (
              <div className="min-w-0 basis-full @lg/gh-browse:basis-0 @lg/gh-browse:flex-1">
                <InputGroup className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
                  <InputGroupAddon>
                    <SearchIcon aria-hidden />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="text"
                    role="searchbox"
                    aria-label={filterPlaceholder}
                    placeholder={filterPlaceholder}
                    value={filter}
                    onChange={(event) => setFilter(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && filter) {
                        event.stopPropagation();
                        setFilter("");
                      }
                    }}
                  />
                </InputGroup>
              </div>
            ) : null}

            {projects.length > 0 || input.repository ? (
              <GitHubRepositoryMenu
                projects={projects}
                currentRepository={input.repository}
                onSelect={(repository) =>
                  onNavigate(repository ? { view: "branches", repository } : {})
                }
              />
            ) : null}

            {input.repository ? (
              <Button
                variant="outline"
                render={
                  <Link
                    to="/pull-requests"
                    search={{
                      ...readPullRequestListPreferences(),
                      repository: input.repository,
                      ...(linkedProject ? { projectId: linkedProject.id, environmentId } : {}),
                    }}
                  />
                }
              >
                <PullRequestGlyph.pullRequest aria-hidden className="size-4" />
                <span className="hidden @md/gh-browse:inline">
                  <T>Pull requests</T>
                </span>
                <span className="@md/gh-browse:hidden">
                  <T>PRs</T>
                </span>
              </Button>
            ) : null}

            <GitHubServerMenu environmentId={environmentId} onSelect={onSelectEnvironment} />

            <Button
              size="icon"
              variant="outline"
              aria-label={gt`Refresh`}
              onClick={refresh}
              disabled={result.waiting}
            >
              <RefreshIcon size="md" refreshing={result.waiting} />
            </Button>
          </div>

          <GitHubBreadcrumbBar trail={trail} onNavigate={onNavigate} />
        </div>

        {result._tag === "Failure" ? (
          <Empty size="compact" role="alert">
            <EmptyMedia variant="icon">
              <BookMarkedIcon aria-hidden />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                <T>Couldn’t load GitHub</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Couldn’t load GitHub. Check your connection and account access, then refresh.</T>
              </EmptyDescription>
            </EmptyHeader>
            <Button size="sm" variant="outline" onClick={refresh} disabled={result.waiting}>
              <RefreshIcon size="sm" refreshing={result.waiting} />
              <T>Refresh</T>
            </Button>
          </Empty>
        ) : null}

        {result._tag === "Initial" ? (
          <PullRequestListGhost rows={7} ariaLabel={gt`Loading GitHub`} />
        ) : null}

        {data?.notice && !showRows ? (
          <Empty size="compact">
            <EmptyMedia variant="icon">
              <FileIcon aria-hidden />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyDescription>{data.notice}</EmptyDescription>
            </EmptyHeader>
            {trail.length > 1 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const parent = trail.at(-2);
                  if (parent) onNavigate(parent.state);
                }}
              >
                <ArrowLeftIcon aria-hidden className="size-3.5" />
                <T>Back</T>
              </Button>
            ) : null}
          </Empty>
        ) : null}

        {data?.notice && showRows ? (
          <div className="rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs text-warning-foreground">
            {data.notice}
          </div>
        ) : null}

        {input.view === "changes" && data ? (
          <div className="flex flex-col gap-2 pb-1">
            <div className="flex flex-col gap-2 @md/gh-browse:flex-row @md/gh-browse:items-start @md/gh-browse:justify-between @md/gh-browse:gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                {commitSubject ? (
                  <h2 className="wrap-break-word text-base font-medium leading-snug text-foreground">
                    {commitSubject}
                  </h2>
                ) : null}
                {commitBody ? (
                  <p className="whitespace-pre-wrap wrap-break-word text-xs leading-relaxed text-muted-foreground">
                    {commitBody}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <PullRequestCopyableCode
                  value={input.revision.slice(0, 8)}
                  target={{
                    target: "commit SHA",
                    unavailableMessage: msg(
                      "Clipboard API is unavailable while copying commit SHA.",
                    ),
                    failureMessage: msg("Failed to copy commit SHA to the clipboard."),
                  }}
                  copyLabel={gt`Copy commit SHA`}
                  copiedLabel={gt`Commit SHA copied`}
                  className="font-mono text-xs text-muted-foreground"
                />
                {browseTreeRow ? (
                  <Button size="sm" variant="outline" onClick={() => openStep(browseTreeRow)}>
                    <FolderIcon aria-hidden className="size-3.5" />
                    <T>Browse files</T>
                  </Button>
                ) : null}
              </div>
            </div>
            <Separator />
          </div>
        ) : null}

        {isBlobView ? (
          <GitHubBlobView
            fileName={fileName ?? input.revision.slice(0, 8)}
            sha={input.revision}
            text={data.text!}
          />
        ) : null}

        {showEmptyList ? (
          <Empty size="compact">
            <EmptyMedia variant="icon">
              {filter ? (
                <SearchIcon aria-hidden />
              ) : input.view === "branches" ? (
                <GitBranchIcon aria-hidden />
              ) : input.view === "tree" ? (
                <FolderIcon aria-hidden />
              ) : (
                <BookMarkedIcon aria-hidden />
              )}
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>{filter ? gt`No matches on this page.` : gt`No entries.`}</EmptyTitle>
            </EmptyHeader>
            {filter ? (
              <Button size="sm" variant="outline" onClick={() => setFilter("")}>
                <T>Clear filter</T>
              </Button>
            ) : null}
          </Empty>
        ) : null}

        {showRows ? (
          <div>
            {singleRepoOwner ? (
              <div className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70">
                <BookMarkedIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{singleRepoOwner}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground/50">
                  {rows.length}
                </span>
                <Separator className="min-w-2 flex-1" />
              </div>
            ) : null}

            {rows.map((row, index) => {
              const rowKey = `${row.kind}:${row.name}:${row.sha}`;
              const nextState = gitHubNextUrlState(urlState, row);

              if (input.view === "changes") {
                return (
                  <Fragment key={rowKey}>
                    {index > 0 ? <Separator /> : null}
                    <GitHubChangeRow
                      row={row}
                      onOpenFile={nextState ? () => onNavigate(nextState) : null}
                    />
                  </Fragment>
                );
              }

              if (input.view === "repositories") {
                const { owner, name } = splitGitHubRepository(row.name);
                const linked = projectsByRepo.get(row.name.toLowerCase());
                const projectDetail = linked ? projectDetailText(linked, name) : null;
                return (
                  <Fragment key={rowKey}>
                    {index > 0 ? <Separator /> : null}
                    <button
                      type="button"
                      onClick={() => openStep(row)}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <BookMarkedIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-baseline gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {name}
                          </span>
                          {!singleRepoOwner && owner ? (
                            <span className="truncate text-xs text-muted-foreground">{owner}</span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          {row.detail ? (
                            <span className="inline-flex shrink-0 items-center gap-1 font-mono">
                              <GitBranchIcon aria-hidden className="size-3" />
                              {row.detail}
                            </span>
                          ) : null}
                          {projectDetail ? (
                            <>
                              <span aria-hidden className="text-muted-foreground/50">
                                ·
                              </span>
                              <span className="truncate">{projectDetail}</span>
                            </>
                          ) : null}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {row.date ? <RelativeTimestamp isoDate={row.date} /> : null}
                        <ChevronRightIcon
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground/60"
                        />
                      </span>
                    </button>
                  </Fragment>
                );
              }

              if (input.view === "branches") {
                return (
                  <Fragment key={rowKey}>
                    {index > 0 ? <Separator /> : null}
                    <button
                      type="button"
                      onClick={() => openStep(row)}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <GitBranchIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 text-sm text-foreground">
                        <MiddleTruncate value={row.name} />
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {row.sha ? (
                          <code className="font-mono text-xs text-muted-foreground tabular-nums">
                            {row.sha.slice(0, 7)}
                          </code>
                        ) : null}
                        <ChevronRightIcon
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground/60"
                        />
                      </span>
                    </button>
                  </Fragment>
                );
              }

              if (input.view === "commits") {
                return (
                  <Fragment key={rowKey}>
                    {index > 0 ? <Separator /> : null}
                    <button
                      type="button"
                      onClick={() => openStep(row)}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <GitCommitHorizontalIcon
                        aria-hidden
                        className="mt-0.5 size-4 shrink-0 self-start text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm text-foreground @md/gh-browse:line-clamp-1">
                          {row.name}
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                          {row.detail ? (
                            <span className="min-w-0 truncate">{row.detail}</span>
                          ) : null}
                          <span className="ml-auto flex shrink-0 items-center gap-2 @md/gh-browse:hidden">
                            {row.sha ? (
                              <code className="font-mono tabular-nums">{row.sha.slice(0, 7)}</code>
                            ) : null}
                            {row.date ? <RelativeTimestamp isoDate={row.date} /> : null}
                          </span>
                        </span>
                      </span>
                      <span className="hidden shrink-0 items-center gap-3 @md/gh-browse:flex">
                        {row.sha ? (
                          <code className="font-mono text-xs text-muted-foreground tabular-nums">
                            {row.sha.slice(0, 7)}
                          </code>
                        ) : null}
                        {row.date ? <RelativeTimestamp isoDate={row.date} /> : null}
                        <ChevronRightIcon
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground/60"
                        />
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground/60 @md/gh-browse:hidden"
                      />
                    </button>
                  </Fragment>
                );
              }

              // Tree view
              const TreeIcon =
                row.kind === "tree"
                  ? FolderIcon
                  : row.kind === "submodule"
                    ? PackageIcon
                    : FileIcon;
              return (
                <Fragment key={rowKey}>
                  {index > 0 ? <Separator /> : null}
                  <button
                    type="button"
                    disabled={!nextState}
                    onClick={() => openStep(row)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left outline-none transition-colors enabled:hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
                  >
                    <TreeIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-sm text-foreground",
                        row.kind === "tree" && "font-medium",
                      )}
                    >
                      {row.name}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {row.sha ? (
                        <code className="hidden font-mono text-xs text-muted-foreground/70 tabular-nums @sm/gh-browse:inline">
                          {row.sha.slice(0, 7)}
                        </code>
                      ) : null}
                      {nextState ? (
                        <ChevronRightIcon
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground/60"
                        />
                      ) : null}
                    </span>
                  </button>
                </Fragment>
              );
            })}
          </div>
        ) : null}

        {data && (input.page > 1 || data.more) ? (
          <div className="mt-auto flex flex-col gap-3 pt-2">
            <Separator />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <Button
                size="sm"
                variant="outline"
                disabled={input.page === 1}
                onClick={() => turnPage(-1)}
              >
                <ChevronLeftIcon aria-hidden className="size-3.5" />
                <T>Previous</T>
              </Button>
              <span className="tabular-nums">
                <T>
                  Page <Var>{input.page}</Var>
                </T>
              </span>
              <Button size="sm" variant="outline" disabled={!data.more} onClick={() => turnPage(1)}>
                <T>Next</T>
                <ChevronRightIcon aria-hidden className="size-3.5" />
              </Button>
            </div>
          </div>
        ) : null}
      </WorkspacePageContainer>
    </div>
  );
}
