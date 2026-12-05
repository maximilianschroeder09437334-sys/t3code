import { useAtomValue } from "@effect/atom-react";
import { useResolveClassNames } from "uniwind";
import {
  countHomeDashboardRows,
  deriveHomeParkedThreads,
  filterHomeDashboardRows,
  homeChainEntryLabel,
  homeChainToggleLabel,
  type HomeDashboardSection,
} from "@t3tools/client-runtime/state/homeDashboard";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  EnvironmentMachineKind,
  ProjectId,
  ProviderApprovalDecision,
  ThreadId,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { use, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import {
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useActiveNewTask } from "../../state/active-new-task";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { selectedThreadRowColors } from "../threads/thread-list-v2-row-appearance";
import { HomeScrollView, useHomeSidebarSurface } from "./HomeScrollView";
import { useHomeScrollRestore } from "./home-scroll-restore";
import { deriveHomeSurfaceLayout } from "./home-surface-layout";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { composerDraftHasUserContent, useComposerDraft } from "../../state/use-composer-drafts";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import type { SavedRemoteConnection } from "../../lib/connection";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { ThreadListV2PendingRow } from "../threads/thread-list-v2-items";
import { setHomeComposerOpen } from "../threads/new-task-flow-state";
import { ThreadDraftTag } from "../threads/ThreadDraftTag";
import {
  ThreadRowMetaLine,
  ThreadRowStatusBadge,
  resolveThreadRowStatusDisplay,
  useAcknowledgeThreadWoke,
} from "../threads/ThreadRowDetails";
import { shouldRecedeThreadRow } from "../threads/thread-row-emphasis";
import { QueuedMessageIcon } from "../threads/queued-message-icon";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import {
  useThreadRowProviderInstanceResolver,
  type ThreadRowProviderInstance,
} from "../threads/thread-provider-instance";
import type { ThreadListProvider } from "../../state/thread-list-environments";
import { useThreadPr } from "../../state/use-thread-pr";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { ThreadSearchMatchExcerpt } from "../threads/thread-search-match";
import {
  threadSearchMatchKey,
  type EnvironmentThreadSearchMatch,
} from "@t3tools/client-runtime/state/thread-search";
import {
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2WokeAt,
  resolveThreadListV2SnoozePresets,
} from "../threads/threadListV2";
import { olderSettledScopes } from "../threads/useThreadListV2";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { HomeComposer } from "./HomeComposer";
import { HomeEmptyStateView } from "./HomeEmptyStateView";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import type { HomeEmptyState } from "./home-empty-state";
import { HomeParkedSections } from "./HomeParkedSections";
import { SidebarUsage } from "../usage/SidebarUsage";
import type { HomePinReorder } from "./home-pin-reorder";
import {
  HomeThreadActionMenu,
  type HomeThreadActions,
  type HomeThreadReorder,
} from "./HomeThreadActionMenu";
import { deriveMobileHomeRows } from "./homeDashboardRows";
import { groupHomeRowsByProject, homeVisibleThreads, HOME_SECTION_ORDER } from "./homeRowOrder";
import { useListedThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { splitHomePinnedRows } from "./homePinned";
import {
  homeAgeLabel,
  homeRecentLabel,
  sortHomeRowsByRecency,
  type HomeLayout,
} from "./homeRowAge";
import { ThreadSwipeable } from "./thread-swipe-actions";
import { ProjectFavicon } from "../../components/ProjectFavicon";

const sectionColor: Record<HomeDashboardSection, string> = {
  needs: "text-warning-foreground",
  waiting: "text-foreground-muted",
  done: "text-adaptive-emerald-600-400",
  wrapped: "text-foreground-muted",
  running: "text-adaptive-sky-600-400",
};

const sectionTitle: Record<HomeDashboardSection, string> = {
  needs: "Needs you",
  waiting: "Waiting",
  done: "Done since you looked",
  wrapped: "Wrapped up",
  running: "Running",
};

export function HomeDashboardScreen(props: {
  /** Whether Home is the route on screen; see `useHomeRouteVisible`. */
  readonly visible: boolean;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** The threads Home shows: already narrowed by the list's environment and project filter and its search. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  /** The filter that narrowed `threads`; the settled shelf pages older threads in the same scope. */
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  /** The message each thread listed only for its messages matched, by thread key; those rows show it. */
  readonly searchMatchByKey: ReadonlyMap<string, EnvironmentThreadSearchMatch>;
  /** Tasks not sent yet (drafts and queued sends), listed above the rows as in the Chats list. */
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly savedConnectionsById: Readonly<Record<string, SavedRemoteConnection>>;
  /**
   * Why there is nothing to list, or null once the environment has threads (or tasks) of any
   * scope. A state that needs an environment replaces the rows and the composer.
   */
  readonly emptyState: HomeEmptyState | null;
  readonly onAddConnection: () => void;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  /** Grouped by section and project, or one list with the newest first. */
  readonly layout: HomeLayout;
  readonly onLayoutChange: (layout: HomeLayout) => void;
  /** The workspace list header: brand, search and filter menu (Android's app bar). */
  readonly header: ReactNode;
  /** The project pills and the Checklist pill, plus on iOS the environment menu, which the native toolbar does not hold. */
  readonly filters: ReactNode;
  /** The checklist section the Checklist pill turns on, listed above the threads; null when off. */
  readonly checklist?: ReactNode;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  /** A row's pull request chip opens that pull request, or the thread's list of them. */
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onOpenStartedThread: (thread: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  /** The pinned threads' order and which moves each row offers. */
  readonly pinReorder: HomePinReorder;
  /** The Chats list's thread actions, offered on long press. */
  readonly threadActions: HomeThreadActions;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, until: string) => Promise<boolean>;
}) {
  const now = useThreadListNow(props.threads);
  // The workspace header above (the T3 Code logo) is Home's title; iOS content starts below its transparent bar.
  const contentTopInset = useContentTopInset();
  // On an iPad Home is the sidebar column: drawer surface, the column's insets and swipe width.
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = useHomeSidebarSurface();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const screenMetrics = useNativeLayoutMetrics();
  const { width: windowWidth } = useWindowDimensions();
  const surfaceLayout = deriveHomeSurfaceLayout({
    sidebarSurface,
    platform: Platform.OS,
    windowWidth,
    columnWidth: columnMetrics?.width ?? null,
    sideInsets: usesNativeWorkspaceColumns ? (columnMetrics ?? screenMetrics)?.safeArea : undefined,
  });
  // The open thread's row is highlighted in the sidebar; a new task being written selects none.
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const [scrollRef, scroll] = useHomeScrollRestore();
  const [section, setSection] = useState<HomeDashboardSection | "all">("all");
  const [composerHeight, setComposerHeight] = useState(0);
  const {
    snoozePresetsByEnvironmentId,
    settlementEnvironmentIds,
    machineByEnvironmentId,
    providersByEnvironmentId,
  } = useAtomValue(threadListEnvironmentsAtom);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const queuedThreadKeys = useQueuedThreadKeys();
  const showEnvironmentLabel = Object.keys(props.savedConnectionsById).length > 1;
  // One pending row's swipe actions open at a time.
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const { environmentId, projectRefs } = props;
  const shelfScopes = useMemo(
    () => olderSettledScopes({ environmentId, projectRefs, settlementEnvironmentIds }),
    [environmentId, projectRefs, settlementEnvironmentIds],
  );
  const searching = props.searchQuery.trim().length > 0;
  const rows = useMemo(
    () =>
      deriveMobileHomeRows({
        threads: props.threads,
        projects: props.projects,
        now,
        delegatedUnderParent: props.delegatedUnderParent,
      }),
    [now, props.delegatedUnderParent, props.projects, props.threads],
  );
  const parked = useMemo(
    () =>
      deriveHomeParkedThreads({
        threads: props.threads,
        now,
        delegatedUnderParent: props.delegatedUnderParent,
      }),
    [now, props.delegatedUnderParent, props.threads],
  );
  const projectNames = useMemo(
    () =>
      new Map(
        props.projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
      ),
    [props.projects],
  );
  const counts = countHomeDashboardRows(rows);
  const { pinned: pinnedRows, rest: visible } = splitHomePinnedRows(
    filterHomeDashboardRows(rows, section, "all"),
    props.pinReorder.shownOrder,
  );
  // Hardware-keyboard jumps count the threads in the order they are drawn.
  useListedThreadJumpShortcuts(
    homeVisibleThreads({ pinned: pinnedRows, rest: visible, layout: props.layout }),
    props.onOpenThread,
    props.visible,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the root new-task flow provider to serve the Home composer while Home is mounted
  useLayoutEffect(() => {
    setHomeComposerOpen(true);
    return () => setHomeComposerOpen(false);
  }, []);

  // A hidden Home gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut =
    props.visible &&
    (rows.length > 0 ||
      props.pendingTasks.length > 0 ||
      parked.snoozed.length > 0 ||
      parked.settled.length > 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are laid out or Home unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(() => {
    return hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined;
  }, [hasRowsToLayOut]);

  const layoutToggle = (
    <View className="flex-row gap-1">
      {(
        [
          { value: "grouped", label: "By project", icon: "folder" },
          { value: "recent", label: "By time", icon: "clock" },
        ] as const
      ).map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="button"
          accessibilityLabel={`List ${option.label.toLowerCase()}`}
          accessibilityState={{ selected: props.layout === option.value }}
          onPress={() => props.onLayoutChange(option.value)}
          className={`flex-row items-center gap-1 rounded-full border px-2.5 py-1 ${props.layout === option.value ? "border-foreground" : "border-border"}`}
        >
          <SymbolView name={option.icon} size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs text-foreground">{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );

  const summary = (
    <View className="flex-row flex-wrap gap-x-1">
      {(["needs", "waiting", "done", "wrapped", "running"] as const)
        .filter((key) => counts[key] > 0)
        .map((key, index) => (
          <Pressable key={key} onPress={() => setSection(section === key ? "all" : key)}>
            <Text
              className={`${sectionColor[key]} text-xs ${section === key ? "font-semibold underline" : ""}`}
            >
              {index ? "· " : ""}
              {counts[key]} {key === "needs" ? "need you" : key}
            </Text>
          </Pressable>
        ))}
    </View>
  );

  const projectIcon = (key: string, size: number) => {
    const project = props.projects.find(
      (item) => scopedProjectKey(item.environmentId, item.id) === key,
    );
    return project ? (
      <ProjectFavicon
        environmentId={project.environmentId}
        projectTitle={project.title}
        workspaceRoot={project.workspaceRoot}
        faviconPath={project.faviconPath}
        projectIcon={project.projectIcon}
        size={size}
      />
    ) : (
      <SymbolView name="folder" size={size - 1} tintColorClassName="accent-icon-muted" />
    );
  };
  const renderRow = (row: (typeof visible)[number], group: HomeDashboardSection, flat: boolean) => (
    <HomeDashboardRow
      key={row.thread.id}
      thread={row.thread}
      section={group}
      projectName={flat ? row.projectName : undefined}
      timeLabel={flat ? homeRecentLabel : homeAgeLabel}
      waitingOn={row.waitingOn}
      waitingThread={row.waitingThread}
      waitingOnNeedsYou={row.waitingOnNeedsYou === true}
      waitingCount={row.waitingCount}
      predecessors={row.predecessors}
      onOpenPredecessor={props.onOpenThread}
      onOpenWaitingThread={
        row.waitingThread ? () => props.onOpenThread(row.waitingThread!) : undefined
      }
      now={now}
      actions={props.threadActions}
      reorder={props.pinReorder}
      snoozePresets={snoozePresetsByEnvironmentId.get(row.thread.environmentId)}
      environmentLabel={
        showEnvironmentLabel
          ? (props.savedConnectionsById[row.thread.environmentId]?.environmentLabel ?? null)
          : null
      }
      environmentMachine={machineByEnvironmentId.get(row.thread.environmentId)}
      providers={providersByEnvironmentId.get(row.thread.environmentId)}
      providerInstance={resolveProviderInstance(row.thread)}
      hasQueuedMessages={queuedThreadKeys.has(
        scopedThreadKey(row.thread.environmentId, row.thread.id),
      )}
      wokeAt={resolveThreadListV2WokeAt(row.thread, { now })}
      searchMatch={props.searchMatchByKey.get(
        threadSearchMatchKey({ environmentId: row.thread.environmentId, threadId: row.thread.id }),
      )}
      searchQuery={props.searchQuery}
      selected={scopedThreadKey(row.thread.environmentId, row.thread.id) === selectedThreadKey}
      fullSwipeWidth={surfaceLayout.fullSwipeWidth}
      onOpen={() => props.onOpenThread(row.thread)}
      onOpenPullRequests={props.onOpenThreadPullRequests}
      onSettle={() => props.onSettleThread(row.thread)}
      onSnooze={(until) => props.onSnoozeThread(row.thread, until)}
    />
  );

  // One heading per project, in the order the rows first name it.
  const renderProjectGroups = (
    groupRows: ReadonlyArray<(typeof visible)[number]>,
    group?: HomeDashboardSection,
  ) =>
    groupHomeRowsByProject(groupRows).map(({ key, rows: projectRows }) => {
      return (
        <View key={key} className="gap-2">
          <View className="flex-row items-center gap-1.5">
            {projectIcon(key, 15)}
            <Text className="text-xs text-foreground-secondary">{projectRows[0]?.projectName}</Text>
          </View>
          {projectRows.map((row) => renderRow(row, group ?? row.section, false))}
        </View>
      );
    });
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) openSwipeableRef.current?.close();
    openSwipeableRef.current = methods;
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) openSwipeableRef.current = null;
  };
  const projectByKey = new Map(
    props.projects.map((project) => [scopedProjectKey(project.environmentId, project.id), project]),
  );
  const pendingSection =
    props.pendingTasks.length === 0 ? null : (
      <View className="gap-2">
        <Text className="text-sm font-semibold text-foreground-secondary">
          Unsent {props.pendingTasks.length}
        </Text>
        <View className="overflow-hidden rounded-xl">
          {props.pendingTasks.map((pendingTask) => (
            <ThreadListV2PendingRow
              key={pendingTask.key}
              pane={sidebarSurface ? "sidebar" : "screen"}
              pendingTask={pendingTask}
              selected={
                activeNewTask?.pendingKey === pendingTask.key ||
                (pendingTask.kind === "pending" &&
                  scopedThreadKey(pendingTask.environmentId, pendingTask.message.threadId) ===
                    selectedThreadKey)
              }
              fullSwipeWidth={surfaceLayout.fullSwipeWidth}
              project={
                projectByKey.get(
                  scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
                ) ?? null
              }
              environmentLabel={
                showEnvironmentLabel
                  ? (props.savedConnectionsById[pendingTask.environmentId]?.environmentLabel ??
                    null)
                  : null
              }
              environmentMachine={machineByEnvironmentId.get(pendingTask.environmentId)}
              showPendingDivider={false}
              onSelectPendingTask={props.onSelectPendingTask}
              onDeletePendingTask={props.onDeletePendingTask}
              onSwipeableClose={handleSwipeableClose}
              onSwipeableWillOpen={handleSwipeableWillOpen}
            />
          ))}
        </View>
      </View>
    );
  const pinnedSection =
    pinnedRows.length === 0 ? null : (
      <View className="gap-2">
        <View className="flex-row items-center gap-1.5">
          <SymbolView name="pin" size={13} tintColorClassName="accent-icon-muted" />
          <Text className="text-sm font-semibold text-foreground-secondary">
            Pinned {pinnedRows.length}
          </Text>
        </View>
        {/* Pinned rows keep the user's own order, so neither layout regroups or re-sorts them. */}
        {pinnedRows.map((row) => renderRow(row, row.section, true))}
      </View>
    );

  const { emptyState } = props;
  if (emptyState && (emptyState.loading || emptyState.showsAddEnvironment)) {
    return (
      <View className={cn("flex-1", surfaceLayout.contentBackground)}>
        {props.header}
        <HomeEmptyStateView emptyState={emptyState} onAddConnection={props.onAddConnection} />
      </View>
    );
  }

  return (
    <View className={cn("flex-1", surfaceLayout.contentBackground)}>
      {props.header}
      <HomeScrollView
        className="flex-1"
        contentContainerClassName="gap-4"
        contentContainerStyle={{
          paddingLeft: surfaceLayout.paddingLeft,
          paddingRight: surfaceLayout.paddingRight,
          paddingTop: Platform.OS === "android" ? 12 : contentTopInset + 12,
          paddingBottom: composerHeight + 16,
        }}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
        onLayout={(event) => scroll.onLayout(event.nativeEvent.layout.height)}
        onScroll={scroll.onScroll}
        scrollEventThrottle={16}
        onContentSizeChange={(_width, height) => {
          scroll.onContentSizeChange(height);
          if (hasRowsToLayOut && height > 0) settleLaunchSplashHomeRows();
        }}
      >
        {summary}
        {props.filters}
        {props.checklist}
        {layoutToggle}
        {visible.length === 0 && pinnedRows.length === 0 && props.pendingTasks.length === 0 ? (
          <Text className="py-8 text-center text-sm text-foreground-muted">
            {searching
              ? `No threads matching "${props.searchQuery.trim()}".`
              : emptyState
                ? `${emptyState.title}. ${emptyState.detail}`
                : "Nothing needs you right now."}
          </Text>
        ) : null}
        {pendingSection}
        {pinnedSection}
        {props.layout === "recent" ? (
          <View className="gap-2">
            {sortHomeRowsByRecency(visible).map((row) => renderRow(row, row.section, true))}
          </View>
        ) : (
          <>
            {HOME_SECTION_ORDER.map((group) => {
              const groupRows = visible.filter((row) => row.section === group);
              if (groupRows.length === 0) return null;
              return (
                <View key={group} className="gap-2">
                  <Text className={`${sectionColor[group]} text-sm font-semibold`}>
                    {sectionTitle[group]} {groupRows.length}
                  </Text>
                  {renderProjectGroups(groupRows, group)}
                </View>
              );
            })}
          </>
        )}
        <HomeParkedSections
          parked={parked}
          threads={props.threads}
          scopes={shelfScopes}
          searching={searching}
          now={now}
          projectNames={projectNames}
          onOpen={props.onOpenThread}
          actions={props.threadActions}
          selectedThreadKey={selectedThreadKey}
          searchMatchByKey={props.searchMatchByKey}
          searchQuery={props.searchQuery}
          onOpenPullRequests={props.onOpenThreadPullRequests}
        />
      </HomeScrollView>
      <HomeComposer
        surface={surfaceLayout.surface}
        projects={props.projects}
        onThreadStarted={props.onOpenStartedThread}
        onHeightChange={setComposerHeight}
        topAccessory={<SidebarUsage />}
      />
    </View>
  );
}

function HomeDashboardRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly section: HomeDashboardSection;
  /** Shown above the title when rows from several projects share one list. */
  readonly projectName: string | undefined;
  readonly timeLabel: typeof homeAgeLabel;
  readonly waitingOn?: {
    readonly title: string;
    readonly environmentId: string;
    readonly threadId: string;
  };
  readonly waitingThread?: EnvironmentThreadShell;
  readonly waitingOnNeedsYou: boolean;
  readonly waitingCount?: number;
  /** Threads this row continues; the row folds them under an "N threads" toggle. */
  readonly predecessors: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenPredecessor: (thread: EnvironmentThreadShell) => void;
  readonly onOpenWaitingThread?: () => void;
  readonly now: string;
  readonly actions: HomeThreadActions;
  readonly reorder: HomeThreadReorder;
  readonly snoozePresets: Parameters<typeof resolveThreadListV2SnoozePresets>[0]["presets"];
  /** The environment's name, when several are connected. */
  readonly environmentLabel: string | null;
  readonly environmentMachine: EnvironmentMachineKind | undefined;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly hasQueuedMessages: boolean;
  readonly wokeAt: string | null;
  readonly searchMatch: EnvironmentThreadSearchMatch | undefined;
  readonly searchQuery: string;
  readonly selected: boolean;
  /** The width a full swipe travels: the row's own width in the sidebar column. */
  readonly fullSwipeWidth: number;
  readonly onOpen: () => void;
  readonly onOpenPullRequests: (thread: EnvironmentThreadShell, pr: ThreadPrPresentation) => void;
  readonly onSettle: () => Promise<boolean>;
  readonly onSnooze: (until: string) => Promise<boolean>;
}) {
  const { thread } = props;
  const draft = useComposerDraft(scopedThreadKey(thread.environmentId, thread.id));
  const hasUnsentDraft = composerDraftHasUserContent(draft);
  const pr = useThreadPr(thread);
  const acknowledgeWoke = useAcknowledgeThreadWoke(thread, props.wokeAt);
  // Working and waiting rows sit back, as in the Chats list.
  const recede = shouldRecedeThreadRow({
    status: resolveThreadRowStatusDisplay(thread, props.wokeAt).status,
    selected: props.selected,
  });
  const hasSeenDone =
    props.section === "done" &&
    thread.lastVisitedAt != null &&
    Date.parse(thread.lastVisitedAt) >=
      Date.parse(thread.latestRun?.completedAt ?? thread.updatedAt);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const [chainOpen, setChainOpen] = useState(false);
  const chainLabel = homeChainToggleLabel(props);
  const sidebarSurface = useHomeSidebarSurface();
  const screenColor =
    StyleSheet.flatten(useResolveClassNames(sidebarSurface ? "bg-drawer" : "bg-screen"))
      ?.backgroundColor ?? "transparent";
  const title = thread.title || "New thread";
  // The Chats list's swipe actions: Settle, and Snooze with its preset menu and Custom….
  const snoozePresets = resolveThreadListV2SnoozePresets({
    secondary: "snooze",
    now: props.now,
    presets: props.snoozePresets,
  });
  const snoozeActions: MenuAction[] = [
    ...snoozePresets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
    })),
    { id: "snooze:custom", title: "Custom…" },
  ];
  const handleSnoozeAction = ({
    nativeEvent,
  }: {
    readonly nativeEvent: { readonly event: string };
  }) => {
    if (nativeEvent.event === "snooze:custom") {
      setCustomSnoozeOpen(true);
      return;
    }
    const selection = resolveThreadListV2SnoozeMenuSelection({
      event: nativeEvent.event,
      displayedPresets: snoozePresets,
      now: new Date(),
      presets: props.snoozePresets,
    });
    if (selection._tag === "selected") void props.onSnooze(selection.preset.snoozedUntil);
    else if (selection._tag === "expired") {
      Dialog.alert("Could not snooze thread", "That snooze time has passed. Choose another time.");
    }
  };
  return (
    <View collapsable={false}>
      {customSnoozeOpen ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeOpen(false)}
          onSnooze={(until) => {
            setCustomSnoozeOpen(false);
            void props.onSnooze(until);
          }}
        />
      ) : null}
      <ThreadSwipeable
        threadKey={`${thread.environmentId}:${thread.id}`}
        threadTitle={title}
        backgroundColor={screenColor}
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth}
        onDelete={() => {}}
        primaryAction={{
          accessibilityLabel: `Settle ${title}`,
          icon: "checkmark",
          label: "Settle",
          onPress: () => void props.onSettle(),
        }}
        secondaryAction={{
          accessibilityLabel: `Choose when to snooze ${title}`,
          icon: "clock",
          label: "Snooze",
          menu: {
            actions: snoozeActions,
            onPressAction: handleSnoozeAction,
            title: "Snooze until",
          },
          onPress: () => undefined,
        }}
        resetKey={`${thread.settledAt}:${thread.snoozedUntil}`}
      >
        {(close) => (
          <HomeThreadActionMenu
            thread={thread}
            variant="card"
            now={props.now}
            actions={props.actions}
            reorder={props.reorder}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Opens the thread. Swipe left for settle and snooze actions, long press for more."
              onPress={() => {
                close();
                props.onOpen();
              }}
              style={recede ? { opacity: 0.55 } : undefined}
              className={cn(
                "gap-2 rounded-xl border px-3 py-3",
                props.selected ? "border-transparent bg-thread-selected" : "border-border bg-card",
              )}
            >
              {props.projectName ? (
                <Text numberOfLines={1} className="text-2xs text-foreground-muted">
                  {props.projectName}
                </Text>
              ) : null}
              <View className="flex-row items-center gap-2">
                <Text
                  numberOfLines={1}
                  className={cn(
                    "flex-1 text-sm font-semibold",
                    props.selected
                      ? selectedThreadRowColors.foregroundClassName
                      : "text-foreground",
                    thread.titleRegeneration != null && "opacity-55",
                  )}
                >
                  {title}
                </Text>
                {hasUnsentDraft ? <ThreadDraftTag /> : null}
                {props.waitingCount ? (
                  <Text className="rounded-full border border-warning/40 px-2 py-0.5 text-2xs text-warning-foreground">
                    {props.waitingCount}{" "}
                    {props.waitingCount === 1
                      ? "thread waiting on this"
                      : "threads waiting on this"}
                  </Text>
                ) : null}
                {chainLabel === null ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${chainLabel} in this chain`}
                    accessibilityState={{ expanded: chainOpen }}
                    onPress={(event) => {
                      event.stopPropagation();
                      setChainOpen((open) => !open);
                    }}
                    className="flex-row items-center gap-1 rounded-md border border-border px-1.5 py-px"
                  >
                    <SymbolView
                      name={chainOpen ? "chevron.up" : "chevron.down"}
                      size={9}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                    <Text className="text-2xs text-foreground-muted">{chainLabel}</Text>
                  </Pressable>
                )}
                {props.hasQueuedMessages ? <QueuedMessageIcon selected={props.selected} /> : null}
                {thread.pinnedAt != null ? (
                  <SymbolView
                    name="pin"
                    size={11}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                ) : null}
                <ThreadRowStatusBadge
                  thread={thread}
                  selected={props.selected}
                  wokeAt={props.wokeAt}
                  onAcknowledgeWoke={acknowledgeWoke}
                  fallback={
                    <Text
                      className={`${hasSeenDone ? "text-foreground-muted" : sectionColor[props.section]} text-xs`}
                    >
                      {props.timeLabel(thread, props.section, props.now)}
                    </Text>
                  }
                />
              </View>
              {props.searchMatch ? (
                <ThreadSearchMatchExcerpt
                  match={props.searchMatch}
                  query={props.searchQuery}
                  selected={props.selected}
                />
              ) : null}
              <ThreadRowMetaLine
                thread={thread}
                selected={props.selected}
                pane={sidebarSurface ? "sidebar" : "screen"}
                environmentLabel={props.environmentLabel}
                environmentMachine={props.environmentMachine}
                providerInstance={props.providerInstance}
                providers={props.providers}
                pr={pr}
                onOpenPullRequests={() => {
                  close();
                  if (pr) props.onOpenPullRequests(thread, pr);
                }}
              />
              {/* Only rows that need you read the thread's requests; that subscribes to the thread. */}
              {props.section === "needs" ? <HomeDashboardRequest thread={thread} /> : null}
              {props.section === "needs" && thread.homeAskText ? (
                <Text numberOfLines={2} className="text-sm font-medium text-foreground">
                  {thread.homeAskText}
                </Text>
              ) : null}
              {props.section === "waiting" && props.waitingOn ? (
                <View className="flex-row items-center gap-1">
                  <Text className="text-xs text-foreground-muted">Waiting on</Text>
                  <Pressable
                    accessibilityRole="link"
                    onPress={(event) => {
                      event.stopPropagation();
                      if (props.waitingThread && props.onOpenWaitingThread) {
                        close();
                        props.onOpenWaitingThread();
                      }
                    }}
                  >
                    <Text className="text-xs text-primary-text underline">
                      {props.waitingOn.title}
                    </Text>
                  </Pressable>
                  {props.waitingOnNeedsYou ? (
                    <Text className="text-xs text-warning-foreground">→ needs you</Text>
                  ) : null}
                  {thread.homeAutoWaitActive ? (
                    <Text className="text-2xs text-foreground-muted">auto</Text>
                  ) : null}
                </View>
              ) : null}
              {chainOpen ? (
                <View className="gap-0.5 border-t border-border pt-2">
                  {props.predecessors.map((previous) => {
                    const entry = homeChainEntryLabel(previous);
                    return (
                      <Pressable
                        key={previous.id}
                        accessibilityRole="link"
                        accessibilityLabel={`Open ${entry.text}`}
                        onPress={(event) => {
                          event.stopPropagation();
                          close();
                          props.onOpenPredecessor(previous);
                        }}
                        className="py-1 active:opacity-70"
                      >
                        <Text numberOfLines={1} className="text-xs text-foreground-muted">
                          {entry.text}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </Pressable>
          </HomeThreadActionMenu>
        )}
      </ThreadSwipeable>
    </View>
  );
}

function HomeDashboardRequest(props: { readonly thread: EnvironmentThreadShell }) {
  const pending = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({
      environmentId: props.thread.environmentId,
      threadId: props.thread.id,
    }),
  );
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | ReadonlyArray<string>>>({});
  const approval = pending?.approvals[0];
  const input = pending?.userInputs[0];
  const approve = async (decision: ProviderApprovalDecision) => {
    if (!approval) return;
    const result = await respondApproval({
      environmentId: props.thread.environmentId,
      input: {
        threadId: props.thread.id,
        requestId: approval.requestId,
        decision,
        ...(decision === "decline" && reason.trim() ? { feedback: reason.trim() } : {}),
      },
    });
    if (result._tag === "Success") {
      setRejecting(false);
      setReason("");
    }
  };
  const submitAnswers = async (values: Record<string, string | ReadonlyArray<string>>) => {
    if (!input) return;
    const completed = Object.fromEntries(
      input.questions.map((question) => [
        question.id,
        values[question.id] ?? question.initialAnswer ?? (question.multiSelect ? [] : ""),
      ]),
    );
    if (
      input.questions.some((question) => {
        if (question.required === false) return false;
        const answer = completed[question.id];
        return typeof answer === "string"
          ? answer.trim().length === 0
          : !answer || answer.length === 0;
      })
    )
      return;
    const result = await respondInput({
      environmentId: props.thread.environmentId,
      input: { threadId: props.thread.id, requestId: input.requestId, answers: completed },
    });
    if (result._tag === "Success") setAnswers({});
  };
  const chooseAnswer = (
    questionId: string,
    value: string,
    multiSelect: boolean,
    submitImmediately: boolean,
  ) => {
    const current = answers[questionId];
    const nextValue = multiSelect
      ? Array.isArray(current)
        ? current.includes(value)
          ? current.filter((item) => item !== value)
          : [...current, value]
        : [value]
      : value;
    const next = { ...answers, [questionId]: nextValue };
    setAnswers(next);
    if (submitImmediately) void submitAnswers(next);
  };
  return (
    <>
      {approval ? (
        <View className="gap-2">
          <Text className="text-sm text-foreground">{approval.detail ?? approval.requestKind}</Text>
          {rejecting ? (
            <TextInput
              accessibilityLabel="Rejection reason (optional)"
              placeholder="Reason, optional; sent to the thread"
              value={reason}
              onChangeText={setReason}
              className="rounded-lg border border-border px-3 py-2 text-sm text-foreground"
              placeholderTextColor="#8b8b8b"
            />
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            <Pressable
              accessibilityRole="button"
              disabled={approval.responseCapability !== "live"}
              onPress={() => void approve("accept")}
              className="rounded-lg bg-primary px-3 py-2"
            >
              <Text className="text-xs text-primary-foreground">Approve</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={approval.responseCapability !== "live"}
              onPress={() => (rejecting ? void approve("decline") : setRejecting(true))}
              className="rounded-lg border border-danger-border bg-danger px-3 py-2"
            >
              <Text className="text-xs text-danger-foreground">
                {rejecting ? "Send reject" : "Reject"}
              </Text>
            </Pressable>
            {rejecting ? (
              <Pressable onPress={() => setRejecting(false)} className="px-2 py-2">
                <Text className="text-xs text-foreground-secondary">Cancel</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : input ? (
        <View className="gap-2">
          {input.questions.map((question) => (
            <View key={question.id} className="gap-1">
              <Text className="text-sm text-foreground">{question.question}</Text>
              <View className="flex-row flex-wrap gap-2">
                {question.options.map((option) => (
                  <Pressable
                    key={option.value ?? option.label}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: Array.isArray(answers[question.id])
                        ? answers[question.id]?.includes(option.value ?? option.label)
                        : answers[question.id] === (option.value ?? option.label),
                    }}
                    onPress={() =>
                      chooseAnswer(
                        question.id,
                        option.value ?? option.label,
                        question.multiSelect === true,
                        input.questions.length === 1 && question.multiSelect !== true,
                      )
                    }
                    className="rounded-lg border border-border px-3 py-2"
                  >
                    <Text className="text-xs text-foreground">{option.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
          {input.questions.length > 1 ||
          input.questions.some((question) => question.multiSelect) ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void submitAnswers(answers)}
              className="self-start rounded-lg bg-primary px-3 py-2"
            >
              <Text className="text-xs text-primary-foreground">Send answer</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
