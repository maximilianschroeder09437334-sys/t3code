import {
  buildChecklistTree,
  createChainSettledResolver,
  flattenChecklistTree,
  isFinishedChecklistItem,
  type ChecklistRow,
} from "@t3tools/client-runtime/state/checklist-tree";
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
  readonly onToggle: () => void;
  readonly onHide: () => void;
  readonly onOpenOwner: () => void;
}) {
  const { item } = props.row;
  const { icon: StatusIcon, className: statusClass } = STATUS_ICON[item.status];
  const finished = isFinishedChecklistItem(item);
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
      <StatusIcon aria-label={item.status} className={cn("mt-0.5 size-4 shrink-0", statusClass)} />
      <div className="min-w-0 flex-1">
        <span className={cn(finished && "text-muted-foreground line-through")}>{item.title}</span>
        {item.note ? <span className="ml-2 text-xs text-muted-foreground">{item.note}</span> : null}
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
        </div>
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

/** One environment's checklist tree. Renders nothing for an environment without a checklist. */
function EnvironmentChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  /** Say so when there is no checklist; with several environments only those that have one show. */
  readonly showHint: boolean;
}) {
  const snapshot = useChecklistSnapshot(props.environmentId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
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
  const rows = flattenChecklistTree(
    buildChecklistTree(snapshot.items, {
      projectTitles: props.projectTitles,
      showFinished: props.showFinished,
      chainSettled,
    }),
    collapsed,
  );
  const threadsById = new Map(threads.map((thread) => [thread.id as string, thread]));
  return (
    <ul>
      {rows.map((row) => {
        const ownerThread =
          row.item.ownerThreadId === null ? undefined : threadsById.get(row.item.ownerThreadId);
        return (
          <ChecklistRowView
            key={row.item.id}
            row={row}
            ownerThread={ownerThread}
            onToggle={() =>
              setCollapsed((current) => {
                const next = new Set(current);
                if (!next.delete(row.item.id)) next.add(row.item.id);
                return next;
              })
            }
            onHide={() =>
              void setChecklistItemHidden(props.environmentId, row.item.id, !row.item.hidden)
            }
            onOpenOwner={() => ownerThread && props.onOpenThread(ownerThread)}
          />
        );
      })}
      {rows.length === 0 ? (
        <li className="py-1 text-sm text-muted-foreground">Nothing to show here.</li>
      ) : null}
    </ul>
  );
}

/** Home's collapsible checklist: the shared build checklist as a tree, newest state live. */
export function HomeChecklist(props: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly projectTitles: ReadonlyArray<string>;
  readonly showFinished: boolean;
  readonly onShowFinishedChange: (showFinished: boolean) => void;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-labelledby="home-checklist" className="rounded-xl border border-border/70 p-3">
      <div className="mb-1 flex items-center gap-2">
        <button
          type="button"
          id="home-checklist"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex items-center gap-1.5 text-sm font-semibold"
        >
          {open ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
          Checklist
        </button>
        <Button
          size="xs"
          variant={props.showFinished ? "secondary" : "ghost-muted"}
          aria-pressed={props.showFinished}
          onClick={() => props.onShowFinishedChange(!props.showFinished)}
          className="ml-auto"
        >
          Show finished
        </Button>
      </div>
      {open ? (
        <div className="max-h-72 overflow-y-auto">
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
        </div>
      ) : null}
    </section>
  );
}
