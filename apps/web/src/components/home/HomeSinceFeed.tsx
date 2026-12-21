import {
  HOME_FEED_COLLAPSED_COUNT,
  type HomeFeedEntry,
  type HomeFeedKind,
} from "@t3tools/client-runtime/state/homeOnePage";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useState } from "react";
import { CircleCheckIcon, CircleXIcon, ListChecksIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { formatHomeDuration } from "./Home.logic";
import { T, useGT } from "gt-react";

const KIND_STYLE: Record<
  HomeFeedKind,
  { readonly icon: typeof CircleCheckIcon; readonly className: string }
> = {
  finished: { icon: CircleCheckIcon, className: "text-muted-foreground" },
  merged: { icon: PullRequestGlyph.merged, className: "text-success" },
  failed: { icon: CircleXIcon, className: "text-error-foreground" },
  checklist: { icon: ListChecksIcon, className: "text-success" },
};

/** "Since you last checked": what finished, merged or failed. Mark seen only moves the cut-off. */
export function HomeSinceFeed(props: {
  readonly entries: ReadonlyArray<HomeFeedEntry>;
  readonly nowMs: number;
  /** Clock label of the last Mark seen, for the empty line; null before the first one. */
  readonly seenLabel: string | null;
  readonly projectName: (thread: EnvironmentThreadShell) => string | null;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly onMarkSeen: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? props.entries : props.entries.slice(0, HOME_FEED_COLLAPSED_COUNT);
  const hiddenCount = props.entries.length - shown.length;
  return (
    <section aria-labelledby="home-since">
      <h2
        id="home-since"
        className="mb-1 flex items-center gap-2 text-sm font-semibold text-muted-foreground"
      >
        <T>Since you last checked</T>
        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
          {props.entries.length}
        </span>
        {props.entries.length > 0 ? (
          <Button
            size="xs"
            variant="ghost-muted"
            className="ml-auto"
            onClick={() => {
              setExpanded(false);
              props.onMarkSeen();
            }}
          >
            <T>Mark seen</T>
          </Button>
        ) : null}
      </h2>
      {props.entries.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {props.seenLabel === null
            ? gt`Nothing new.`
            : gt`Nothing new since ${{ seenLabel: props.seenLabel }}.`}
        </p>
      ) : (
        <>
          <p className="mb-2 px-0.5 text-xs text-muted-foreground">
            <T>Mark seen empties this list. No thread is settled or moved.</T>
          </p>
          <ul className="space-y-0.5">
            {shown.map((entry) => {
              const { icon: Icon, className } = KIND_STYLE[entry.kind];
              const thread = entry.thread;
              return (
                <li key={entry.key}>
                  <button
                    type="button"
                    disabled={thread === null}
                    onClick={() => thread && props.onOpen(thread)}
                    className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm enabled:hover:bg-muted/50 disabled:cursor-default"
                  >
                    <Icon className={cn("size-4 shrink-0", className)} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">
                      {entry.title}
                      {entry.detail === null ? null : (
                        <span className={className}> · {entry.detail}</span>
                      )}
                    </span>
                    <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
                      {thread ? props.projectName(thread) : null}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatHomeDuration(Math.max(0, (props.nowMs - entry.at) / 60_000))} ago
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {props.entries.length > HOME_FEED_COLLAPSED_COUNT ? (
            <Button
              size="xs"
              variant="ghost-muted"
              className="mt-1 w-full"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? gt`Show less` : gt`Show more`}
              {expanded ? null : (
                <span className="font-normal tabular-nums text-muted-foreground">
                  {hiddenCount} more
                </span>
              )}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
