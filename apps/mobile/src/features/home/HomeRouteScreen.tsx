import { useAtomValue } from "@effect/atom-react";
import { uuidv4 } from "../../lib/uuid";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { use, useMemo, useState } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNavigation } from "@react-navigation/native";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useRememberThreadSearch } from "./useThreadSearchHistory";
import { useDelegatedUnderParent, useProjects } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import {
  useSavedEnvironmentLabels,
  useSavedRemoteConnections,
} from "../../state/use-remote-environment-registry";
import { useWorkspaceState } from "../../state/workspace";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import { filterHomeThreadsWithMatches } from "./filterHomeThreads";
import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  homeProjectDisplayNamesByKey,
  buildHomeProjectScopes,
  resolveHomeProjectFilterScopes,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { ThreadListFilters } from "./ThreadListFilters";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import { useHomePinReorder } from "./home-pin-reorder";
import { HomeComposer } from "./HomeComposer";
import { HomeDashboardScreen } from "./HomeDashboardScreen";
import { HomeChecklistSection } from "./HomeChecklistSection";
import { deriveHomeEmptyState } from "./home-empty-state";

export function HomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const environmentLabelsById = useSavedEnvironmentLabels();
  const [noticeClearance, setNoticeClearance] = useState(0);
  const [composerHeight, setComposerHeight] = useState(0);
  const delegatedUnderParent = useDelegatedUnderParent();
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (threadsTab?.query ?? localSearchQuery);
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(
    visible && !searching && (!layout.usesSplitView || Boolean(nativePrimaryColumn)),
  );
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(
      searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
      visible,
    ),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const rememberQuery = useRememberThreadSearch();
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  // A thread listed for a message match opens at that message, by tap or by shortcut.
  const openThreadAtMatch = (thread: EnvironmentThreadShell) => {
    const messageId = messageMatchByKey.get(
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
    )?.messageId;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) => {
    openThreadAtMatch(thread);
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  };
  const handleNewThreadOnBranch = (thread: EnvironmentThreadShell) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  };

  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    markAsksRead,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = threadListActions;
  const openThreadPullRequests = useOpenThreadPullRequests();
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKeys,
    setShowChecklist,
    setChecklistShowFinished,
    setChecklistView,
    setFeedSeenAt,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        m,
      ),
    [listOptions.projectGroupingMode, projects, selectedEnvironmentId, m],
  );
  const projectPills = useMemo(
    () =>
      pickableProjectGroups(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads,
          pendingTasks: [],
          projectSortOrder: "updated_at",
        }),
      ).map((scope) => ({
        key: scope.key,
        label: scope.title,
        project: scope.representative,
      })),
    [projectScopes, threads],
  );
  // The project pills: any number of projects; none selected lists every project.
  const selectedProjectScopes = useMemo(
    () =>
      resolveHomeProjectFilterScopes(projectScopes, projects, {
        selectedProjectKeys: listOptions.selectedProjectKeys,
        projectGroupingMode: listOptions.projectGroupingMode,
      }),
    [projectScopes, projects, listOptions.selectedProjectKeys, listOptions.projectGroupingMode],
  );
  const selectedProjectKeys = selectedProjectScopes?.map((scope) => scope.key) ?? [];
  const projectRefs = selectedProjectScopes?.flatMap((scope) => scope.projectRefs) ?? null;
  // The checklist names a project by its title, so a grouped scope selects each member's title.
  // Selecting every pill lists every project, like no selection: checklist items may name projects
  // that have no pill.
  const selectedProjectTitles = useMemo(
    () =>
      selectedProjectScopes === null || selectedProjectScopes.length >= projectScopes.length
        ? []
        : selectedProjectScopes.flatMap((scope) => [
            scope.title,
            ...scope.projects.map((project) => project.title),
          ]),
    [selectedProjectScopes, projectScopes],
  );
  const checklistEnvironmentIds = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        (selectedEnvironmentId === null || environment.environmentId === selectedEnvironmentId),
    )
    .map((environment) => environment.environmentId);
  // Message matches come from the connected environments in scope, as in the Chats list.
  const searchEnvironmentIds = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        (selectedEnvironmentId === null || environment.environmentId === selectedEnvironmentId),
    )
    .map((environment) => environment.environmentId);
  const projectDisplayNameByKey = useMemo(
    () => homeProjectDisplayNamesByKey(projects, projectScopes),
    [projects, projectScopes],
  );
  const { searchMatches: threadSearchMatchByKey } = useThreadListSearchMatches({
    projectDisplayNameByKey,
    selectedThreadKey: null,
    threads,
    projects,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs,
    query: searchQuery,
  });
  const listNow = useThreadListNow(threads);
  const pinReorder = useHomePinReorder(threads, listNow);
  const { threads: homeThreads, contentOnlyKeys } = filterHomeThreadsWithMatches({
    threads,
    environmentId: selectedEnvironmentId,
    projectRefs,
    searchQuery,
    contentMatchKeys: new Set(threadSearchMatchByKey.keys()),
    nowMs: Date.parse(listNow),
  });
  // Only rows listed for their messages show the message and open at it.
  const messageMatchByKey = new Map(
    [...threadSearchMatchByKey].filter(([key]) => contentOnlyKeys.has(key)),
  );
  // Nothing to list in any scope: say why (no environment, still loading, no projects).
  const hasAnyThreads =
    threads.some((thread) => thread.archivedAt === null) || pendingTasks.length > 0;
  const homeEmptyState = hasAnyThreads ? null : deriveHomeEmptyState(catalogState, projects.length);
  const listHeader = (
    <WorkspaceListHeader
      accessibilityLabel={gt`T3 Code, Threads`}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
      search={{
        value: searchQuery,
        onChangeText: setSearchQuery,
        placeholder: gt({ context: "search field placeholder" })`Search`,
        accessibilityLabel: gt`Search threads`,
      }}
      filter={{
        customized: selectedEnvironmentId !== null || selectedProjectKeys.length > 0,
        // Projects are chosen with the pills in the list, which hold any number of them.
        items: buildHomeListFilterMenuItems({
          environments,
          projects: [],
          selectedEnvironmentId,
          selectedProjectKey: null,
          onEnvironmentChange: setSelectedEnvironmentId,
          onProjectChange: () => {},
        }),
      }}
    />
  );

  const openStartedThread = (thread: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) =>
    selectThreadRoute({
      environmentId: String(thread.environmentId),
      threadId: String(thread.threadId),
    });

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        composer={
          <HomeComposer
            projects={projects}
            onThreadStarted={openStartedThread}
            onHeightChange={() => undefined}
          />
        }
      />
    );
  }

  return (
    <>
      <HomeDashboardScreen
        visible={visible}
        projects={projects}
        threads={homeThreads}
        delegatedUnderParent={delegatedUnderParent}
        environmentId={selectedEnvironmentId}
        projectRefs={projectRefs}
        searchQuery={searchQuery}
        searchMatchByKey={messageMatchByKey}
        pendingTasks={pendingTasks}
        savedConnectionsById={savedConnectionsById}
        emptyState={homeEmptyState}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onSelectPendingTask={openPendingTask}
        onDeletePendingTask={confirmDeletePendingTask}
        checklistEnvironmentIds={checklistEnvironmentIds}
        feedSeenAt={listOptions.feedSeenAt}
        onMarkFeedSeen={() => setFeedSeenAt(new Date().toISOString())}
        header={listHeader}
        showChecklist={listOptions.showChecklist}
        onShowChecklistChange={setShowChecklist}
        checklist={
          listOptions.showChecklist ? (
            <HomeChecklistSection
              environmentIds={checklistEnvironmentIds}
              projectTitles={selectedProjectTitles}
              showFinished={listOptions.checklistShowFinished}
              onShowFinishedChange={setChecklistShowFinished}
              mode={listOptions.checklistView}
              onModeChange={setChecklistView}
              threads={threads}
              onOpenThread={handleSelectThread}
            />
          ) : null
        }
        filters={
          Platform.OS === "android" || (Platform.OS === "ios" && workspace) ? (
            <ThreadListFilters
              gutter={0}
              showEnvironmentMenu={Platform.OS === "ios"}
              environments={environments}
              projects={projectPills}
              selectedEnvironmentId={selectedEnvironmentId}
              selectedProjectKeys={selectedProjectKeys}
              onEnvironmentChange={setSelectedEnvironmentId}
              onProjectKeysChange={setSelectedProjectKeys}
            />
          ) : null
        }
        onOpenThread={handleSelectThread}
        onOpenThreadPullRequests={openThreadPullRequests}
        onOpenStartedThread={openStartedThread}
        onComposerHeightChange={setComposerHeight}
        onSettleThread={settleThread}
        onSnoozeThread={snoozeThread}
        onMarkAsksRead={markAsksRead}
        threadActions={{
          onArchiveThread: archiveThread,
          onDeleteThread: confirmDeleteThread,
          onSettleThread: settleThread,
          onSnoozeThread: snoozeThread,
          onUnsnoozeThread: unsnoozeThread,
          onUnsettleThread: unsettleThread,
          onPinThread: pinThread,
          onUnpinThread: unpinThread,
          onSetThreadAutoSettle: setThreadAutoSettle,
          onRenameThread: renameThread,
          onRegenerateThreadTitle: regenerateThreadTitle,
          onNewThreadOnBranch: handleNewThreadOnBranch,
          onMoveThread: moveThread,
        }}
        pinReorder={pinReorder}
        noticeClearance={noticeClearance}
      />
      <ThreadUndoNotice
        visible={visible}
        onOpenThread={selectThreadRoute}
        onClearanceChange={setNoticeClearance}
        composerHeight={composerHeight}
      />
    </>
  );
}
