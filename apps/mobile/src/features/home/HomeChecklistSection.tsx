import {
  buildChecklistTree,
  createChainSettledResolver,
  flattenChecklistTree,
  isFinishedChecklistItem,
  type ChecklistRow,
} from "@t3tools/client-runtime/state/checklist-tree";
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
  readonly onToggle: () => void;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { item } = props.row;
  const symbol = STATUS_SYMBOL[item.status];
  const finished = isFinishedChecklistItem(item);
  return (
    <Menu
      actions={[{ id: "hide", title: item.hidden ? "Unhide" : "Hide" }]}
      onPressAction={() => void setChecklistItemHidden(props.environmentId, item.id, !item.hidden)}
      shouldOpenOnLongPress
    >
      <View
        accessibilityLabel={`${item.status}: ${item.title}`}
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
          <Text
            textRole="footnote"
            className={cn("text-foreground", finished && "text-foreground-muted line-through")}
          >
            {item.title}
          </Text>
          {item.note ? (
            <Text textRole="caption" className="text-foreground-muted">
              {item.note}
            </Text>
          ) : null}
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
        </View>
      </View>
    </Menu>
  );
}

function EnvironmentChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly showHint: boolean;
}) {
  const snapshot = useChecklistSnapshot(props.environmentId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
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
  const rows = flattenChecklistTree(
    buildChecklistTree(snapshot.items, {
      projectTitles: props.projectTitles,
      showFinished: props.showFinished,
      chainSettled: createChainSettledResolver(threads, { threadsLoaded: threads.length > 0 }),
    }),
    collapsed,
  );
  const threadsById = new Map(threads.map((thread) => [thread.id as string, thread]));
  return (
    <>
      {rows.map((row) => (
        <ChecklistRowView
          key={row.item.id}
          row={row}
          environmentId={props.environmentId}
          ownerThread={
            row.item.ownerThreadId === null ? undefined : threadsById.get(row.item.ownerThreadId)
          }
          onOpenThread={props.onOpenThread}
          onToggle={() =>
            setCollapsed((current) => {
              const next = new Set(current);
              if (!next.delete(row.item.id)) next.add(row.item.id);
              return next;
            })
          }
        />
      ))}
      {rows.length === 0 ? (
        <Text textRole="footnote" className="py-1 text-foreground-muted">
          Nothing to show here.
        </Text>
      ) : null}
    </>
  );
}

/** Home's checklist section: the shared build checklist as a collapsible tree above the threads. */
export function HomeChecklistSection(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly onShowFinishedChange: (showFinished: boolean) => void;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <View className="gap-1 rounded-2xl bg-grouped-card px-3 py-2">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((current) => !current)}
          hitSlop={6}
          className="flex-row items-center gap-1.5"
        >
          <SymbolView
            name={open ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-icon-muted"
          />
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            Checklist
          </Text>
        </Pressable>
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
            Show finished
          </Text>
        </Pressable>
      </View>
      {open ? (
        // Capped so the threads below stay on screen; scrolls on its own when longer.
        <ScrollView nestedScrollEnabled style={{ maxHeight: MAX_LIST_HEIGHT }}>
          {props.environmentIds.map((environmentId) => (
            <EnvironmentChecklist
              key={environmentId}
              environmentId={environmentId}
              projectTitles={props.projectTitles}
              showFinished={props.showFinished}
              threads={props.threads}
              onOpenThread={props.onOpenThread}
              showHint={props.environmentIds.length === 1}
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}
