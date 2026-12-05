import {
  buildChecklistTree,
  createChainSettledResolver,
  flattenChecklistTree,
  isFinishedChecklistItem,
  type ChecklistRow,
} from "@t3tools/client-runtime/state/checklist-tree";
import {
  CHECKLIST_VIEW_CONFIG,
  checklistStatusLabel,
  countOutsideNow,
  formatQuietCounts,
  formatWorkstreamCounts,
  groupChecklistByWorkstream,
  isNowChecklistItem,
  isWaitingOnUser,
  nextChecklistLimit,
  pageWorkstreamRows,
  type ChecklistViewMode,
} from "@t3tools/client-runtime/state/checklist-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ChecklistStatus, EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { setChecklistItemHidden, useChecklistSnapshot } from "../../state/checklist";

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
  const { item } = props.row;
  const symbol = STATUS_SYMBOL[item.status];
  const finished = isFinishedChecklistItem(item);
  const waiting = isWaitingOnUser(item);
  const showMeta = props.showWorkstream || props.expanded;
  return (
    <Menu
      actions={[{ id: "hide", title: item.hidden ? "Unhide" : "Hide" }]}
      onPressAction={() => void setChecklistItemHidden(props.environmentId, item.id, !item.hidden)}
      shouldOpenOnLongPress
    >
      <View
        accessibilityLabel={`${checklistStatusLabel(item.status)}: ${item.title}`}
        className={cn("flex-row items-start gap-2 py-1.5", item.hidden && "opacity-50")}
        style={{ paddingLeft: props.row.depth * INDENT }}
      >
        {props.row.hasChildren ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.row.collapsed ? "Expand subtasks" : "Collapse subtasks"}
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
                  {" · Needs you"}
                </Text>
              ) : item.status === "doing" ? (
                <Text textRole="caption" className="text-adaptive-sky-600-400">
                  {" · Running"}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Menu>
  );
}

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

function EnvironmentChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly mode: ChecklistViewMode;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly showHint: boolean;
}) {
  const snapshot = useChecklistSnapshot(props.environmentId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<number>>(new Set());
  const [openWorkstreams, setOpenWorkstreams] = useState<ReadonlySet<string>>(new Set());
  const [limits, setLimits] = useState<ReadonlyMap<string, number>>(new Map());
  if (snapshot === null) return null;
  if (snapshot.state !== "ok") {
    return props.showHint ? (
      <Text textRole="footnote" className="py-1 text-foreground-muted">
        {snapshot.state === "disabled"
          ? "The checklist is turned off. Set its file in the server settings."
          : "No checklist yet. Agents add items with the checklist tool."}
      </Text>
    ) : null;
  }
  const threads = props.threads.filter((thread) => thread.environmentId === props.environmentId);
  const nowMode = props.mode === "now";
  const tree = buildChecklistTree(snapshot.items, {
    projectTitles: props.projectTitles,
    showFinished: !nowMode && props.showFinished,
    chainSettled: createChainSettledResolver(threads, { threadsLoaded: threads.length > 0 }),
    // Now lists waiting and running items; By workstream leaves finished ones to "Show finished".
    include: nowMode
      ? isNowChecklistItem
      : props.showFinished
        ? undefined
        : (item) => !isFinishedChecklistItem(item),
  });
  const threadsById = new Map(threads.map((thread) => [thread.id as string, thread]));
  const renderRow = (row: ChecklistRow) => (
    <ChecklistRowView
      key={row.item.id}
      row={row}
      environmentId={props.environmentId}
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
  if (nowMode) {
    const rows = flattenChecklistTree(tree, collapsed);
    const quiet = formatQuietCounts(countOutsideNow(snapshot.items, props.projectTitles));
    return (
      <>
        {rows.map(renderRow)}
        {rows.length === 0 ? (
          <Text textRole="footnote" className="py-1 text-foreground-muted">
            Nothing is running or waiting on you.
          </Text>
        ) : null}
        {quiet ? (
          <Text textRole="caption" className="pt-1 text-foreground-muted">
            {quiet}
          </Text>
        ) : null}
      </>
    );
  }
  const groups = groupChecklistByWorkstream(tree);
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
                      {`Show more (${page.remaining})`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {groups.length === 0 ? (
        <Text textRole="footnote" className="py-1 text-foreground-muted">
          Nothing to show here.
        </Text>
      ) : null}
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
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const [mode, setMode] = useState<ChecklistViewMode>("now");
  return (
    <View className="gap-1 rounded-2xl bg-grouped-card px-3 py-2">
      <View className="flex-row items-center gap-2">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          Checklist
        </Text>
        {(
          [
            { value: "now", label: "Now" },
            { value: "workstream", label: "By workstream" },
          ] as const
        ).map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === option.value }}
            onPress={() => setMode(option.value)}
            className={`rounded-full border px-2.5 py-1 ${mode === option.value ? "border-foreground" : "border-border"}`}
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
              Finished
            </Text>
          </Pressable>
        ) : null}
      </View>
      {/* Capped so the threads below stay on screen; scrolls on its own when longer. */}
      <ScrollView nestedScrollEnabled style={{ maxHeight: MAX_LIST_HEIGHT }}>
        {props.environmentIds.map((environmentId) => (
          <EnvironmentChecklist
            key={environmentId}
            environmentId={environmentId}
            mode={mode}
            projectTitles={props.projectTitles}
            showFinished={props.showFinished}
            threads={props.threads}
            onOpenThread={props.onOpenThread}
            showHint={props.environmentIds.length === 1}
          />
        ))}
      </ScrollView>
    </View>
  );
}
