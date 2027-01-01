import * as Schema from "effect/Schema";
import ChatView from "../ChatView";
import { ThreadComputeClaim } from "./ThreadComputeClaim";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { threadHeldLabel, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { surveyRootRequestId } from "@t3tools/client-runtime/state/pending-user-input";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { statusShowsNextCheck } from "@t3tools/client-runtime/scheduled-task-next-check";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { workflowInlinePlain, workflowOneLine } from "@t3tools/client-runtime/workflows";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useEffect, useRef, useState, type ReactNode, type RefCallback } from "react";
import { useRouter } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import {
  isEveryProjectSelected,
  normalizeProjectSelection,
  projectSelectionIncludes,
  toggleAllProjects,
  toggleProjectSelection,
} from "@t3tools/client-runtime/state/home-project-selection";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  MessageSquareDotIcon,
  CircleStopIcon,
  Clock3Icon,
  FolderIcon,
  FolderPlusIcon,
  HomeIcon,
  LayersIcon,
  LoaderCircleIcon,
  PauseIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react";
import {
  LAST_USED_PROJECT_STORAGE_KEY,
  lastUsedProjectKeySchema,
  resolveDefaultProjectRef,
  useNewThreadHandler,
  type NewThreadHandler,
} from "../../hooks/useHandleNewThread";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatPredecessorTimeLabel } from "@t3tools/client-runtime/state/threadHistoryTime";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { sortScopedProjectsForSidebar, resolveSidebarThreadStatus } from "../Sidebar.logic";
import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { useThreadWaits } from "../../state/threadWaits";
import { HomeWaitingOnLine } from "./HomeWaitingOnLine";
import { liveWaitTargets } from "../WaitingOn.logic";
import { WAITING_STATUS_CLASS_NAME, WaitingStatusIcon } from "../WaitingStatusIcon";
import { openCommandPalette } from "../../commandPaletteBus";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { ProjectFavicon } from "../ProjectFavicon";
import { ComposerControl } from "../chat/ComposerControl";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { HomeParkedSections } from "./HomeParkedSections";
import { HomeHeaderBar } from "./HomeHeaderBar";
import { HomeCardActions } from "./HomeCardActions";
import { HomeSinceFeed } from "./HomeSinceFeed";
import { HomeStepBar } from "./HomeStepBar";
import { useChecklistSnapshots } from "../../state/checklist";
import {
  buildHomeThreadTitleIndex,
  deriveHomeSinceFeed,
  formatHomeContextTokens,
  groupHomeNeedsByPriority,
  homeContextLabel,
  homeOnePageSection,
  homeStepProgress,
  homeWaitingOnSubagentTitle,
  isHomeAskMarkable,
  partitionHomeNeedsRead,
  resolveHomeOpenTarget,
  type HomeOnePageSection,
} from "@t3tools/client-runtime/state/homeOnePage";
import { SidebarUsage } from "../sidebar/SidebarUsage";
import {
  deriveHomeParkedThreads,
  homeChainEntryLabel,
  homeChainToggleLabel,
} from "@t3tools/client-runtime/state/homeDashboard";
import {
  countHomeRows,
  deriveHomeRows,
  formatHomeDuration,
  formatHomeTimeLabel,
  homeComposerProjectRef,
  homeClockLabel,
  homeCountSegments,
  homeDurationMinutes,
  homeThreadWasStopped,
  homeThreadRef,
  homeTimeIsWaiting,
  type HomeRow,
  type HomeCounts,
  type HomeSection,
} from "./Home.logic";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadNextChecks } from "../sidebar/useThreadNextChecks";
import { useThreadHasUnsentDraft } from "../../composerDraftStore";
import { T, Var, useGT, useMessages } from "gt-react";

const sectionColors: Record<HomeSection, string> = {
  needs: "text-warning-foreground",
  waiting: "text-muted-foreground",
  done: "text-foreground",
  wrapped: "text-muted-foreground",
  running: "text-info-foreground",
};
/** Rows whose project is no longer listed (archived or still loading). */
const OTHER_PROJECTS_KEY = "__other__";

const PROJECT_SELECTION_STORAGE_KEY = "t3code:home-project-selection:v1";
const projectSelectionSchema = Schema.Array(Schema.String);
const NO_PROJECTS: ReadonlyArray<string> = [];
const SHOW_FINISHED_CHECKLIST_STORAGE_KEY = "t3code:home-checklist-show-finished:v1";
const feedSeenAtSchema = Schema.NullOr(Schema.String);
const FEED_SEEN_STORAGE_KEY = "t3code:home-feed-seen-at:v1";
const CHECKLIST_VIEW_STORAGE_KEY = "t3code:home-checklist-view:v1";
const checklistViewSchema = Schema.Literals(["now", "workstream"]);

function projectKeyOf(project: EnvironmentProject): string {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

const ROW_CLICK_IGNORED =
  "button, a, input, textarea, select, label, [role='button'], [role='menuitem'], [data-home-no-open]";

/** A click opens the thread unless it lands on a control, or is a text selection. */
function shouldOpenFromRowClick(row: HTMLElement, target: EventTarget): boolean {
  if (!(target instanceof Element) || !row.contains(target)) return false;
  if (target.closest(ROW_CLICK_IGNORED) !== null) return false;
  return window.getSelection()?.toString() === "";
}

export function HomeView() {
  const listRef = useRef<HTMLDivElement>(null);
  const attachComposer = useStableCallback((host: HTMLDivElement | null) => {
    const list = listRef.current;
    if (!host || !list) return;
    const stop = observeResize(host, () => {
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight <= 1;
      list.style.setProperty("--home-composer-height", `${host.offsetHeight}px`);
      if (atEnd) list.scrollTop = list.scrollHeight;
    });
    return () => {
      stop();
      list.style.removeProperty("--home-composer-height");
    };
  });
  const resolveMessage = useMessages();
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const threadTitles = buildHomeThreadTitleIndex(threads);
  const providersByEnvironment = useEnvironmentProviders();
  // The minute tick is a UTC "YYYY-MM-DDTHH:mm" string; without the zone, Date.parse reads it
  // as local time and every age shifts by the UTC offset.
  const now = `${useNowMinute()}:00.000Z`;
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const delegatedUnderParent = useDelegatedUnderParent();
  const waits = useThreadWaits();
  const rows = deriveHomeRows({
    threads,
    projects,
    now,
    lastVisitedAt: null,
    delegatedUnderParent,
    waits,
  });
  const counts = countHomeRows(rows);
  const parked = deriveHomeParkedThreads({ threads, now, delegatedUnderParent });
  const parkedProjectNames = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const [storedSelection, setProjectSelection] = useLocalStorage(
    PROJECT_SELECTION_STORAGE_KEY,
    NO_PROJECTS,
    projectSelectionSchema,
  );
  const [checklistShowFinished, setChecklistShowFinished] = useLocalStorage(
    SHOW_FINISHED_CHECKLIST_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [checklistView, setChecklistView] = useLocalStorage(
    CHECKLIST_VIEW_STORAGE_KEY,
    "now",
    checklistViewSchema,
  );
  const [feedSeenAt, setFeedSeenAt] = useLocalStorage(
    FEED_SEEN_STORAGE_KEY,
    null,
    feedSeenAtSchema,
  );
  const [query, setQuery] = useState("");
  const [questionTextByThread, setQuestionTextByThread] = useState<Record<string, string>>({});
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});
  // The app-wide last-used project (also written when a thread or draft opens), so the
  // Home composer preselects the project used last.
  const [lastUsedProjectKey, setLastUsedProjectKey] = useLocalStorage(
    LAST_USED_PROJECT_STORAGE_KEY,
    null,
    lastUsedProjectKeySchema,
  );
  const router = useRouter();
  const { settleThread, markThreadAsksRead } = useThreadActions();
  const [readRowOpen, setReadRowOpen] = useState(false);
  const { scratchEnvironmentId, openScratchProject } = useScratchProject();
  const { environments } = useEnvironments();
  // Recognise the scratch ("No project") project from the server config even while the
  // environment reconnects, as the sidebar does; creating one still needs a live connection.
  const scratchRootByEnvironment = new Map(
    environments.map((environment) => [
      environment.environmentId,
      environment.serverConfig?.scratchWorkspaceRoot ?? null,
    ]),
  );
  const isScratch = (project: EnvironmentProject) =>
    isScratchProject(project, scratchRootByEnvironment.get(project.environmentId));
  const activeProjects = projects.filter((project) => project.archivedAt == null);
  const sortedProjects = sortScopedProjectsForSidebar(activeProjects, threads, "updated_at");
  // "No project" (the scratch project) always comes last.
  const namedProjects = sortedProjects.filter((project) => !isScratch(project));
  const scratchProject = sortedProjects.find((project) => isScratch(project)) ?? null;
  const orderedProjects = scratchProject ? [...namedProjects, scratchProject] : namedProjects;
  const scratchTargetEnvironmentId = scratchEnvironmentId(null);
  const canPickNoProject = scratchProject !== null || scratchTargetEnvironmentId !== null;
  const knownProjectKeys = new Set(orderedProjects.map(projectKeyOf));
  const rowProjectKey = (row: HomeRow) =>
    knownProjectKeys.has(row.projectKey) ? row.projectKey : OTHER_PROJECTS_KEY;

  const onQuestionText = (key: string, text: string) => {
    setQuestionTextByThread((current) =>
      current[key] === text ? current : { ...current, [key]: text },
    );
  };

  const search = query.trim().toLocaleLowerCase();
  const pillKeys = [
    ...orderedProjects
      .filter((project) => rows.some((row) => row.projectKey === projectKeyOf(project)))
      .map(projectKeyOf),
    ...(rows.some((row) => rowProjectKey(row) === OTHER_PROJECTS_KEY) ? [OTHER_PROJECTS_KEY] : []),
  ];
  // A project that left the list (archived, removed) must not leave the list filtered to nothing.
  const projectSelection = normalizeProjectSelection(storedSelection, pillKeys);
  const projectsFiltered = projectSelection.length > 0;
  const candidates = rows.filter((row) =>
    projectSelectionIncludes(projectSelection, rowProjectKey(row)),
  );
  const visible = candidates.filter((row) => {
    if (!search) return true;
    const key = threadKey({ environmentId: row.thread.environmentId, threadId: row.thread.id });
    const haystack = [row.thread.title, row.projectName, questionTextByThread[key] ?? ""]
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes(search);
  });
  const requestedItem = (router.state.location.search as { item?: unknown }).item;
  const deepLinkedItem = typeof requestedItem === "string" ? requestedItem : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the DOM node of a notification deep link into view
  useEffect(() => {
    if (!deepLinkedItem) return;
    document
      .querySelector<HTMLElement>(`[data-home-item="${encodeURIComponent(deepLinkedItem)}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [deepLinkedItem]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- document listener for the "/" search shortcut while Home is mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        /INPUT|TEXTAREA/.test(active?.tagName ?? "") ||
        active?.isContentEditable === true
      )
        return;
      event.preventDefault();
      document.querySelector<HTMLInputElement>('[aria-label="Search Home"]')?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // The last-used project wins; otherwise the first named project in sidebar order.
  const composerProjectRef =
    homeComposerProjectRef(activeProjects, lastUsedProjectKey) ??
    resolveDefaultProjectRef(namedProjects, projectOrder, null);
  const composerProject = composerProjectRef
    ? (activeProjects.find(
        (project) =>
          project.environmentId === composerProjectRef.environmentId &&
          project.id === composerProjectRef.projectId,
      ) ?? null)
    : null;
  const chooseNoProject = async () => {
    const project =
      scratchProject ??
      (scratchTargetEnvironmentId !== null
        ? await openScratchProject(scratchTargetEnvironmentId)
        : null);
    if (project) setLastUsedProjectKey(projectKeyOf(project));
  };

  const pill = (input: {
    key: string;
    label: string;
    icon: ReactNode;
    count?: number;
    selected: boolean;
    onToggle: () => void;
  }) => (
    <Button
      key={input.key}
      size="sm-pill"
      variant={input.selected ? "selected" : "secondary"}
      aria-pressed={input.selected}
      onClick={input.onToggle}
    >
      {input.icon}
      {input.label}
      {input.count === undefined ? null : (
        <span className="text-muted-foreground tabular-nums">{input.count}</span>
      )}
    </Button>
  );
  const projectPill = (key: string, label: string, icon: ReactNode, count: number) =>
    pill({
      key,
      label,
      icon,
      count,
      selected: projectSelection.includes(key),
      onToggle: () => setProjectSelection(toggleProjectSelection(projectSelection, key)),
    });
  // The checklist filters by project title. "Other projects" and an all-pills selection have no
  // title list that covers them, so they list every project, like an empty selection.
  const selectedPillProjects = orderedProjects.filter((project) =>
    projectSelection.includes(projectKeyOf(project)),
  );
  const selectedProjectTitles =
    projectSelection.includes(OTHER_PROJECTS_KEY) ||
    selectedPillProjects.length === orderedProjects.length
      ? []
      : selectedPillProjects.map((project) => project.title);
  const checklistEnvironmentIds = [...new Set(environments.map((entry) => entry.environmentId))];
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const nextCheckByThreadKey = useThreadNextChecks({
    environmentIds: checklistEnvironmentIds,
    now,
    timestampFormat,
    resolve: resolveMessage,
  });
  const otherRowsCount = rows.filter((row) => rowProjectKey(row) === OTHER_PROJECTS_KEY).length;
  const onePageRows = (section: HomeOnePageSection) =>
    visible.filter((row) => homeOnePageSection(row) === section);
  const { unread: unreadNeedsRows, read: readNeedsRows } = partitionHomeNeedsRead(
    onePageRows("needs"),
  );
  const needsGroups = groupHomeNeedsByPriority(unreadNeedsRows, resolveMessage);
  const markAsksRead = (targets: ReadonlyArray<HomeRow>) =>
    void markThreadAsksRead(
      targets.flatMap((row) =>
        row.thread.homeAskKey == null
          ? []
          : [{ target: homeThreadRef(row.thread), askKey: row.thread.homeAskKey }],
      ),
    );
  const markAsksUnread = (targets: ReadonlyArray<HomeRow>) =>
    void markThreadAsksRead(
      targets.map((row) => ({ target: homeThreadRef(row.thread), askKey: null })),
    );
  const checklistSnapshots = useChecklistSnapshots(checklistEnvironmentIds);
  const feedEntries = deriveHomeSinceFeed({
    threads,
    checklist: checklistSnapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot?.state === "ok" ? snapshot.items.map((item) => ({ environmentId, item })) : [],
    ),
    seenAt: feedSeenAt,
    now,
    delegatedUnderParent,
    resolve: resolveMessage,
  }).filter((entry) => {
    if (entry.thread === null) return true;
    const key = scopedProjectKey(
      scopeProjectRef(entry.thread.environmentId, entry.thread.projectId),
    );
    return projectSelectionIncludes(
      projectSelection,
      knownProjectKeys.has(key) ? key : OTHER_PROJECTS_KEY,
    );
  });
  const openThreadShell = (thread: EnvironmentThreadShell) =>
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: thread.environmentId, threadId: thread.id },
    });
  const renderCard = (row: HomeRow, readRow = false) => {
    const key = threadKey({ environmentId: row.thread.environmentId, threadId: row.thread.id });
    const provider = providersByEnvironment
      .get(row.thread.environmentId)
      ?.find((entry) => entry.instanceId === row.thread.providerInstanceId);
    return (
      <HomeRowCard
        key={key}
        itemKey={key}
        row={row}
        now={now}
        nextCheckText={
          nextCheckByThreadKey.get(
            scopedThreadKey(scopeThreadRef(row.thread.environmentId, row.thread.id)),
          ) ?? null
        }
        subagentTitle={homeWaitingOnSubagentTitle(row.thread, threadTitles)}
        projectLabel={row.projectName}
        providerIcon={
          <ProviderInstanceIcon
            driverKind={provider?.driver ?? ProviderDriverKind.make("codex")}
            displayName={provider?.displayName ?? String(row.thread.providerInstanceId)}
            size="compact"
          />
        }
        onOpen={openThreadShell}
        onSettle={() => void settleThread(homeThreadRef(row.thread))}
        markRead={
          row.section === "needs" && !readRow && isHomeAskMarkable(row.thread)
            ? (target) => markAsksRead([target])
            : undefined
        }
        markUnread={readRow ? (target) => markAsksUnread([target]) : undefined}
        expanded={expandedItems[key] ?? deepLinkedItem === key}
        onExpandedChange={(open) => setExpandedItems((current) => ({ ...current, [key]: open }))}
      />
    );
  };
  const renderBlock = (input: {
    section: Exclude<HomeOnePageSection, "needs">;
    label: string;
    color: string;
  }) => {
    const items = onePageRows(input.section);
    if (items.length === 0) return null;
    const projectGroups: Array<{
      project: EnvironmentProject | null;
      rows: ReadonlyArray<HomeRow>;
    }> = orderedProjects
      .map((project) => ({
        project: project as EnvironmentProject | null,
        rows: items.filter((row) => row.projectKey === projectKeyOf(project)),
      }))
      .filter((group) => group.rows.length > 0);
    const otherRows = items.filter((row) => rowProjectKey(row) === OTHER_PROJECTS_KEY);
    if (otherRows.length > 0) projectGroups.push({ project: null, rows: otherRows });
    return (
      <section key={input.section} aria-labelledby={`home-${input.section}`}>
        <h2
          id={`home-${input.section}`}
          className={cn("mb-2 flex items-center gap-2 text-sm font-semibold", input.color)}
        >
          {input.label}
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
            {items.length}
          </span>
        </h2>
        <div className="space-y-3">
          {projectGroups.map((group) => {
            const project = group.project;
            const age = Math.max(
              ...group.rows.map((row) => homeDurationMinutes(row.thread, now, row.wait)),
            );
            const timing =
              group.rows.length >= 2 && input.section === "running"
                ? `longest running ${formatHomeDuration(age)}`
                : null;
            return (
              <div key={project ? projectKeyOf(project) : OTHER_PROJECTS_KEY}>
                <div className="mb-1.5 flex min-h-6 items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
                  {project ? (
                    <ProjectFavicon project={project} className="size-4 shrink-0" />
                  ) : (
                    <FolderIcon className="size-4 shrink-0" />
                  )}
                  <span>{project?.title ?? gt`Other projects`}</span>
                  <span className={`tabular-nums ${input.color}`}>{group.rows.length}</span>
                  {timing ? <span className="ml-auto tabular-nums">{timing}</span> : null}
                </div>
                <div className="space-y-2">{group.rows.map((row) => renderCard(row))}</div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {search ? (
        <div className="sr-only" aria-live="polite">
          <T>
            <Var>{visible.length}</Var> Home results
          </T>
        </div>
      ) : null}
      {search
        ? rows
            .filter((row) => row.section === "needs")
            .map((row) => (
              <HomeQuestionIndex
                key={threadKey({
                  environmentId: row.thread.environmentId,
                  threadId: row.thread.id,
                })}
                row={row}
                onText={onQuestionText}
              />
            ))
        : null}
      <HomeHeaderBar
        checklist={{
          environmentIds: checklistEnvironmentIds,
          projectTitles: selectedProjectTitles,
          showFinished: checklistShowFinished,
          onShowFinishedChange: setChecklistShowFinished,
          mode: checklistView,
          onModeChange: setChecklistView,
          threads,
          onOpenThread: (thread) =>
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: thread.environmentId, threadId: thread.id },
            }),
        }}
      />
      <header className="shrink-0 px-6 pt-5">
        <div className="mx-auto w-full max-w-(--chat-content-max-width)">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Home</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                <HomeCountSummary counts={counts} doneLabel={gt`new since you looked`} />
              </p>
            </div>
            <label className="flex h-8 w-full max-w-58 items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 text-sm text-muted-foreground focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring sm:w-58">
              <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
              <input
                aria-label={gt`Search Home`}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={gt`Search Home`}
                className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              />
              <kbd className="rounded border border-border/70 px-1 text-2xs leading-4">/</kbd>
            </label>
          </div>
          <div
            className="mt-4 flex flex-wrap gap-2"
            role="group"
            aria-label={gt`Filter by project`}
          >
            {pill({
              key: "all",
              label: gt`All`,
              icon: null,
              count: rows.length,
              selected: isEveryProjectSelected(projectSelection, pillKeys),
              onToggle: () => setProjectSelection(toggleAllProjects(projectSelection, pillKeys)),
            })}
            {orderedProjects
              .filter((project) => rows.some((row) => row.projectKey === projectKeyOf(project)))
              .map((project) =>
                projectPill(
                  projectKeyOf(project),
                  project.title,
                  <ProjectFavicon project={project} className="size-4" />,
                  rows.filter((row) => row.projectKey === projectKeyOf(project)).length,
                ),
              )}
            {otherRowsCount > 0
              ? projectPill(
                  OTHER_PROJECTS_KEY,
                  "Other projects",
                  <FolderIcon className="size-4" />,
                  otherRowsCount,
                )
              : null}
          </div>
        </div>
      </header>
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto px-6 pb-(--home-composer-height) pt-6 scrollbar-gutter-both"
      >
        <div className="mx-auto w-full max-w-(--chat-content-max-width) space-y-7 pb-16">
          {visible.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {search || projectsFiltered ? gt`Nothing matches.` : gt`Nothing on Home right now.`}
            </p>
          ) : null}
          {needsGroups.length > 0 || readNeedsRows.length > 0 ? (
            <section aria-labelledby="home-needs">
              <h2
                id="home-needs"
                className="mb-2 flex items-center gap-2 text-sm font-semibold text-warning-foreground"
              >
                <T>Needs you</T>
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                  {unreadNeedsRows.length}
                </span>
              </h2>
              <div className="space-y-3">
                {needsGroups.map((group) => {
                  const age = Math.max(
                    ...group.rows.map((row) => homeDurationMinutes(row.thread, now, row.wait)),
                  );
                  const markableRows = group.rows.filter((row) => isHomeAskMarkable(row.thread));
                  return (
                    <div key={group.priority} data-home-priority={group.priority}>
                      <div className="mb-1.5 flex min-h-6 flex-wrap items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
                        <span className="shrink-0 rounded-full border border-warning/32 bg-warning-surface px-2 py-0.5 text-2xs font-semibold text-warning-foreground">
                          {group.label}
                        </span>
                        <span className="min-w-0 flex-1 basis-0 truncate max-sm:hidden">
                          {group.hint}
                        </span>
                        {group.rows.length >= 2 ? (
                          <span className="ml-auto shrink-0 tabular-nums">
                            <T>
                              oldest waiting <Var>{formatHomeDuration(age)}</Var>
                            </T>
                          </span>
                        ) : null}
                        {markableRows.length >= 1 ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            className={
                              group.rows.length >= 2
                                ? "shrink-0 max-sm:ml-auto"
                                : "ml-auto shrink-0"
                            }
                            onClick={() => markAsksRead(markableRows)}
                          >
                            <T>Mark all as read</T>
                          </Button>
                        ) : null}
                      </div>
                      <div className="space-y-2">{group.rows.map((row) => renderCard(row))}</div>
                    </div>
                  );
                })}
                {readNeedsRows.length > 0 ? (
                  <div data-home-read-row>
                    <button
                      type="button"
                      aria-expanded={readRowOpen}
                      onClick={() => setReadRowOpen((open) => !open)}
                      className="flex min-h-6 w-full items-center gap-1.5 px-0.5 text-left text-xs text-muted-foreground hover:text-foreground"
                    >
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 transition-transform",
                          !readRowOpen && "-rotate-90",
                        )}
                      />
                      <T>
                        Read (<Var>{readNeedsRows.length}</Var>)
                      </T>
                    </button>
                    {readRowOpen ? (
                      <div className="mt-1.5 space-y-2">
                        {readNeedsRows.map((row) => renderCard(row, true))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}
          {renderBlock({
            section: "finished",
            label: gt`New replies, not looked at`,
            color: "text-foreground",
          })}
          <HomeSinceFeed
            entries={feedEntries}
            nowMs={Date.parse(now)}
            seenLabel={
              feedSeenAt === null ? null : homeClockLabel(feedSeenAt, undefined, timestampFormat)
            }
            projectName={(thread) =>
              parkedProjectNames.get(`${thread.environmentId}:${thread.projectId}`) ?? null
            }
            onOpen={(thread) => openThreadShell(resolveHomeOpenTarget(threads, thread))}
            onMarkSeen={() => setFeedSeenAt(new Date().toISOString())}
          />
          {renderBlock({
            section: "progress",
            label: gt`Features in progress`,
            color: "text-info-foreground",
          })}
          {renderBlock({ section: "running", label: gt`Running`, color: "text-info-foreground" })}
          {renderBlock({
            section: "wrapped",
            label: gt`Wrapped up`,
            color: "text-muted-foreground",
          })}
          <HomeParkedSections
            parked={parked}
            now={now}
            projectNames={parkedProjectNames}
            onOpen={(thread) =>
              void router.navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: thread.environmentId, threadId: thread.id },
              })
            }
          />
          <SidebarUsage tone="page" />
        </div>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-6 bg-background"
      />
      <div className="pointer-events-none absolute inset-0 z-30">
        {composerProject ? (
          <HomeThreadComposer
            key={projectKeyOf(composerProject)}
            project={composerProject}
            hostRef={attachComposer}
            projectControl={
              <HomeProjectPicker
                projects={namedProjects}
                selected={composerProject}
                selectedIsScratch={isScratch(composerProject)}
                canPickNoProject={canPickNoProject}
                onSelect={(project) => setLastUsedProjectKey(projectKeyOf(project))}
                onSelectNoProject={() => void chooseNoProject()}
              />
            }
          />
        ) : null}
      </div>
    </main>
  );
}

function HomeCountSummary({
  counts,
  doneLabel,
}: {
  counts: ReturnType<typeof countHomeRows>;
  doneLabel: string;
}) {
  const resolveMessage = useMessages();
  return (
    <>
      {homeCountSegments(counts, { done: doneLabel }, resolveMessage).map((segment, index) => (
        <span key={segment.section}>
          {index > 0 ? " · " : null}
          <span className={sectionColors[segment.section]}>{segment.text}</span>
        </span>
      ))}
    </>
  );
}

/** The sidebar's unsent-draft mark: the yellow pen, with its label. */
function HomeDraftTag() {
  const gt = useGT();
  return (
    <span
      aria-label={gt`Unsent draft`}
      className="inline-flex shrink-0 items-center gap-1 text-2xs font-semibold text-warning-foreground"
    >
      <SquarePenIcon aria-hidden className="size-3 shrink-0" />
      <T>Draft</T>
    </span>
  );
}

/** A queue of only held runs: nothing runs, so the row says Held instead of looking busy. */
function HomeHeldTag(props: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-semibold text-muted-foreground">
      <PauseIcon aria-hidden className="size-3 shrink-0" />
      {props.label}
    </span>
  );
}

function HomeRowCard({
  itemKey,
  row,
  now,
  nextCheckText,
  subagentTitle,
  projectLabel,
  providerIcon,
  onOpen,
  onSettle,
  markRead,
  markUnread,
  expanded,
  onExpandedChange,
}: {
  itemKey: string;
  row: HomeRow;
  markRead?: ((row: HomeRow) => void) | undefined;
  markUnread?: ((row: HomeRow) => void) | undefined;
  now: string;
  /** "Next check 11:05 AM" from a scheduled task bound to this thread (D589); shown while idle. */
  nextCheckText: string | null;
  /** The subagent this thread waits on, when no resolved wait names a target. */
  subagentTitle: string | null;
  projectLabel: string;
  providerIcon: ReactNode;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onSettle: () => void;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const [chainOpen, setChainOpen] = useState(false);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const { thread } = row;
  const hasUnsentDraft = useThreadHasUnsentDraft(homeThreadRef(thread));
  const status = resolveSidebarThreadStatus(thread, row.wait);
  const stopped = homeThreadWasStopped(thread);
  // "waiting 12 min" is the same Waiting as the sidebar and header: their icon and colour.
  const waiting = homeTimeIsWaiting(thread, row.wait);
  const timeColor =
    status === "failed"
      ? "text-error-foreground"
      : waiting
        ? WAITING_STATUS_CLASS_NAME
        : row.section === "needs"
          ? "text-warning-foreground"
          : row.section === "running"
            ? "text-info-foreground"
            : stopped ||
                row.section === "wrapped" ||
                (row.section === "done" &&
                  thread.lastVisitedAt != null &&
                  Date.parse(thread.lastVisitedAt) >=
                    Date.parse(thread.latestRun?.completedAt ?? thread.updatedAt))
              ? "text-muted-foreground"
              : "text-foreground";
  const TimeIcon = waiting
    ? WaitingStatusIcon
    : row.section === "needs"
      ? Clock3Icon
      : stopped || status === "failed"
        ? CircleStopIcon
        : row.section === "wrapped"
          ? CircleCheckIcon
          : row.section === "done"
            ? MessageSquareDotIcon
            : LoaderCircleIcon;
  const heldLabel = threadHeldLabel(thread);
  // Idle cards show their next scheduled check (D589) beside the summary; the time keeps its slot.
  const shownNextCheck =
    nextCheckText !== null && row.section !== "needs" && statusShowsNextCheck(status)
      ? nextCheckText
      : null;
  const title = thread.title || "New thread";
  const stepProgress = row.section === "running" ? homeStepProgress(thread) : null;
  const contextLabel = stepProgress === null ? null : homeContextLabel(thread);
  const summary =
    (row.section === "done" && thread.homeDoneText ? workflowOneLine(thread.homeDoneText) : null) ??
    thread.goal?.objective ??
    (row.section === "running" ? (thread.latestRun?.providerStartingLabel ?? null) : null);
  const chainToggle =
    homeChainToggleLabel(row) !== null ? (
      <button
        type="button"
        aria-expanded={chainOpen}
        onClick={() => setChainOpen((open) => !open)}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/70 px-1.5 py-px text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <LayersIcon className="size-3" aria-hidden="true" />
        {homeChainToggleLabel(row)}
        <ChevronDownIcon className={cn("size-3", chainOpen && "rotate-180")} aria-hidden="true" />
      </button>
    ) : null;
  const time = (
    <span className={cn("flex shrink-0 items-center gap-1.5 text-xs tabular-nums", timeColor)}>
      <TimeIcon className="size-3.5" aria-hidden="true" />
      {formatHomeTimeLabel(thread, now, undefined, row.wait, row.section, timestampFormat)}
    </span>
  );

  return (
    <article
      data-home-item={encodeURIComponent(itemKey)}
      tabIndex={0}
      onClick={(event) => {
        if (shouldOpenFromRowClick(event.currentTarget, event.target)) onOpen(thread);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) onOpen(thread);
      }}
      data-home-read={markUnread ? "true" : undefined}
      className={cn(
        "@container cursor-pointer rounded-xl border border-border/70 px-3.5 py-3 outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        // A read ask stays listed but recedes, like the other quiet rows.
        markUnread && "opacity-55",
      )}
    >
      {row.section === "needs" ? (
        <>
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {providerIcon}
            <ThreadComputeClaim environmentId={thread.environmentId} threadId={thread.id} />
            <span className="min-w-0 truncate">
              {projectLabel} · {title}
            </span>
            {hasUnsentDraft ? <HomeDraftTag /> : null}
            {row.waitingCount ? (
              <span className="shrink-0 rounded-full border border-warning/40 px-2 py-0.5 text-2xs text-warning-foreground">
                {row.waitingCount}{" "}
                {row.waitingCount === 1 ? gt`thread waiting on this` : gt`threads waiting on this`}
              </span>
            ) : null}
            {chainToggle}
            <span className="ml-auto" />
            {time}
          </div>
          <HomeNeedsPanel
            thread={thread}
            askText={thread.homeAskText}
            onOpen={() => onOpen(thread)}
            onSettle={onSettle}
            onMarkRead={markRead ? () => markRead(row) : undefined}
            onMarkUnread={markUnread ? () => markUnread(row) : undefined}
            expanded={expanded}
            onExpandedChange={onExpandedChange}
          />
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2">
            {providerIcon}
            <ThreadComputeClaim environmentId={thread.environmentId} threadId={thread.id} />
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</span>
            {hasUnsentDraft ? <HomeDraftTag /> : null}
            {heldLabel === null ? null : <HomeHeldTag label={heldLabel} />}
            {chainToggle}
            <span className="ml-auto" />
            {stepProgress ? (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                step {stepProgress.current} of {stepProgress.total}
              </span>
            ) : (
              time
            )}
          </div>
          {stepProgress ? (
            <div className="mt-2">
              <HomeStepBar progress={stepProgress} />
            </div>
          ) : null}
          <div className="mt-1 flex min-h-6 items-center gap-3 ps-6 @max-[40rem]:flex-wrap">
            {row.wait?.waiting === true ? (
              <HomeWaitingOnLine thread={thread} wait={row.wait} />
            ) : row.section === "running" &&
              row.wait !== undefined &&
              liveWaitTargets(row.wait).length > 0 ? (
              <HomeWaitingOnLine thread={thread} wait={row.wait} alsoRunning />
            ) : row.wait === undefined && row.section === "waiting" && row.waitingOn ? (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                <T>Waiting on</T>{" "}
                <a
                  className="text-primary underline underline-offset-2"
                  href={`/${encodeURIComponent(row.waitingOn.environmentId)}/${encodeURIComponent(row.waitingOn.threadId)}`}
                >
                  {row.waitingOn.title}
                </a>
                {row.waitingOnNeedsYou ? (
                  <span className="text-warning-foreground">
                    <T> → needs you</T>
                  </span>
                ) : null}
                {row.thread.homeAutoWaitActive ? (
                  <span className="ml-1 text-muted-foreground">auto</span>
                ) : null}
              </span>
            ) : subagentTitle !== null ? (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                <T>
                  Waiting on subagent{" "}
                  <Var>
                    <span className="text-foreground">{subagentTitle}</span>
                  </Var>
                </T>
              </span>
            ) : stepProgress ? (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                <T>
                  Now: <Var>{stepProgress.steps[stepProgress.current - 1]?.text}</Var>
                </T>
              </span>
            ) : (
              <span
                className={cn(
                  "min-w-0 flex-1 text-xs text-muted-foreground",
                  row.section !== "done" && "truncate",
                )}
              >
                {summary}
              </span>
            )}
            {shownNextCheck === null ? null : (
              <span
                data-next-check=""
                className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground"
              >
                <CalendarClockIcon className="size-3" aria-hidden="true" />
                {shownNextCheck}
              </span>
            )}
            {contextLabel ? (
              <span
                aria-label={gt`Context ${{ homeContextTokens: formatHomeContextTokens(thread.homeContextTokens ?? 0) }} tokens`}
                className={cn(
                  "shrink-0 text-xs tabular-nums",
                  contextLabel.tone === "critical"
                    ? "text-error-foreground"
                    : contextLabel.tone === "warn"
                      ? "text-warning-foreground"
                      : "text-muted-foreground",
                )}
              >
                {contextLabel.text}
              </span>
            ) : null}
            <HomeCardActions
              variant={row.section === "done" || row.section === "wrapped" ? "settle" : "open"}
              threadRef={homeThreadRef(thread)}
              onOpen={() => onOpen(thread)}
              onSettle={onSettle}
            />
          </div>
        </>
      )}
      {chainOpen ? (
        <ul className="mt-2 space-y-0.5 border-t border-border/70 pt-2 text-xs text-muted-foreground">
          {row.predecessors.map((previous) => {
            const entry = homeChainEntryLabel(previous, resolveMessage);
            const when = formatPredecessorTimeLabel(previous, now, undefined, resolveMessage);
            return (
              <li key={previous.id}>
                <button
                  type="button"
                  className="block w-full py-0.5 text-left hover:text-foreground"
                  onClick={() => onOpen(previous)}
                >
                  <span className="block truncate">
                    {entry.finishing ? (
                      <span className="inline-flex items-center gap-1">
                        <LoaderCircleIcon className="size-3" aria-hidden="true" />
                        {entry.text}
                      </span>
                    ) : (
                      <>{entry.text}</>
                    )}
                  </span>

                  <span
                    className="block whitespace-pre-line tabular-nums text-muted-foreground/70"
                    data-testid="home-chain-time"
                  >
                    {when}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}

type ProjectPickerItem =
  | { value: string; label: string; action: "project"; project: EnvironmentProject }
  | { value: string; label: string; action: "none" | "add"; project: null };

const NO_PROJECT_VALUE = "__none__";
const ADD_PROJECT_VALUE = "__add__";

function HomeProjectPicker({
  projects,
  selected,
  selectedIsScratch,
  canPickNoProject,
  onSelect,
  onSelectNoProject,
}: {
  projects: ReadonlyArray<EnvironmentProject>;
  selected: EnvironmentProject;
  selectedIsScratch: boolean;
  canPickNoProject: boolean;
  onSelect: (project: EnvironmentProject) => void;
  onSelectNoProject: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const items: ProjectPickerItem[] = [
    ...projects.map((project) => ({
      value: projectKeyOf(project),
      label: project.title,
      action: "project" as const,
      project,
    })),
    ...(canPickNoProject
      ? [{ value: NO_PROJECT_VALUE, label: gt`No project`, action: "none" as const, project: null }]
      : []),
    { value: ADD_PROJECT_VALUE, label: gt`Add project…`, action: "add" as const, project: null },
  ];
  const search = query.trim().toLocaleLowerCase();
  const filteredItems = search
    ? items.filter(
        (item) => item.action !== "add" && item.label.toLocaleLowerCase().includes(search),
      )
    : items;
  const selectedValue = selectedIsScratch ? NO_PROJECT_VALUE : projectKeyOf(selected);
  const selectedItem = items.find((item) => item.value === selectedValue) ?? null;
  const firstExtra = items.find((item) => item.action !== "project");

  return (
    <Combobox
      items={items}
      filteredItems={filteredItems}
      autoHighlight
      value={selectedItem}
      onOpenChange={() => setQuery("")}
      onValueChange={(item) => {
        if (!item) return;
        if (item.action === "add") openCommandPalette({ open: "add-project" });
        else if (item.action === "none") onSelectNoProject();
        else if (item.project) onSelect(item.project);
      }}
      itemToStringLabel={(item) => item.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
    >
      <ComboboxTrigger
        render={<ComposerControl />}
        aria-label={gt`Project: ${{ project: selectedIsScratch ? gt`No project` : selected.title }}`}
        className="max-w-48 min-w-0"
      >
        <ProjectFavicon project={selected} className="size-4 shrink-0" />
        <span className="truncate @max-[480px]/composer-surface:hidden">
          {selectedIsScratch ? gt`No project` : selected.title}
        </span>
      </ComboboxTrigger>
      <ComboboxPopup side="top" align="start" className="w-72 overflow-hidden">
        <ComboboxSearchInput
          aria-label={gt`Search projects`}
          placeholder={gt`Search projects...`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          <T>No matching projects.</T>
        </ComboboxEmpty>
        <ComboboxList>
          {(item: ProjectPickerItem) => (
            <ComboboxItem
              key={item.value}
              hideIndicator
              value={item}
              className={cn(!search && item.value === firstExtra?.value && "mt-1.5")}
            >
              {item.project ? (
                <ProjectFavicon project={item.project} className="size-4 shrink-0" />
              ) : item.action === "add" ? (
                <FolderPlusIcon className="size-4 shrink-0" />
              ) : (
                <NoProjectIcon />
              )}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.value === selectedValue ? <CheckIcon className="size-4" /> : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

/** The dashed frame "No project" uses elsewhere in the app. */
function NoProjectIcon() {
  return (
    <span
      aria-hidden="true"
      className="mx-px inline-block size-3.5 shrink-0 rounded-xs border border-dashed border-muted-foreground"
    />
  );
}

function HomeThreadComposer({
  hostRef,
  project,
  projectControl,
}: {
  project: EnvironmentProject;
  hostRef: RefCallback<HTMLDivElement>;
  projectControl: ReactNode;
}) {
  const handleNewThread = useNewThreadHandler();
  const [draft, setDraft] = useState<NonNullable<Awaited<ReturnType<NewThreadHandler>>> | null>(
    null,
  );
  // Keyed by project, so this runs once per project: it opens (or reuses) that project's
  // composer draft in the draft store and keeps its id while Home shows it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- creates the project's draft in the external composer draft store
  useEffect(() => {
    let active = true;
    void handleNewThread(scopeProjectRef(project.environmentId, project.id), {
      navigate: false,
    }).then((result) => {
      if (active && result) setDraft(result);
    });
    return () => {
      active = false;
    };
  }, [project.environmentId, project.id, handleNewThread]);
  if (!draft) return null;
  return (
    <ChatView
      environmentId={project.environmentId}
      threadId={draft.threadId}
      routeKind="draft"
      draftId={draft.draftId}
      homeComposer={{ hostRef, projectControl }}
    />
  );
}

function HomeQuestionIndex({
  row,
  onText,
}: {
  row: HomeRow;
  onText: (key: string, text: string) => void;
}) {
  const ref = homeThreadRef(row.thread);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const key = threadKey({ environmentId: row.thread.environmentId, threadId: row.thread.id });
  const text = [
    ...(pending?.approvals ?? []).flatMap((item) => [item.requestKind, item.detail ?? ""]),
    ...(pending?.userInputs ?? []).flatMap((item) =>
      item.questions.map((question) => question.question),
    ),
  ].join(" ");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pending-request text lives in per-thread atoms; this reports it to Home's search index
  useEffect(() => onText(key, text), [key, onText, text]);
  return null;
}

function HomeNeedsPanel({
  thread,
  askText,
  onOpen,
  onSettle,
  onMarkRead,
  onMarkUnread,
  expanded,
  onExpandedChange,
}: {
  thread: EnvironmentThreadShell;
  askText?: string | null | undefined;
  onOpen: () => void;
  /** Offered on text asks only; live approvals and questions settle by being answered. */
  onSettle: () => void;
  /** Set for any keyed ask that is still unread. */
  onMarkRead?: (() => void) | undefined;
  /** Set only for a read ask in the Read row. */
  onMarkUnread?: (() => void) | undefined;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const ref = homeThreadRef(thread);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const respondToApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [otherOpen, setOtherOpen] = useState<Record<string, boolean>>({});
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [sentRequestId, setSentRequestId] = useState<string | null>(null);
  const approval = pending?.approvals[0];
  const userInput = pending?.userInputs[0];
  // One thread can have several requests open, and this panel outlives each of them. Input typed
  // for one request never carries over to the next of its kind.
  const [approvalDraftId, setApprovalDraftId] = useState(approval?.requestId);
  if (approval && approval.requestId !== approvalDraftId) {
    setApprovalDraftId(approval.requestId);
    setRejecting(false);
    setRejectReason("");
  }
  // A normal message keeps the open survey under a waiting id: the same survey, so its answer stays.
  const surveyRootId = userInput ? surveyRootRequestId(userInput.requestId) : undefined;
  const [answerDraftId, setAnswerDraftId] = useState(surveyRootId);
  if (surveyRootId !== undefined && surveyRootId !== answerDraftId) {
    setAnswerDraftId(surveyRootId);
    setAnswers({});
    setOtherOpen({});
  }
  const openRequestId = (approval ?? userInput)?.requestId;

  const answerQuestion = (
    question: NonNullable<typeof userInput>["questions"][number],
    overrides: Record<string, string | string[]> = {},
  ) => {
    const answer = overrides[question.id] ?? answers[question.id];
    if (Array.isArray(answer)) return answer;
    if (typeof answer === "string" && answer.length > 0) return answer;
    return question.initialAnswer ?? "";
  };
  const submitAnswers = async (overrides: Record<string, string | string[]> = {}) => {
    if (!userInput) return;
    const completed = Object.fromEntries(
      userInput.questions.map((question) => [question.id, answerQuestion(question, overrides)]),
    );
    if (
      userInput.questions.some((question) => {
        const answer = completed[question.id];
        return (
          question.required !== false &&
          (Array.isArray(answer) ? answer.length === 0 : !answer?.trim())
        );
      })
    )
      return;
    const result = await respondToUserInput({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: userInput.requestId, answers: completed },
    });
    if (result._tag === "Success") setSentRequestId(userInput.requestId);
  };
  const decideApproval = async (decision: "accept" | "decline") => {
    if (!approval) return;
    const reason = decision === "decline" ? rejectReason.trim() : "";
    const result = await respondToApproval({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        requestId: approval.requestId,
        decision,
        ...(reason ? { feedback: reason } : {}),
      },
    });
    if (result._tag === "Success") setSentRequestId(approval.requestId);
  };
  const detailsToggle = (
    <Button
      size="xs"
      variant="ghost-muted"
      className="ml-auto"
      aria-expanded={expanded}
      onClick={() => onExpandedChange(!expanded)}
    >
      <T>Details</T>
      {expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
    </Button>
  );
  const detailRow = (label: string, value: ReactNode) => (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words text-foreground">{value}</dd>
    </>
  );
  const threadLink = (
    <button type="button" className="text-info-foreground hover:underline" onClick={onOpen}>
      {thread.title || gt`New thread`}
    </button>
  );
  const detailsPanel = expanded ? (
    <dl className="mt-3 grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-border/70 pt-3 text-xs">
      {approval ? (
        <>
          {detailRow("Request", approval.requestKind)}
          {detailRow("Details", approval.detail ?? "No additional details.")}
        </>
      ) : userInput ? (
        userInput.questions.map((question) => (
          <div key={question.id} className="contents">
            {detailRow(
              question.header,
              <>
                {question.question}
                {question.options.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-muted-foreground">
                    {question.options.map((option) => (
                      <li key={option.value ?? option.label}>
                        {option.label}
                        {option.description && option.description !== option.label
                          ? ` – ${option.description}`
                          : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>,
            )}
          </div>
        ))
      ) : (
        detailRow("Request", thread.pendingSubagentRequest ?? "Waiting for your response.")
      )}
      {detailRow("Thread", threadLink)}
    </dl>
  ) : null;

  // Another open request replaces the note, so it can be answered here too.
  if (
    sentRequestId !== null &&
    (openRequestId === sentRequestId ||
      (openRequestId === undefined &&
        (thread.homeAskKey == null ||
          thread.homeAskKey.slice(0, thread.homeAskKey.lastIndexOf(":")) ===
            `request-${sentRequestId}`)))
  )
    return (
      <p className="mt-2 text-xs text-success">
        <T>Sent to thread</T>
      </p>
    );
  if (approval) {
    return (
      <div className="mt-1.5">
        <h3 className="text-base font-semibold leading-6 text-foreground">
          {approval.detail ?? approval.requestKind}
        </h3>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            onClick={() => void decideApproval("accept")}
            disabled={approval.responseCapability !== "live"}
          >
            <T>Approve</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setRejecting(true)}
            disabled={approval.responseCapability !== "live"}
          >
            <T>Reject</T>
          </Button>
          <HomeCardActions
            variant="ask"
            threadRef={ref}
            onOpen={onOpen}
            {...(onMarkRead ? { onMarkRead } : {})}
            {...(onMarkUnread ? { onMarkUnread } : {})}
          />
          {detailsToggle}
        </div>
        {rejecting ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              autoFocus
              className="h-7 min-w-48 flex-1 rounded-md border border-border/70 bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={gt`Rejection reason (optional)`}
              placeholder={gt`Reason, optional. Sent to the thread as a message.`}
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void decideApproval("decline");
                if (event.key === "Escape") setRejecting(false);
              }}
            />
            <Button size="xs" onClick={() => void decideApproval("decline")}>
              <T>Send rejection</T>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setRejecting(false)}>
              <T>Cancel</T>
            </Button>
          </div>
        ) : null}
        {detailsPanel}
      </div>
    );
  }
  if (userInput) {
    // One single-choice question answers on click; anything larger collects the
    // choices first and sends them together.
    const answersOnClick =
      userInput.questions.length === 1 && userInput.questions[0]?.multiSelect !== true;
    const actions = (
      <>
        <HomeCardActions
          variant="ask"
          threadRef={ref}
          onOpen={onOpen}
          {...(onMarkRead ? { onMarkRead } : {})}
          {...(onMarkUnread ? { onMarkUnread } : {})}
        />
        {detailsToggle}
      </>
    );
    return (
      <div className="mt-1.5 space-y-2">
        {userInput.questions.map((question) => {
          const answer = answerQuestion(question);
          const otherVisible = otherOpen[question.id] === true;
          const current = answers[question.id];
          const otherText =
            typeof current === "string" &&
            !question.options.some((option) => (option.value ?? option.label) === current)
              ? current
              : "";
          return (
            <fieldset key={question.id} className="space-y-2">
              <legend className="text-base font-semibold leading-6 text-foreground">
                {question.question}
              </legend>
              <div className="flex flex-wrap items-center gap-1.5">
                {question.options.map((option) => {
                  const value = option.value ?? option.label;
                  const selected = Array.isArray(answer)
                    ? answer.includes(value)
                    : answer === value;
                  const label = option.label.replace(/\s*\(Recommended\)\s*/iu, "");
                  const recommended = label !== option.label;
                  return (
                    <Button
                      key={value}
                      size="xs"
                      aria-pressed={answersOnClick ? undefined : selected}
                      variant={selected && !answersOnClick ? "warning-outline" : "outline"}
                      onClick={() => {
                        if (answersOnClick) {
                          void submitAnswers({ [question.id]: value });
                          return;
                        }
                        setAnswers((previousAnswers) => {
                          if (!question.multiSelect) {
                            return { ...previousAnswers, [question.id]: value };
                          }
                          const previous = previousAnswers[question.id];
                          const list = Array.isArray(previous) ? previous : [];
                          return {
                            ...previousAnswers,
                            [question.id]: list.includes(value)
                              ? list.filter((entry) => entry !== value)
                              : [...list, value],
                          };
                        });
                      }}
                    >
                      {label}
                      {recommended ? (
                        <span className="rounded-full border border-info/50 px-1.5 py-px text-2xs font-medium text-info-foreground">
                          <T>Recommended</T>
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
                {question.allowCustomAnswer !== false && !otherVisible ? (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() =>
                      setOtherOpen((previous) => ({ ...previous, [question.id]: true }))
                    }
                  >
                    <T>Other…</T>
                  </Button>
                ) : null}
                {answersOnClick ? actions : null}
              </div>
              {otherVisible ? (
                <div className="flex flex-wrap gap-2">
                  <input
                    autoFocus
                    className="h-7 min-w-48 flex-1 rounded-md border border-border/70 bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    aria-label={gt`Other answer for ${{ question: question.question }}`}
                    placeholder={gt`Your answer`}
                    value={otherText}
                    onChange={(event) =>
                      setAnswers((previous) => ({ ...previous, [question.id]: event.target.value }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && answersOnClick && otherText.trim()) {
                        void submitAnswers();
                      }
                    }}
                  />
                  {answersOnClick ? (
                    <Button
                      size="xs"
                      disabled={!otherText.trim()}
                      onClick={() => void submitAnswers()}
                    >
                      <T>Send answer</T>
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setOtherOpen((previous) => ({ ...previous, [question.id]: false }));
                      setAnswers((previous) => {
                        const next = { ...previous };
                        delete next[question.id];
                        return next;
                      });
                    }}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              ) : null}
            </fieldset>
          );
        })}
        {answersOnClick ? null : (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="xs" onClick={() => void submitAnswers()}>
              <T>Send answers</T>
            </Button>
            {actions}
          </div>
        )}
        {detailsPanel}
      </div>
    );
  }
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 flex-1 text-base font-semibold leading-6 text-foreground @max-[40rem]:basis-full">
          {(askText ? workflowInlinePlain(askText) : null) ??
            thread.pendingSubagentRequest ??
            gt`Waiting for your response`}
        </span>
        <HomeCardActions
          variant="ask"
          threadRef={ref}
          onOpen={onOpen}
          onSettle={onSettle}
          {...(onMarkRead ? { onMarkRead } : {})}
          {...(onMarkUnread ? { onMarkUnread } : {})}
        />
        {detailsToggle}
      </div>
      {detailsPanel}
    </div>
  );
}

export function HomeSidebarLink({
  counts,
  active,
  onClick,
}: {
  counts: HomeCounts;
  active: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg px-3 py-3.5 text-left text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active ? "bg-sidebar-row-active" : "bg-sidebar-row-selected hover:bg-sidebar-row-hover",
      )}
    >
      <HomeIcon className="size-4.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Home</span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">
          {/* The card shows only what wants a look; waiting and wrapped-up work stay on Home. */}
          {counts.needs + counts.done + counts.running > 0 ? (
            <HomeCountSummary counts={{ ...counts, waiting: 0, wrapped: 0 }} doneLabel={gt`new`} />
          ) : (
            gt`All clear`
          )}
        </span>
      </span>
    </button>
  );
}
