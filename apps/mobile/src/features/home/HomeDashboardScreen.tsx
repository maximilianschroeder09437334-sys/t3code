import * as Dialog from "../../components/ui/Dialog";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import { useAtomValue } from "@effect/atom-react";
import { useResolveClassNames } from "uniwind";
import { countOpenChecklistItems } from "@t3tools/client-runtime/state/checklist-view";
import { workflowInlinePlain, workflowOneLine } from "@t3tools/client-runtime/workflows";
import {
  deriveHomeParkedThreads,
  homeChainEntryLabel,
  homeChainToggleLabel,
  type HomeDashboardSection,
} from "@t3tools/client-runtime/state/homeDashboard";
import {
  buildHomeThreadTitleIndex,
  deriveHomeSinceFeed,
  homeContextLabel,
  homeOnePageSection,
  homeWaitingOnSubagentTitle,
  isHomeAskMarkable,
  resolveHomeOpenTarget,
  type HomeOnePageSection,
} from "@t3tools/client-runtime/state/homeOnePage";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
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
import { selectedThreadRowColors } from "../threads/thread-list-row-appearance";
import { HomeScrollView, useHomeSidebarSurface } from "./HomeScrollView";
import { useHomeScrollRestore } from "./home-scroll-restore";
import { deriveHomeSurfaceLayout } from "./home-surface-layout";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { composerDraftHasUserContent, useComposerDraft } from "../../state/use-composer-drafts";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useEnvironmentScope } from "../../state/session";
import { useChecklistSnapshots } from "../../state/checklist";
import { useHiddenNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useThreadUserInput } from "../../state/use-selected-thread-requests";
import { PendingUserInputForm } from "../threads/PendingUserInputForm";
import type { SavedRemoteConnection } from "../../lib/connection";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { ThreadListPendingRow, ThreadNextCheck } from "../threads/thread-list-items";
import { useThreadNextChecks } from "../threads/useThreadNextChecks";
import { statusShowsNextCheck } from "@t3tools/client-runtime/scheduled-task-next-check";
import { ThreadComputeClaim } from "../threads/ThreadComputeClaim";
import { ThreadDraftTag } from "../threads/ThreadDraftTag";
import {
  ThreadRowMetaLine,
  ThreadRowStatusBadge,
  resolveThreadRowStatusDisplay,
  useAcknowledgeThreadWoke,
} from "../threads/ThreadRowDetails";
import { shouldFadeThreadRow } from "../threads/thread-row-emphasis";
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
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListWokeAt,
  resolveThreadListSnoozePresets,
} from "@t3tools/client-runtime/state/thread-list";
import { olderSettledScopes } from "../threads/useThreadList";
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
import { useListedThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { homeAgeLabel } from "./homeRowAge";
import {
  deriveHomeOnePageWithPins,
  homeCardAccessibilityActions,
  homeCardActionsVariant,
  homeCardMarkAction,
} from "./homeOnePageRows";
import { HomeCardActions } from "./HomeCardActions";
import { HomeCardTitle } from "./HomeCardTitle";
import { HomeHeaderRow } from "./HomeHeaderRow";
import { homeHeaderShortcuts } from "./homeHeaderShortcuts";
import { HomeSinceFeed } from "./HomeSinceFeed";
import { HomeStepBar } from "./HomeStepBar";
import { ThreadSwipeable } from "./thread-swipe-actions";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { formatPredecessorTimeLabel } from "@t3tools/client-runtime/state/threadHistoryTime";

const sectionColor: Record<HomeDashboardSection, string> = {
  needs: "text-warning-foreground",
  waiting: "text-foreground-muted",
  done: "text-foreground",
  wrapped: "text-foreground-muted",
  running: "text-adaptive-sky-600-400",
};

const blockColor: Record<HomeOnePageSection, string> = {
  needs: "text-warning-foreground",
  finished: "text-foreground",
  progress: "text-adaptive-sky-600-400",
  running: "text-adaptive-sky-600-400",
  wrapped: "text-foreground-muted",
};

const CONTEXT_TONE_COLOR = {
  normal: "text-foreground-muted",
  warn: "text-warning-foreground",
  critical: "text-adaptive-rose-600-400",
} as const;

function clockLabel(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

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
  /** The environments whose checklists feed the Checklist pill's count and the Since feed. */
  readonly checklistEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** The last "Mark seen" (ISO time); the Since feed lists what happened after it. */
  readonly feedSeenAt: string | null;
  readonly onMarkFeedSeen: () => void;
  /** The workspace list header: brand, search and filter menu (Android's app bar). */
  readonly header: ReactNode;
  /** The project pills, plus on iOS the environment menu, which the native toolbar does not hold. */
  readonly filters: ReactNode;
  /** The checklist section the Checklist item in the counts row turns on, listed above the threads; null when off. */
  readonly checklist?: ReactNode;
  readonly showChecklist: boolean;
  readonly onShowChecklistChange: (show: boolean) => void;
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
  /** How far above the bottom the list must end to stay clear of the notice pill. */
  readonly noticeClearance?: number;
  readonly onComposerHeightChange?: (height: number) => void;
  /** The Chats list's thread actions, offered on long press. */
  readonly threadActions: HomeThreadActions;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, until: string) => Promise<boolean>;
  /** Marks the threads' "Blocked on your step" asks read (or unread again when `read` is false). */
  readonly onMarkAsksRead: (
    threads: ReadonlyArray<EnvironmentThreadShell>,
    read: boolean,
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const rowLayout = useThreadRowLayout();
  const resolveMessage = useMessages();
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
  const [composerHeight, setComposerHeight] = useState(0);
  const [readNeedsOpen, setReadNeedsOpen] = useState(false);
  const {
    snoozePresetsByEnvironmentId,
    autoSnoozeEnvironmentIds,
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
  // Pinned threads keep the user's own order in their own group above Needs you.
  const onePage = deriveHomeOnePageWithPins(rows, props.pinReorder.shownOrder, resolveMessage);
  const pinnedRows = onePage.pinned;
  const threadTitles = useMemo(() => buildHomeThreadTitleIndex(props.threads), [props.threads]);
  const selectTab = useSelectWorkspaceTab();
  const hiddenTabs = useHiddenNavigationTabs();
  const checklistSnapshots = useChecklistSnapshots(props.checklistEnvironmentIds);
  const nextCheckByThreadKey = useThreadNextChecks(props.checklistEnvironmentIds);
  const feedEntries = useMemo(
    () =>
      deriveHomeSinceFeed({
        threads: props.threads,
        checklist: checklistSnapshots.flatMap(({ environmentId, snapshot }) =>
          snapshot?.state === "ok" ? snapshot.items.map((item) => ({ environmentId, item })) : [],
        ),
        seenAt: props.feedSeenAt,
        now,
        delegatedUnderParent: props.delegatedUnderParent,
        resolve: resolveMessage,
      }),
    [
      checklistSnapshots,
      now,
      props.delegatedUnderParent,
      props.feedSeenAt,
      props.threads,
      resolveMessage,
    ],
  );
  const openChecklistCount = checklistSnapshots.reduce(
    (total, { snapshot }) =>
      snapshot?.state === "ok" ? total + countOpenChecklistItems(snapshot.items) : total,
    0,
  );
  // Hardware-keyboard jumps count the threads in the order they are drawn.
  useListedThreadJumpShortcuts(
    [
      ...pinnedRows,
      ...onePage.needs.flatMap((group) => group.rows),
      ...onePage.blocks.flatMap((block) => block.projects.flatMap((project) => project.rows)),
    ].map((row) => row.thread),
    props.onOpenThread,
    props.visible,
  );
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
  const renderRow = (
    row: (typeof rows)[number],
    block: HomeOnePageSection,
    showProject: boolean,
  ) => (
    <HomeDashboardRow
      key={row.thread.id}
      thread={row.thread}
      section={row.section}
      block={block}
      projectName={showProject ? row.projectName : undefined}
      timeLabel={homeAgeLabel}
      subagentTitle={homeWaitingOnSubagentTitle(row.thread, threadTitles)}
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
      nextCheckText={
        nextCheckByThreadKey.get(scopedThreadKey(row.thread.environmentId, row.thread.id)) ?? null
      }
      actions={props.threadActions}
      reorder={props.pinReorder}
      snoozePresets={snoozePresetsByEnvironmentId.get(row.thread.environmentId)}
      autoSnoozeSupported={autoSnoozeEnvironmentIds.has(row.thread.environmentId)}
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
      wokeAt={resolveThreadListWokeAt(row.thread, { now })}
      searchMatch={props.searchMatchByKey.get(
        threadSearchMatchKey({ environmentId: row.thread.environmentId, threadId: row.thread.id }),
      )}
      searchQuery={props.searchQuery}
      selected={scopedThreadKey(row.thread.environmentId, row.thread.id) === selectedThreadKey}
      fullSwipeWidth={surfaceLayout.fullSwipeWidth}
      onOpen={() => props.onOpenThread(resolveHomeOpenTarget(props.threads, row.thread))}
      onOpenPullRequests={props.onOpenThreadPullRequests}
      onSettle={() => props.onSettleThread(row.thread)}
      onSnooze={(until) => props.onSnoozeThread(row.thread, until)}
      onMarkAsksRead={props.onMarkAsksRead}
    />
  );

  const renderBlock = (section: HomeOnePageSection) => {
    const block = onePage.blocks.find((candidate) => candidate.section === section);
    if (block === undefined) return null;
    return (
      <View key={block.section} className="gap-3">
        <View className="flex-row items-center gap-2">
          <Text className={`${blockColor[block.section]} text-sm font-semibold`}>
            {resolveMessage(block.title)}
          </Text>
          <Text className="rounded-md bg-subtle px-1.5 py-0.5 text-xs text-foreground-muted">
            {block.count}
          </Text>
        </View>
        {/* One heading per project, in the order the rows first name it. */}
        {block.projects.map(({ key, rows: projectRows }) => (
          <View key={key} className="gap-2">
            <View className="flex-row items-center gap-1.5">
              {projectIcon(key, 15)}
              <Text className="text-xs text-foreground-secondary">
                {projectRows[0]?.projectName}
              </Text>
            </View>
            {projectRows.map((row) => renderRow(row, block.section, false))}
          </View>
        ))}
      </View>
    );
  };
  const sinceFeed = (
    <HomeSinceFeed
      entries={feedEntries}
      nowMs={Date.parse(now)}
      seenLabel={props.feedSeenAt === null ? null : clockLabel(props.feedSeenAt)}
      projectName={(thread) =>
        projectNames.get(`${thread.environmentId}:${thread.projectId}`) ?? null
      }
      onOpen={(thread) => props.onOpenThread(resolveHomeOpenTarget(props.threads, thread))}
      onMarkSeen={props.onMarkFeedSeen}
    />
  );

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
  const pinnedSection =
    pinnedRows.length === 0 ? null : (
      <View className="gap-2">
        <View className="flex-row items-center gap-1.5">
          <SymbolView name="pin" size={13} tintColorClassName="accent-icon-muted" />
          <Text className="text-sm font-semibold text-foreground-secondary">
            <T>
              Pinned <Var>{pinnedRows.length}</Var>
            </T>
          </Text>
        </View>
        {/* Pinned rows keep the user's own order, so no block regroups or re-sorts them. */}
        {pinnedRows.map((row) => renderRow(row, homeOnePageSection(row), true))}
      </View>
    );
  const pendingSection =
    props.pendingTasks.length === 0 ? null : (
      <View className="gap-2">
        <Text className="text-sm font-semibold text-foreground-secondary">
          <T>
            Unsent <Var>{props.pendingTasks.length}</Var>
          </T>
        </Text>
        <View className="overflow-hidden rounded-xl">
          {props.pendingTasks.map((pendingTask) => (
            <ThreadListPendingRow
              key={pendingTask.key}
              rowLayout={rowLayout}
              projectIconFallbacks={undefined}
              pane={sidebarSurface ? "sidebar" : "screen"}
              projectDisplayName={
                projectNames.get(
                  scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
                ) ?? null
              }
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
        contentContainerClassName="gap-5"
        contentContainerStyle={{
          paddingLeft: surfaceLayout.paddingLeft,
          paddingRight: surfaceLayout.paddingRight,
          paddingTop: Platform.OS === "android" ? 8 : contentTopInset + 8,
          paddingBottom: Math.max(composerHeight + 16, props.noticeClearance ?? 0),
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
        <HomeHeaderRow
          openChecklistCount={openChecklistCount}
          checklistOpen={props.showChecklist}
          onToggleChecklist={() => props.onShowChecklistChange(!props.showChecklist)}
          shortcuts={homeHeaderShortcuts(hiddenTabs, selectTab, resolveMessage)}
        />
        {props.filters}
        {props.checklist}
        {rows.length === 0 && props.pendingTasks.length === 0 ? (
          <Text className="py-4 text-center text-sm text-foreground-muted">
            {searching
              ? gt`No threads matching "${{ value: props.searchQuery.trim() }}".`
              : emptyState
                ? `${emptyState.title}. ${emptyState.detail}`
                : gt`Nothing on Home right now.`}
          </Text>
        ) : null}
        {pendingSection}
        {pinnedSection}
        {onePage.needs.length > 0 || onePage.readNeeds.length > 0 ? (
          <View className="gap-3">
            <View className="flex-row items-center gap-2">
              <Text className={`${blockColor.needs} text-sm font-semibold`}>
                <T>Needs you</T>
              </Text>
              <Text className="rounded-md bg-subtle px-1.5 py-0.5 text-xs text-foreground-muted">
                {onePage.needs.reduce((total, group) => total + group.rows.length, 0)}
              </Text>
            </View>
            {onePage.needs.map((group) => (
              <View key={group.priority} className="gap-2">
                <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
                  <Text className="rounded-full border border-warning/40 px-2 py-0.5 text-2xs font-semibold text-warning-foreground">
                    {group.label}
                  </Text>
                  <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted">
                    {group.hint}
                  </Text>
                  {group.rows.some((row) => isHomeAskMarkable(row.thread)) ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Mark all as read`}
                      onPress={() =>
                        void props.onMarkAsksRead(
                          group.rows.map((row) => row.thread),
                          true,
                        )
                      }
                      className="ml-auto rounded-lg border border-border px-2 py-1 active:opacity-70"
                    >
                      <Text className="text-xs font-medium text-foreground">
                        <T>Mark all as read</T>
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {group.rows.map((row) => renderRow(row, "needs", true))}
              </View>
            ))}
            {onePage.readNeeds.length > 0 ? (
              <View className="gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: readNeedsOpen }}
                  onPress={() => setReadNeedsOpen((open) => !open)}
                  className="flex-row items-center gap-1.5 active:opacity-70"
                >
                  <SymbolView
                    name={readNeedsOpen ? "chevron.down" : "chevron.right"}
                    size={11}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text className="text-xs text-foreground-muted">
                    <T>
                      Read (<Var>{onePage.readNeeds.length}</Var>)
                    </T>
                  </Text>
                </Pressable>
                {readNeedsOpen
                  ? onePage.readNeeds.map((row) => renderRow(row, "needs", true))
                  : null}
              </View>
            ) : null}
          </View>
        ) : null}
        {renderBlock("finished")}
        {sinceFeed}
        {renderBlock("progress")}
        {renderBlock("running")}
        {renderBlock("wrapped")}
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
        <SidebarUsage />
      </HomeScrollView>
      <HomeComposer
        surface={surfaceLayout.surface}
        projects={props.projects}
        onThreadStarted={props.onOpenStartedThread}
        onHeightChange={(height) => {
          setComposerHeight(height);
          props.onComposerHeightChange?.(height);
        }}
      />
    </View>
  );
}

function HomeDashboardRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly section: HomeDashboardSection;
  /** The one-page block the card lists in. */
  readonly block: HomeOnePageSection;
  /** The subagent a running thread waits on, for its "Waiting on subagent" line. */
  readonly subagentTitle: string | null;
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
  /** "Next check 11:05 AM" from a scheduled task bound to this thread (D589); shown while idle. */
  readonly nextCheckText: string | null;
  readonly actions: HomeThreadActions;
  readonly reorder: HomeThreadReorder;
  readonly snoozePresets: Parameters<typeof resolveThreadListSnoozePresets>[0]["presets"];
  readonly autoSnoozeSupported: boolean;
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
  readonly onMarkAsksRead: (
    threads: ReadonlyArray<EnvironmentThreadShell>,
    read: boolean,
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { thread } = props;
  const draft = useComposerDraft(scopedThreadKey(thread.environmentId, thread.id));
  const hasUnsentDraft = composerDraftHasUserContent(draft);
  const pr = useThreadPr(thread);
  const acknowledgeWoke = useAcknowledgeThreadWoke(thread, props.wokeAt);
  // Working and waiting rows sit back, as in the Chats list.
  const rowStatus = resolveThreadRowStatusDisplay(thread, props.wokeAt).status;
  const recede = shouldFadeThreadRow({ status: rowStatus, selected: props.selected });
  // Idle cards show their next scheduled check (D589) in the meta line; the status keeps its slot.
  const nextCheckText =
    props.nextCheckText !== null && props.block !== "needs" && statusShowsNextCheck(rowStatus)
      ? props.nextCheckText
      : null;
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
  const contextLabel = homeContextLabel(thread);
  // The Chats list's swipe actions: Settle, and Snooze with its preset menu and Custom….
  const snoozePresets = resolveThreadListSnoozePresets({
    secondary: "snooze",
    now: props.now,
    presets: props.snoozePresets,
    autoSnooze: props.autoSnoozeSupported,
  });
  const snoozeActions: MenuAction[] = [
    ...snoozePresets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
    })),
    { id: "snooze:custom", title: gt`Custom…` },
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
    const selection = resolveThreadListSnoozeMenuSelection({
      event: nativeEvent.event,
      displayedPresets: snoozePresets,
      now: new Date(),
      presets: props.snoozePresets,
      resolve: resolveMessage,
    });
    if (selection._tag === "selected") void props.onSnooze(selection.preset.snoozedUntil);
    else if (selection._tag === "expired") {
      Dialog.alert(
        gt`Could not snooze thread`,
        gt`That snooze time has passed. Choose another time.`,
      );
    }
  };
  const cardVariant = homeCardActionsVariant(props.block, thread);
  const cardAccessibilityActions = homeCardAccessibilityActions(
    cardVariant,
    snoozeActions,
    resolveMessage,
  );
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
          accessibilityLabel: gt`Settle ${{ title }}`,
          icon: "checkmark",
          label: gt`Settle`,
          onPress: () => void props.onSettle(),
        }}
        secondaryAction={{
          accessibilityLabel: gt`Choose when to snooze ${{ title }}`,
          icon: "clock",
          label: gt`Snooze`,
          menu: {
            actions: snoozeActions,
            onPressAction: handleSnoozeAction,
            title: gt`Snooze until`,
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
              accessibilityHint={gt`Opens the thread. Swipe left for settle and snooze actions, long press for more.`}
              // The card is one VoiceOver element, so Settle and Snooze are reached as its actions.
              accessibilityActions={cardAccessibilityActions}
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "settle") void props.onSettle();
                else if (nativeEvent.actionName === "mark-read")
                  void props.onMarkAsksRead([thread], true);
                else if (nativeEvent.actionName === "mark-unread")
                  void props.onMarkAsksRead([thread], false);
                else handleSnoozeAction({ nativeEvent: { event: nativeEvent.actionName } });
              }}
              onPress={() => {
                close();
                props.onOpen();
              }}
              // A read ask recedes like the other quiet rows.
              style={
                recede || homeCardMarkAction(cardVariant) === "unread"
                  ? { opacity: 0.55 }
                  : undefined
              }
              className={cn(
                "gap-3 rounded-xl border px-3 py-3",
                props.selected ? "border-transparent bg-thread-selected" : "border-border bg-card",
              )}
            >
              <View className="min-w-0 gap-2">
                {props.projectName ? (
                  <Text numberOfLines={1} className="text-2xs text-foreground-muted">
                    {props.projectName}
                  </Text>
                ) : null}
                <HomeCardTitle
                  title={title}
                  colorClassName={
                    props.selected ? selectedThreadRowColors.foregroundClassName : "text-foreground"
                  }
                  regenerating={thread.titleRegeneration != null}
                />
                <ThreadComputeClaim thread={thread} />
                <ThreadRowMetaLine
                  thread={thread}
                  selected={props.selected}
                  pane={sidebarSurface ? "sidebar" : "screen"}
                  environmentLabel={props.environmentLabel}
                  environmentMachine={props.environmentMachine}
                  providerInstance={props.providerInstance}
                  providers={props.providers}
                  pr={pr}
                  leading={
                    <>
                      {hasUnsentDraft ? <ThreadDraftTag /> : null}
                      {props.waitingCount ? (
                        <Text className="rounded-full border border-warning/40 px-2 py-0.5 text-2xs text-warning-foreground">
                          {props.waitingCount}{" "}
                          {props.waitingCount === 1
                            ? gt`thread waiting on this`
                            : gt`threads waiting on this`}
                        </Text>
                      ) : null}
                      {chainLabel === null ? null : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`${{ chainLabel }} in this chain`}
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
                      {contextLabel === null ? null : (
                        <Text
                          accessibilityLabel={gt`Context ${{ text: contextLabel.text }} tokens`}
                          className={`text-xs ${CONTEXT_TONE_COLOR[contextLabel.tone]}`}
                        >
                          {contextLabel.text}
                        </Text>
                      )}
                      {props.hasQueuedMessages ? (
                        <QueuedMessageIcon selected={props.selected} />
                      ) : null}
                      {thread.pinnedAt != null ? (
                        <SymbolView
                          name="pin"
                          size={11}
                          tintColorClassName="accent-icon-muted"
                          type="monochrome"
                        />
                      ) : null}
                      {nextCheckText === null ? null : (
                        <ThreadNextCheck
                          text={nextCheckText}
                          textClassName={
                            props.selected
                              ? selectedThreadRowColors.mutedForegroundClassName
                              : "text-foreground-muted"
                          }
                          iconTintClassName={
                            props.selected
                              ? selectedThreadRowColors.mutedIconTintClassName
                              : "accent-icon-muted"
                          }
                          iconSize={11}
                        />
                      )}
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
                    </>
                  }
                  onOpenPullRequests={() => {
                    close();
                    if (pr) props.onOpenPullRequests(thread, pr);
                  }}
                />
                {props.searchMatch ? (
                  <ThreadSearchMatchExcerpt
                    match={props.searchMatch}
                    query={props.searchQuery}
                    selected={props.selected}
                  />
                ) : null}
                {/* Only rows that need you read the thread's requests; that subscribes to the thread. */}
                {props.block === "needs" ? <HomeDashboardRequest thread={thread} /> : null}
                {props.block === "needs" && thread.homeAskText ? (
                  <Text numberOfLines={2} className="text-sm font-medium text-foreground">
                    {workflowInlinePlain(thread.homeAskText)}
                  </Text>
                ) : null}
                {props.section === "waiting" && props.waitingOn ? (
                  <View className="flex-row items-center gap-1">
                    <Text className="text-xs text-foreground-muted">
                      <T>Waiting on</T>
                    </Text>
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
                      <Text className="text-xs text-warning-foreground">
                        <T>→ needs you</T>
                      </Text>
                    ) : null}
                    {thread.homeAutoWaitActive ? (
                      <Text className="text-2xs text-foreground-muted">auto</Text>
                    ) : null}
                  </View>
                ) : null}
                {(props.block === "finished" || props.block === "wrapped") &&
                thread.homeDoneText ? (
                  <Text numberOfLines={3} className="text-xs text-foreground-muted">
                    {workflowOneLine(thread.homeDoneText)}
                  </Text>
                ) : null}
                {props.block === "progress" ? <HomeStepBar thread={thread} /> : null}
                {props.subagentTitle !== null ? (
                  <Text numberOfLines={2} className="text-xs text-foreground-muted">
                    <T>
                      Waiting on subagent <Var>{props.subagentTitle}</Var>
                    </T>
                  </Text>
                ) : null}
                {chainOpen ? (
                  <View className="gap-0.5 border-t border-border pt-2">
                    {props.predecessors.map((previous) => {
                      const entry = homeChainEntryLabel(previous, resolveMessage);
                      return (
                        <Pressable
                          key={previous.id}
                          accessibilityRole="link"
                          accessibilityLabel={gt`Open ${{ text: entry.text }}`}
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
                          <Text className="text-xs text-foreground-muted">
                            {formatPredecessorTimeLabel(
                              previous,
                              props.now,
                              undefined,
                              resolveMessage,
                            )}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
              <HomeCardActions
                variant={cardVariant}
                title={title}
                snoozeActions={snoozeActions}
                onSnoozeAction={handleSnoozeAction}
                onOpen={() => {
                  close();
                  props.onOpen();
                }}
                onSettle={() => void props.onSettle()}
                onMarkRead={() => void props.onMarkAsksRead([thread], true)}
                onMarkUnread={() => void props.onMarkAsksRead([thread], false)}
              />
            </Pressable>
          </HomeThreadActionMenu>
        )}
      </ThreadSwipeable>
    </View>
  );
}

function HomeDashboardRequest(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const pending = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({
      environmentId: props.thread.environmentId,
      threadId: props.thread.id,
    }),
  );
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const approval = pending?.approvals[0];
  const userInput = useThreadUserInput(props.thread, pending?.userInputs ?? []);
  const input = userInput.activePendingUserInput;
  const canOperateThread = useEnvironmentScope(
    props.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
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
  return (
    <>
      {approval ? (
        <View className="gap-2">
          <Text className="text-sm text-foreground">{approval.detail ?? approval.requestKind}</Text>
          {rejecting ? (
            <TextInput
              accessibilityLabel={gt`Rejection reason (optional)`}
              placeholder={gt`Reason, optional; sent to the thread`}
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
              <Text className="text-xs text-primary-foreground">
                <T>Approve</T>
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={approval.responseCapability !== "live"}
              onPress={() => (rejecting ? void approve("decline") : setRejecting(true))}
              className="rounded-lg border border-danger-border bg-danger px-3 py-2"
            >
              <Text className="text-xs text-danger-foreground">
                {rejecting ? gt`Send reject` : gt`Reject`}
              </Text>
            </Pressable>
            {rejecting ? (
              <Pressable onPress={() => setRejecting(false)} className="px-2 py-2">
                <Text className="text-xs text-foreground-secondary">
                  <T>Cancel</T>
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : input ? (
        <PendingUserInputForm
          inFlow
          environmentId={props.thread.environmentId}
          threadId={props.thread.id}
          workspaceRoot={null}
          canOperateThread={canOperateThread}
          pendingUserInput={input}
          drafts={userInput.activePendingUserInputDrafts}
          answers={userInput.activePendingUserInputAnswers}
          respondingUserInputId={userInput.respondingUserInputId}
          onSelectOption={userInput.onSelectUserInputOption}
          onChangeCustomAnswer={userInput.onChangeUserInputCustomAnswer}
          onSubmit={userInput.onSubmitUserInput}
          onDismiss={userInput.onDismissUserInput}
        />
      ) : null}
    </>
  );
}
