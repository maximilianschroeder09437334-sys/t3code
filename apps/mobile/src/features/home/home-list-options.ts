import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type SidebarProjectGroupingMode,
  DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
} from "@t3tools/contracts/settings";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { createContext, createElement, useContext, useState, type PropsWithChildren } from "react";
import type { ThreadListFilters } from "../../persistence/mobile-preferences";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { DEFAULT_HOME_LAYOUT, type HomeLayout } from "./homeRowAge";
import type { HomeProjectSortOrder } from "./homeThreadList";
import type { ChecklistViewMode } from "@t3tools/client-runtime/state/checklist-view";

export interface HomeListOptions {
  readonly selectedEnvironmentId: EnvironmentId | null;
  /** The legacy single project filter: the chosen project when exactly one pill is selected. */
  readonly selectedProjectKey: string | null;
  /** Home's project pills; none selected lists every project. */
  readonly selectedProjectKeys: ReadonlyArray<string>;
  readonly showChecklist: boolean;
  readonly checklistShowFinished: boolean;
  readonly checklistView: ChecklistViewMode;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly homeLayout: HomeLayout;
  /** The last "Mark seen" (ISO time); the Since feed lists what happened after it. */
  readonly feedSeenAt: string | null;
}

export interface ResolvedHomeListOptions extends HomeListOptions {
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

function defaultHomeListOptions(filters?: ThreadListFilters): HomeListOptions {
  return {
    selectedEnvironmentId: filters?.environmentId ?? null,
    selectedProjectKey: filters?.projectKey ?? null,
    selectedProjectKeys: filters?.projectKeys ?? (filters?.projectKey ? [filters.projectKey] : []),
    showChecklist: filters?.showChecklist ?? false,
    checklistShowFinished: filters?.checklistShowFinished ?? false,
    checklistView: filters?.checklistView ?? "now",
    homeLayout: filters?.homeLayout ?? DEFAULT_HOME_LAYOUT,
    feedSeenAt: filters?.feedSeenAt ?? null,
    projectSortOrder:
      DEFAULT_SIDEBAR_PROJECT_SORT_ORDER === "manual"
        ? "updated_at"
        : DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
  };
}

interface HomeListOptionsContextValue {
  readonly options: HomeListOptions;
  readonly updateOptions: (patch: Partial<HomeListOptions>) => void;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
}

const HomeListOptionsContext = createContext<HomeListOptionsContextValue | null>(null);

export function HomeListOptionsProvider({
  children,
  projectGroupingMode,
  savedFilters,
}: PropsWithChildren<{
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly savedFilters?: ThreadListFilters | undefined;
}>) {
  const registry = useContext(RegistryContext);
  const [optionsAtom] = useState(() => Atom.make(defaultHomeListOptions(savedFilters)));
  const options = useAtomValue(optionsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // Only the scope and Home's layout persist; the sort order is per session. Updates read the
  // registry, so several in one event each build on the last and save it.
  const updateOptions = (patch: Partial<HomeListOptions>) => {
    const current = registry.get(optionsAtom);
    const next = { ...current, ...patch };
    registry.set(optionsAtom, next);
    if (
      next.selectedEnvironmentId !== current.selectedEnvironmentId ||
      next.selectedProjectKey !== current.selectedProjectKey ||
      next.selectedProjectKeys !== current.selectedProjectKeys ||
      next.showChecklist !== current.showChecklist ||
      next.checklistShowFinished !== current.checklistShowFinished ||
      next.checklistView !== current.checklistView ||
      next.homeLayout !== current.homeLayout ||
      next.feedSeenAt !== current.feedSeenAt
    ) {
      void savePreferences({
        threadListFilters: {
          environmentId: next.selectedEnvironmentId,
          projectKey: next.selectedProjectKey,
          projectKeys: next.selectedProjectKeys,
          showChecklist: next.showChecklist,
          checklistShowFinished: next.checklistShowFinished,
          checklistView: next.checklistView,
          homeLayout: next.homeLayout,
          ...(next.feedSeenAt === null ? {} : { feedSeenAt: next.feedSeenAt }),
        },
      });
    }
  };
  const value = { options, updateOptions, projectGroupingMode };
  return createElement(HomeListOptionsContext, { value }, children);
}

export function useHomeListOptions(availableEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const shared = useContext(HomeListOptionsContext);
  const [localOptions, setLocalOptions] = useState<HomeListOptions>(defaultHomeListOptions);
  const options = shared?.options ?? localOptions;
  const updateOptions =
    shared?.updateOptions ??
    ((patch: Partial<HomeListOptions>) => setLocalOptions((current) => ({ ...current, ...patch })));
  const selectedEnvironmentId =
    options.selectedEnvironmentId !== null &&
    availableEnvironmentIds.has(options.selectedEnvironmentId)
      ? options.selectedEnvironmentId
      : null;
  const availableOptions =
    selectedEnvironmentId === options.selectedEnvironmentId
      ? options
      : { ...options, selectedEnvironmentId };
  const resolvedOptions: ResolvedHomeListOptions = {
    ...availableOptions,
    projectGroupingMode: shared?.projectGroupingMode ?? "repository",
  };

  const setSelectedEnvironmentId = (value: EnvironmentId | null) => {
    updateOptions({ selectedEnvironmentId: value });
  };
  const setSelectedProjectKey = (value: string | null) => {
    updateOptions({
      selectedProjectKey: value,
      selectedProjectKeys: value === null ? [] : [value],
    });
  };
  // The pills choose any number of projects; the single-project scope (new tasks start in it,
  // the sidebar filters by it) follows only while exactly one is chosen.
  const setSelectedProjectKeys = (value: ReadonlyArray<string>) => {
    updateOptions({
      selectedProjectKey: value.length === 1 ? (value[0] ?? null) : null,
      selectedProjectKeys: value,
    });
  };
  const setShowChecklist = (value: boolean) => {
    updateOptions({ showChecklist: value });
  };
  const setChecklistShowFinished = (value: boolean) => {
    updateOptions({ checklistShowFinished: value });
  };
  const setChecklistView = (value: ChecklistViewMode) => {
    updateOptions({ checklistView: value });
  };
  const setProjectSortOrder = (value: HomeProjectSortOrder) => {
    updateOptions({ projectSortOrder: value });
  };
  const setHomeLayout = (value: HomeLayout) => {
    updateOptions({ homeLayout: value });
  };
  const setFeedSeenAt = (value: string | null) => {
    updateOptions({ feedSeenAt: value });
  };
  return {
    options: resolvedOptions,
    setHomeLayout,
    setFeedSeenAt,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setSelectedProjectKeys,
    setShowChecklist,
    setChecklistShowFinished,
    setChecklistView,
    setProjectSortOrder,
  } as const;
}
