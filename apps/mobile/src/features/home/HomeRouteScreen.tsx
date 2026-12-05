import { useAtomValue } from "@effect/atom-react";
import { SidebarUsage } from "../usage/SidebarUsage";
import { homeDashboardOpenAtom, setHomeDashboardOpen } from "./home-dashboard-open";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { uuidv4 } from "../../lib/uuid";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import { use } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Platform } from "react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";

import { useDelegatedUnderParent, useProjects } from "../../state/entities";
import { useThreadSearch } from "../../state/queries";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { AndroidHomeFabLayout } from "./AndroidHomeFab";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import { filterHomeThreads } from "./filterHomeThreads";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { ThreadListFilters } from "./ThreadListFilters";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import { HomeDashboardScreen } from "./HomeDashboardScreen";
import { deriveHomeEmptyState } from "./home-empty-state";

export function HomeRouteScreen() {
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  const delegatedUnderParent = useDelegatedUnderParent();
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabs();
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const showHomeDashboard = useAtomValue(homeDashboardOpenAtom);
  const searchQuery =
    Platform.OS === "android"
      ? primarySidebarSearchQuery
      : (workspace?.state.tabs.threads.query ?? localSearchQuery);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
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

  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = useThreadListActions();
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const environments = homeListFilterEnvironments(workspaceEnvironments);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setHomeLayout,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes({
        projects,
        environmentId: selectedEnvironmentId,
        projectGroupingMode: listOptions.projectGroupingMode,
      }),
    [listOptions.projectGroupingMode, projects, selectedEnvironmentId],
  );
  const projectFilterOptions = useMemo(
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
      })),
    [projectScopes, threads],
  );
  const selectedProjectScope = resolveHomeProjectFilterScope(projectScopes, projects, listOptions);
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const projectRefs = selectedProjectScope?.projectRefs ?? null;
  // Message matches come from the connected environments in scope, as in the Chats list.
  const searchEnvironmentIds = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        (selectedEnvironmentId === null || environment.environmentId === selectedEnvironmentId),
    )
    .map((environment) => environment.environmentId);
  const threadSearch = useThreadSearch(
    searchEnvironmentIds,
    searchQuery,
    projectRefs === null ? {} : { projectIds: projectRefs.map((ref) => ref.projectId) },
  );
  const threadSearchMatchByKey = useThreadListSearchMatches(threads, threadSearch);
  const listNow = useThreadListNow(threads);
  const homeThreads = filterHomeThreads({
    threads,
    environmentId: selectedEnvironmentId,
    projectRefs,
    searchQuery,
    contentMatchKeys: new Set(threadSearchMatchByKey.keys()),
    nowMs: Date.parse(listNow),
  });
  // Nothing to list in any scope: say why (no environment, still loading, no projects).
  const hasAnyThreads =
    threads.some((thread) => thread.archivedAt === null) || pendingTasks.length > 0;
  const homeEmptyState = hasAnyThreads ? null : deriveHomeEmptyState(catalogState, projects.length);
  const listHeader = (
    <WorkspaceListHeader
      accessibilityLabel="T3 Code, Threads"
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
      search={{
        value: searchQuery,
        onChangeText: setSearchQuery,
        placeholder: "Search",
        accessibilityLabel: "Search threads",
      }}
      filter={{
        customized: selectedEnvironmentId !== null || selectedProjectKey !== null,
        items: buildHomeListFilterMenuItems({
          environments,
          projects: projectFilterOptions,
          selectedEnvironmentId,
          selectedProjectKey,
          onEnvironmentChange: setSelectedEnvironmentId,
          onProjectChange: setSelectedProjectKey,
        }),
      }}
    />
  );

  if (showHomeDashboard) {
    return (
      <HomeDashboardScreen
        visible={visible}
        projects={projects}
        threads={homeThreads}
        delegatedUnderParent={delegatedUnderParent}
        environmentId={selectedEnvironmentId}
        projectRefs={projectRefs}
        searchQuery={searchQuery}
        pendingTasks={pendingTasks}
        savedConnectionsById={savedConnectionsById}
        emptyState={homeEmptyState}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onSelectPendingTask={openPendingTask}
        onDeletePendingTask={confirmDeletePendingTask}
        layout={listOptions.homeLayout}
        onLayoutChange={setHomeLayout}
        header={listHeader}
        filters={
          Platform.OS === "ios" && workspace ? (
            <ThreadListFilters
              gutter={0}
              environments={environments}
              projects={pickableProjectGroups(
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
              }))}
              selectedEnvironmentId={selectedEnvironmentId}
              selectedProjectKey={selectedProjectKey}
              onEnvironmentChange={setSelectedEnvironmentId}
              onProjectChange={setSelectedProjectKey}
            />
          ) : null
        }
        onBack={() => setHomeDashboardOpen(false)}
        onOpenThread={handleSelectThread}
        onOpenStartedThread={(thread) =>
          selectThreadRoute({
            environmentId: String(thread.environmentId),
            threadId: String(thread.threadId),
          })
        }
        onSettleThread={settleThread}
        onSnoozeThread={snoozeThread}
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
        }}
      />
    );
  }

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <AndroidHomeFabLayout
      onStartNewTask={startNewTask}
      footer={Platform.OS === "android" ? <SidebarUsage /> : undefined}
    >
      <>
        {listHeader}

        <HomeScreen
          catalogState={catalogState}
          environments={environments}
          onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
          onArchiveThread={archiveThread}
          onDeleteThread={confirmDeleteThread}
          onSettleThread={settleThread}
          onSnoozeThread={snoozeThread}
          onUnsnoozeThread={unsnoozeThread}
          onUnsettleThread={unsettleThread}
          onPinThread={pinThread}
          onUnpinThread={unpinThread}
          onSetThreadAutoSettle={setThreadAutoSettle}
          onMoveThread={moveThread}
          onRenameThread={renameThread}
          onRegenerateThreadTitle={regenerateThreadTitle}
          onEnvironmentChange={setSelectedEnvironmentId}
          onProjectChange={setSelectedProjectKey}
          onOpenSettings={() => selectTab("settings")}
          onSearchQueryChange={setSearchQuery}
          onSelectThread={handleSelectThread}
          onSelectPendingTask={openPendingTask}
          onDeletePendingTask={confirmDeletePendingTask}
          onNewThreadOnBranch={handleNewThreadOnBranch}
          onNewThreadInProject={(project) => {
            selectThreadRoute({
              draft: {
                requestId: uuidv4(),
                environmentId: String(project.environmentId),
                projectId: String(project.id),
                title: project.title,
              },
            });
          }}
          onStartNewTask={startNewTask}
          onOpenHome={() => setHomeDashboardOpen(true)}
          delegatedUnderParent={delegatedUnderParent}
          pendingTasks={pendingTasks}
          projectGroupingMode={listOptions.projectGroupingMode}
          projects={projects}
          projectSortOrder={listOptions.projectSortOrder}
          savedConnectionsById={savedConnectionsById}
          searchQuery={searchQuery}
          selectedEnvironmentId={selectedEnvironmentId}
          selectedProjectKey={selectedProjectKey}
          threads={threads}
          visible={visible}
        />
        {Platform.OS !== "android" ? (
          <SidebarUsage bottomInset={workspace?.bottomClearance ?? insets.bottom} />
        ) : null}
        <ThreadUndoNotice visible={visible} />
      </>
    </AndroidHomeFabLayout>
  );
}
