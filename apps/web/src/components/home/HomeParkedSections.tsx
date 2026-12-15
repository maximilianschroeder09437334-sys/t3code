import { useState } from "react";
import {
  homeChainEntryLabel,
  HOME_SETTLED_PAGE_SIZE,
  type HomeParkedThreads,
} from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  formatSnoozeTimes,
  formatThreadHistoryLabel,
} from "@t3tools/client-runtime/state/threadHistoryTime";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { T, Var, useMessages } from "gt-react";

type ParkedKind = "snoozed" | "settled";

const TITLES: Record<ParkedKind, string> = { snoozed: "Snoozed", settled: "Settled" };

/** A parked head row; its chain predecessors nest under it, collapsed until the chevron opens them. */
function ParkedRow({
  kind,
  thread,
  predecessors,
  now,
  projectNames,
  onOpen,
}: {
  kind: ParkedKind;
  thread: EnvironmentThreadShell;
  predecessors: ReadonlyArray<EnvironmentThreadShell>;
  now: string;
  projectNames: ReadonlyMap<string, string>;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const resolveMessage = useMessages();
  const [chainOpen, setChainOpen] = useState(false);
  // D578: a snoozed row says when it last did anything and, separately, when it wakes.
  const snoozeTimes =
    kind === "snoozed" ? formatSnoozeTimes(thread, now, undefined, resolveMessage) : null;
  return (
    <li>
      <div className="flex items-center gap-1">
        {predecessors.length > 0 ? (
          <button
            type="button"
            aria-label={`${chainOpen ? "Hide" : "Show"} ${predecessors.length} earlier ${predecessors.length === 1 ? "thread" : "threads"}`}
            aria-expanded={chainOpen}
            onClick={() => setChainOpen((open) => !open)}
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronDownIcon
              aria-hidden="true"
              className={cn("size-3.5 transition-transform", !chainOpen && "-rotate-90")}
            />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onOpen(thread)}
          className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted/50 sm:flex-row sm:items-baseline sm:gap-2"
        >
          <span className="w-full min-w-0 truncate sm:w-auto sm:flex-1">{thread.title}</span>
          {/* Phone width: details wrap under the title; from sm up they sit inline. */}
          <span className="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground sm:contents">
            <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
              {projectNames.get(`${thread.environmentId}:${thread.projectId}`) ?? ""}
            </span>
            {snoozeTimes !== null ? (
              <>
                <span
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                  data-testid="home-parked-last-active"
                >
                  {snoozeTimes.lastActive}
                </span>
                <span
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                  data-testid="home-parked-wakes"
                >
                  {snoozeTimes.wakes}
                </span>
              </>
            ) : (
              <span
                className="shrink-0 text-xs tabular-nums text-muted-foreground"
                data-testid="home-parked-finished"
              >
                {formatThreadHistoryLabel(thread, now, undefined, resolveMessage) ?? ""}
              </span>
            )}
          </span>
        </button>
      </div>
      {chainOpen ? (
        <ul className="ml-7 space-y-0.5 border-l border-border/70 pl-2 text-xs text-muted-foreground">
          {predecessors.map((previous) => {
            const when = formatThreadHistoryLabel(previous, now, undefined, resolveMessage);
            return (
              <li key={previous.id}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 py-0.5 text-left hover:text-foreground"
                  onClick={() => onOpen(previous)}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {homeChainEntryLabel(previous, resolveMessage).text}
                  </span>
                  {when !== null ? (
                    <span className="shrink-0 tabular-nums text-muted-foreground/70">{when}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

function ParkedGroup({
  kind,
  threads,
  predecessorsByKey,
  now,
  projectNames,
  onOpen,
}: {
  kind: ParkedKind;
  threads: ReadonlyArray<EnvironmentThreadShell>;
  predecessorsByKey: HomeParkedThreads["predecessorsByKey"];
  now: string;
  projectNames: ReadonlyMap<string, string>;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(HOME_SETTLED_PAGE_SIZE);
  const visible = kind === "settled" ? threads.slice(0, shown) : threads;
  const listId = `home-parked-${kind}`;
  return (
    <section aria-labelledby={`${listId}-title`}>
      <button
        type="button"
        id={`${listId}-title`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center gap-2 text-sm font-semibold text-muted-foreground"
      >
        <ChevronDownIcon
          aria-hidden="true"
          className={cn("size-4 transition-transform", !open && "-rotate-90")}
        />
        {TITLES[kind]}
        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums">
          {threads.length}
        </span>
      </button>
      {open ? (
        <ul id={listId} className="mt-2 space-y-1">
          {visible.map((thread) => (
            <ParkedRow
              key={`${thread.environmentId}:${thread.id}`}
              kind={kind}
              thread={thread}
              predecessors={
                predecessorsByKey.get(
                  scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
                ) ?? []
              }
              now={now}
              projectNames={projectNames}
              onOpen={onOpen}
            />
          ))}
          {visible.length < threads.length ? (
            <li>
              <button
                type="button"
                onClick={() => setShown((current) => current + HOME_SETTLED_PAGE_SIZE)}
                className="px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <T>
                  Show more (<Var>{threads.length - visible.length}</Var>)
                </T>
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

/** Home's bottom shelf: threads Maxi snoozed or settled, collapsed until asked for. */
export function HomeParkedSections({
  parked,
  now,
  projectNames,
  onOpen,
}: {
  parked: HomeParkedThreads;
  now: string;
  projectNames: ReadonlyMap<string, string>;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  if (parked.snoozed.length === 0 && parked.settled.length === 0) return null;
  return (
    <div className="space-y-3 border-t border-border/60 pt-5" data-testid="home-parked-sections">
      {parked.snoozed.length > 0 ? (
        <ParkedGroup
          kind="snoozed"
          threads={parked.snoozed}
          predecessorsByKey={parked.predecessorsByKey}
          now={now}
          projectNames={projectNames}
          onOpen={onOpen}
        />
      ) : null}
      {parked.settled.length > 0 ? (
        <ParkedGroup
          kind="settled"
          threads={parked.settled}
          predecessorsByKey={parked.predecessorsByKey}
          now={now}
          projectNames={projectNames}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}
