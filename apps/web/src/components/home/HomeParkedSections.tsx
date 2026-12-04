import { useState } from "react";
import {
  formatHomeParkedTime,
  HOME_SETTLED_PAGE_SIZE,
  type HomeParkedThreads,
} from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../../lib/utils";

type ParkedKind = "snoozed" | "settled";

const TITLES: Record<ParkedKind, string> = { snoozed: "Snoozed", settled: "Settled" };

function ParkedGroup({
  kind,
  threads,
  now,
  projectNames,
  onOpen,
}: {
  kind: ParkedKind;
  threads: ReadonlyArray<EnvironmentThreadShell>;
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
            <li key={`${thread.environmentId}:${thread.id}`}>
              <button
                type="button"
                onClick={() => onOpen(thread)}
                className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted/50"
              >
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
                  {projectNames.get(`${thread.environmentId}:${thread.projectId}`) ?? ""}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatHomeParkedTime(thread, kind, now)}
                </span>
              </button>
            </li>
          ))}
          {visible.length < threads.length ? (
            <li>
              <button
                type="button"
                onClick={() => setShown((current) => current + HOME_SETTLED_PAGE_SIZE)}
                className="px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                Show more ({threads.length - visible.length})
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
          now={now}
          projectNames={projectNames}
          onOpen={onOpen}
        />
      ) : null}
      {parked.settled.length > 0 ? (
        <ParkedGroup
          kind="settled"
          threads={parked.settled}
          now={now}
          projectNames={projectNames}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}
