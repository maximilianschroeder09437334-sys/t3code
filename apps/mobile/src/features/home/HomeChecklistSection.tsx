import {
  createChainSettledResolver,
  isFinishedChecklistItem,
  type ChecklistRow,
} from "@t3tools/client-runtime/state/checklist-tree";
import {
  buildChecklistEnvironmentView,
  CHECKLIST_VIEW_CONFIG,
  checklistStatusLabel,
  formatQuietCounts,
  formatWorkstreamCounts,
  isWaitingOnUser,
  nextChecklistLimit,
  pageWorkstreamRows,
  summarizeChecklistViews,
  type ChecklistEnvironmentView,
  type ChecklistViewMode,
} from "@t3tools/client-runtime/state/checklist-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ChecklistSnapshot, ChecklistStatus } from "@t3tools/contracts/checklist";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { setChecklistItemHidden, useChecklistSnapshots } from "../../state/checklist";
import { T, useGT, useMessages } from "gt-react-native";

const MAX_LIST_HEIGHT = 280;
const INDENT = 16;
const STATUS_SYMBOL: Record<ChecklistStatus, { name: AppSymbolName; tint: string }> = {
  todo: { name: "circle.dashed", tint: "accent-icon-muted" },
  doing: { name: "circle.dashed.inset.filled", tint: "accent-primary" },
  done: { name: "checkmark.circle", tint: "accent-icon-muted" },
  dropped: { name: "slash.circle", tint: "accent-icon-muted" },
};

function ChecklistRowView(props: {
  readonly row: ChecklistRow;
  readonly ownerThread: EnvironmentThreadShell | undefined;
  readonly environmentId: EnvironmentId;
  /** The Now view names the workstream under each title; the workstream view has it as header. */
  readonly showWorkstream: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onToggleExpanded: () => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { item } = props.row;
  const symbol = STATUS_SYMBOL[item.status];
  const finished = isFinishedChecklistItem(item);
  const waiting = isWaitingOnUser(item);
  const showMeta = props.showWorkstream || props.expanded;
  return (
    <Menu
      actions={[{ id: "hide", title: item.hidden ? gt`Unhide` : gt`Hide` }]}
      onPressAction={() => void setChecklistItemHidden(props.environmentId, item.id, !item.hidden)}
      shouldOpenOnLongPress
    >
      <View
        accessibilityLabel={`${checklistStatusLabel(item.status, resolveMessage)}: ${item.title}`}
        className={cn("flex-row items-start gap-2 py-1.5", item.hidden && "opacity-50")}
        style={{ paddingLeft: props.row.depth * INDENT }}
      >
        {props.row.hasChildren ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.row.collapsed ? gt`Expand subtasks` : gt`Collapse subtasks`}
            hitSlop={8}
            onPress={props.onToggle}
            className="mt-0.5 size-4 items-center justify-center"
          >
            <SymbolView
              name={props.row.collapsed ? "chevron.right" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : (
          <View className="size-4" />
        )}
        <View className="mt-0.5">
          <SymbolView name={symbol.name} size={16} tintColorClassName={symbol.tint} />
        </View>
        <View className="min-w-0 flex-1">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.expanded }}
            onPress={props.onToggleExpanded}
          >
            <Text
              textRole="footnote"
              numberOfLines={props.expanded ? undefined : 1}
              className={cn("text-foreground", finished && "text-foreground-muted line-through")}
            >
              {item.title}
            </Text>
          </Pressable>
          {props.expanded && item.note ? (
            <Text textRole="caption" className="text-foreground-muted">
              {item.note}
            </Text>
          ) : null}
          {showMeta ? (
            <View className="flex-row flex-wrap">
              {props.ownerThread ? (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => props.onOpenThread(props.ownerThread!)}
                  hitSlop={6}
                >
                  <Text textRole="caption" className="text-primary">
                    {item.ws}
                  </Text>
                </Pressable>
              ) : (
                <Text textRole="caption" className="text-foreground-muted">
                  {item.ws}
                </Text>
              )}
              {waiting ? (
                <Text textRole="caption" className="text-warning-foreground">
                  {gt` · Needs you`}
                </Text>
              ) : item.status === "doing" ? (
                <Text textRole="caption" className="text-adaptive-sky-600-400">
                  {gt` · Running`}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Menu>
  );
}

/** One environment's part of the checklist: its view, or why it has none. */
interface ChecklistSection {
  readonly environmentId: EnvironmentId;
  readonly state: ChecklistSnapshot["state"];
  readonly view: ChecklistEnvironmentView | null;
  readonly threadsById: ReadonlyMap<string, EnvironmentThreadShell>;
}

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

function EnvironmentChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly view: ChecklistEnvironmentView;
  readonly threadsById: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly showFinished: boolean;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const { environmentId, view, threadsById } = props;
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<number>>(new Set());
  const [openWorkstreams, setOpenWorkstreams] = useState<ReadonlySet<string>>(new Set());
  const [limits, setLimits] = useState<ReadonlyMap<string, number>>(new Map());
  const nowMode = view.kind === "now";
  const renderRow = (row: ChecklistRow) => (
    <ChecklistRowView
      key={row.item.id}
      row={row}
      environmentId={environmentId}
      showWorkstream={nowMode}
      expanded={expandedItems.has(row.item.id)}
      ownerThread={
        row.item.ownerThreadId === null ? undefined : threadsById.get(row.item.ownerThreadId)
      }
      onOpenThread={props.onOpenThread}
      onToggle={() => setCollapsed((current) => toggled(current, row.item.id))}
      onToggleExpanded={() => setExpandedItems((current) => toggled(current, row.item.id))}
    />
  );
  if (view.kind === "now") return <>{view.rows.map(renderRow)}</>;
  const { groups } = view;
  return (
    <>
      {groups.map((group) => {
        const open = openWorkstreams.has(group.ws);
        const page = pageWorkstreamRows(
          group,
          collapsed,
          limits.get(group.ws) ?? CHECKLIST_VIEW_CONFIG.initialItems,
        );
        return (
          <View key={group.ws}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              onPress={() => setOpenWorkstreams((current) => toggled(current, group.ws))}
              className="flex-row items-center gap-1.5 py-1.5"
            >
              <SymbolView
                name={open ? "chevron.down" : "chevron.right"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
              <Text
                textRole="footnote"
                numberOfLines={1}
                className="min-w-0 shrink font-t3-medium text-foreground"
              >
                {group.ws}
              </Text>
              <Text
                textRole="caption"
                numberOfLines={1}
                className={cn(
                  "ml-auto",
                  group.counts.waiting > 0 ? "text-warning-foreground" : "text-foreground-muted",
                )}
              >
                {formatWorkstreamCounts(group.counts, props.showFinished)}
              </Text>
            </Pressable>
            {open ? (
              <View className="pl-4">
                {page.rows.map(renderRow)}
                {page.remaining > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() =>
                      setLimits((current) =>
                        new Map(current).set(
                          group.ws,
                          nextChecklistLimit(
                            current.get(group.ws) ?? CHECKLIST_VIEW_CONFIG.initialItems,
                          ),
                        ),
                      )
                    }
                    className="py-1.5"
                  >
                    <Text textRole="caption" className="text-primary">
                      {gt`Show more (${{ remaining: page.remaining }})`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/**
 * Home's checklist section, listed above the threads. "Now" lists what waits on the user and what
 * is running; "By workstream" gives each workstream one row to expand.
 */
export function HomeChecklistSection(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly onShowFinishedChange: (showFinished: boolean) => void;
  readonly mode: ChecklistViewMode;
  readonly onModeChange: (mode: ChecklistViewMode) => void;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const { mode, environmentIds, projectTitles, showFinished, threads } = props;
  const snapshots = useChecklistSnapshots(environmentIds);
  const { sections, merged } = useMemo(() => {
    const sections = snapshots.flatMap(({ environmentId, snapshot }): ChecklistSection[] => {
      if (snapshot === null) return [];
      if (snapshot.state !== "ok")
        return [{ environmentId, state: snapshot.state, view: null, threadsById: new Map() }];
      const environmentThreads = threads.filter((thread) => thread.environmentId === environmentId);
      const view = buildChecklistEnvironmentView(snapshot.items, {
        mode,
        projectTitles,
        showFinished,
        chainSettled: createChainSettledResolver(environmentThreads, {
          threadsLoaded: environmentThreads.length > 0,
        }),
      });
      const threadsById = new Map(
        environmentThreads.map((thread) => [thread.id as string, thread]),
      );
      return [{ environmentId, state: snapshot.state, view, threadsById }];
    });
    const merged = summarizeChecklistViews(
      sections.flatMap((section) => (section.view === null ? [] : [section.view])),
    );
    return { sections, merged };
  }, [snapshots, threads, mode, projectTitles, showFinished]);
  const quiet = mode === "now" ? formatQuietCounts(merged.quiet) : "";
  return (
    <View className="gap-1 rounded-2xl bg-grouped-card px-3 py-2">
      <View className="flex-row items-center gap-2">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          <T>Checklist</T>
        </Text>
        {(
          [
            { value: "now", label: gt`Now` },
            { value: "workstream", label: gt`By workstream` },
          ] as const
        ).map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: props.mode === option.value }}
            onPress={() => props.onModeChange(option.value)}
            className={`rounded-full border px-2.5 py-1 ${props.mode === option.value ? "border-foreground" : "border-border"}`}
          >
            <Text className="text-xs text-foreground">{option.label}</Text>
          </Pressable>
        ))}
        {mode === "workstream" ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: props.showFinished }}
            onPress={() => props.onShowFinishedChange(!props.showFinished)}
            hitSlop={8}
            className="ml-auto flex-row items-center gap-1.5"
          >
            <SymbolView
              name={props.showFinished ? "eye" : "eye.slash"}
              size={14}
              tintColorClassName={props.showFinished ? "accent-primary" : "accent-icon-muted"}
            />
            <Text
              textRole="caption"
              className={props.showFinished ? "text-foreground" : "text-foreground-muted"}
            >
              <T>Finished</T>
            </Text>
          </Pressable>
        ) : null}
      </View>
      {/* Capped so the threads below stay on screen; scrolls on its own when longer. */}
      <ScrollView nestedScrollEnabled style={{ maxHeight: MAX_LIST_HEIGHT }}>
        {sections.map((section) =>
          section.view === null ? (
            environmentIds.length === 1 ? (
              <Text
                key={section.environmentId}
                textRole="footnote"
                className="py-1 text-foreground-muted"
              >
                {section.state === "disabled"
                  ? gt`The checklist is turned off. Set its file in the server settings.`
                  : gt`No checklist yet. Agents add items with the checklist tool.`}
              </Text>
            ) : null
          ) : (
            <EnvironmentChecklist
              key={`${section.environmentId}:${section.view.kind}`}
              environmentId={section.environmentId}
              view={section.view}
              threadsById={section.threadsById}
              showFinished={showFinished}
              onOpenThread={props.onOpenThread}
            />
          ),
        )}
        {merged.listed && merged.rows === 0 ? (
          <Text textRole="footnote" className="py-1 text-foreground-muted">
            {mode === "now" ? gt`Nothing is running or waiting on you.` : gt`Nothing to show here.`}
          </Text>
        ) : null}
        {quiet ? (
          <Text textRole="caption" className="pt-1 text-foreground-muted">
            {quiet}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
