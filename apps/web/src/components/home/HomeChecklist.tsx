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
  type ChecklistWorkstream,
} from "@t3tools/client-runtime/state/checklist-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ChecklistStatus, EnvironmentId } from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleIcon,
  CircleSlashIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { setChecklistItemHidden, useChecklistSnapshot } from "../../state/checklist";
import { Button } from "../ui/button";

const STATUS_ICON: Record<ChecklistStatus, { icon: typeof CircleIcon; className: string }> = {
  todo: { icon: CircleDashedIcon, className: "text-muted-foreground" },
  doing: { icon: LoaderCircleIcon, className: "text-info-foreground" },
  done: { icon: CircleCheckIcon, className: "text-success" },
  dropped: { icon: CircleSlashIcon, className: "text-muted-foreground" },
};
const INDENT_PX = 16;

function ChecklistRowView(props: {
  readonly row: ChecklistRow;
  readonly ownerThread: EnvironmentThreadShell | undefined;
  /** The Now view names the workstream under each title; the workstream view has it as header. */
  readonly showWorkstream: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onToggleExpanded: () => void;
  readonly onHide: () => void;
  readonly onOpenOwner: () => void;
}) {
  const { item } = props.row;
  const { icon: StatusIcon, className: statusClass } = STATUS_ICON[item.status];
  const finished = isFinishedChecklistItem(item);
  const waiting = isWaitingOnUser(item);
  const showMeta = props.showWorkstream || props.expanded;
  return (
    <li
      className={cn("group flex items-start gap-1.5 py-1 text-sm", item.hidden && "opacity-50")}
      style={{ paddingLeft: props.row.depth * INDENT_PX }}
    >
      {props.row.hasChildren ? (
        <button
          type="button"
          aria-label={props.row.collapsed ? "Expand subtasks" : "Collapse subtasks"}
          aria-expanded={!props.row.collapsed}
          onClick={props.onToggle}
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        >
          {props.row.collapsed ? (
            <ChevronRightIcon className="size-4" />
          ) : (
            <ChevronDownIcon className="size-4" />
          )}
        </button>
      ) : (
        <span className="size-4 shrink-0" aria-hidden="true" />
      )}
      <StatusIcon
        aria-label={checklistStatusLabel(item.status)}
        className={cn("mt-0.5 size-4 shrink-0", statusClass)}
      />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={props.expanded}
          onClick={props.onToggleExpanded}
          className={cn(
            "block w-full text-left",
            !props.expanded && "truncate",
            finished && "text-muted-foreground line-through",
          )}
        >
          {item.title}
        </button>
        {props.expanded && item.note ? (
          <div className="text-xs text-muted-foreground">{item.note}</div>
        ) : null}
        {showMeta ? (
          <div className="text-xs text-muted-foreground">
            {props.ownerThread ? (
              <button
                type="button"
                onClick={props.onOpenOwner}
                className="underline-offset-2 hover:underline"
              >
                {item.ws}
              </button>
            ) : (
              item.ws
            )}
            {waiting ? (
              <span className="text-warning-foreground"> · Needs you</span>
            ) : item.status === "doing" ? (
              <span className="text-info-foreground"> · Running</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <span className="shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={item.hidden ? `Unhide ${item.title}` : `Hide ${item.title}`}
          onClick={props.onHide}
        >
          {item.hidden ? <EyeIcon className="size-3.5" /> : <EyeOffIcon className="size-3.5" />}
        </Button>
      </span>
    </li>
  );
}

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

/** One environment's checklist. Renders nothing for an environment without a checklist. */
function EnvironmentChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly mode: ChecklistViewMode;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  /** Say so when there is no checklist; with several environments only those that have one show. */
  readonly showHint: boolean;
}) {
  const snapshot = useChecklistSnapshot(props.environmentId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<number>>(new Set());
  const [openWorkstreams, setOpenWorkstreams] = useState<ReadonlySet<string>>(new Set());
  const [limits, setLimits] = useState<ReadonlyMap<string, number>>(new Map());
  const threads = props.threads.filter((thread) => thread.environmentId === props.environmentId);
  const chainSettled = createChainSettledResolver(threads, { threadsLoaded: threads.length > 0 });
  if (snapshot === null) return null;
  if (snapshot.state !== "ok") {
    return props.showHint ? (
      <p className="py-1 text-sm text-muted-foreground">
        {snapshot.state === "disabled"
          ? "The checklist is turned off. Set its file in the server settings."
          : "No checklist yet. Agents add items with the checklist tool."}
      </p>
    ) : null;
  }
  const nowMode = props.mode === "now";
  const tree = buildChecklistTree(snapshot.items, {
    projectTitles: props.projectTitles,
    showFinished: !nowMode && props.showFinished,
    chainSettled,
    // Now lists waiting and running items; By workstream leaves finished ones to "Show finished".
    include: nowMode
      ? isNowChecklistItem
      : props.showFinished
        ? undefined
        : (item) => !isFinishedChecklistItem(item),
  });
  const threadsById = new Map(threads.map((thread) => [thread.id as string, thread]));
  const renderRow = (row: ChecklistRow) => {
    const ownerThread =
      row.item.ownerThreadId === null ? undefined : threadsById.get(row.item.ownerThreadId);
    return (
      <ChecklistRowView
        key={row.item.id}
        row={row}
        ownerThread={ownerThread}
        showWorkstream={nowMode}
        expanded={expandedItems.has(row.item.id)}
        onToggle={() => setCollapsed((current) => toggled(current, row.item.id))}
        onToggleExpanded={() => setExpandedItems((current) => toggled(current, row.item.id))}
        onHide={() =>
          void setChecklistItemHidden(props.environmentId, row.item.id, !row.item.hidden)
        }
        onOpenOwner={() => ownerThread && props.onOpenThread(ownerThread)}
      />
    );
  };
  if (nowMode) {
    const rows = flattenChecklistTree(tree, collapsed);
    const quiet = formatQuietCounts(countOutsideNow(snapshot.items, props.projectTitles));
    return (
      <>
        <ul>
          {rows.map(renderRow)}
          {rows.length === 0 ? (
            <li className="py-1 text-sm text-muted-foreground">
              Nothing is running or waiting on you.
            </li>
          ) : null}
        </ul>
        {quiet ? <p className="pt-1 text-xs text-muted-foreground">{quiet}</p> : null}
      </>
    );
  }
  const groups = groupChecklistByWorkstream(tree);
  const workstreamKey = (group: ChecklistWorkstream) => group.ws;
  return (
    <ul>
      {groups.map((group) => {
        const key = workstreamKey(group);
        const open = openWorkstreams.has(key);
        const page = pageWorkstreamRows(
          group,
          collapsed,
          limits.get(key) ?? CHECKLIST_VIEW_CONFIG.initialItems,
        );
        const summary = formatWorkstreamCounts(group.counts, props.showFinished);
        return (
          <li key={key} className="py-0.5">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenWorkstreams((current) => toggled(current, key))}
              className="flex w-full items-center gap-1.5 py-1 text-left text-sm"
            >
              {open ? (
                <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 truncate font-medium">{key}</span>
              <span
                className={cn(
                  "ml-auto shrink-0 text-xs tabular-nums",
                  group.counts.waiting > 0 ? "text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {summary}
              </span>
            </button>
            {open ? (
              <ul className="pl-4">
                {page.rows.map(renderRow)}
                {page.remaining > 0 ? (
                  <li>
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() =>
                        setLimits((current) =>
                          new Map(current).set(
                            key,
                            nextChecklistLimit(
                              current.get(key) ?? CHECKLIST_VIEW_CONFIG.initialItems,
                            ),
                          ),
                        )
                      }
                    >
                      Show more ({page.remaining})
                    </Button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </li>
        );
      })}
      {groups.length === 0 ? (
        <li className="py-1 text-sm text-muted-foreground">Nothing to show here.</li>
      ) : null}
    </ul>
  );
}

/**
 * Home's checklist: the shared build checklist, newest state live. "Now" lists what waits on the
 * user and what is running; "By workstream" gives each workstream one row to expand.
 */
export function HomeChecklist(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly onShowFinishedChange: (showFinished: boolean) => void;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const [mode, setMode] = useState<ChecklistViewMode>("now");
  const modeButton = (value: ChecklistViewMode, label: string) => (
    <Button
      size="xs"
      variant={mode === value ? "secondary" : "ghost-muted"}
      aria-pressed={mode === value}
      onClick={() => setMode(value)}
    >
      {label}
    </Button>
  );
  return (
    <section aria-labelledby="home-checklist" className="rounded-xl border border-border/70 p-3">
      <div className="mb-1 flex items-center gap-2">
        <h2 id="home-checklist" className="text-sm font-semibold">
          Checklist
        </h2>
        {modeButton("now", "Now")}
        {modeButton("workstream", "By workstream")}
        {mode === "workstream" ? (
          <Button
            size="xs"
            variant={props.showFinished ? "secondary" : "ghost-muted"}
            aria-pressed={props.showFinished}
            onClick={() => props.onShowFinishedChange(!props.showFinished)}
            className="ml-auto"
          >
            Show finished
          </Button>
        ) : null}
      </div>
      <div className="max-h-72 overflow-y-auto">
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
      </div>
    </section>
  );
}
