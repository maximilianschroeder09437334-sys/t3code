import type { GitHubStep } from "@t3tools/client-runtime/state/source-control";
import { Link } from "@tanstack/react-router";
import { msg } from "gt-react";
import { SearchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import type { PullRequestsSearch } from "./usePullRequestListView";

/** What the field of each view looks through. One file has no field. */
export const GITHUB_FIELD_LABEL = {
  repositories: msg("Search repositories"),
  branches: msg("Search branches"),
  commits: msg("Search commits"),
  changes: msg("Search changed files"),
  tree: msg("Search files"),
} satisfies Record<Exclude<GitHubStep["input"]["view"], "blob">, string>;

/** The top of a GitHub page, built like Home's: title and status, the field, then the chips. */
export function GitHubPageTop({
  title,
  status,
  field,
  chips,
  long = false,
}: {
  title: ReactNode;
  status?: ReactNode;
  field?: ReactNode;
  chips?: ReactNode;
  /** A commit's first line is a sentence, not a name, so it is set smaller. */
  long?: boolean;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h1
            className={cn(
              "font-semibold tracking-tight wrap-anywhere select-text",
              long ? "text-lg" : "text-2xl",
            )}
          >
            {title}
          </h1>
          {/* Keeps its line while loading, so nothing below jumps. */}
          <p className="mt-1 min-h-5 text-sm text-muted-foreground wrap-anywhere">{status}</p>
        </div>
        {field}
      </div>
      {chips ? <div className="mt-4 flex flex-wrap items-center gap-2">{chips}</div> : null}
    </div>
  );
}

/** Home's search field. */
export function GitHubSearchField({
  label,
  value,
  onChange,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}) {
  return (
    <label className="flex h-8 w-full items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 text-sm text-muted-foreground focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring sm:w-58">
      <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
      <input
        aria-label={label}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) onSubmit?.();
        }}
        placeholder={label}
        className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

/** One view of the place on screen, as one of Home's round chips. */
export function GitHubChip({
  icon,
  count,
  current = false,
  search,
  children,
}: {
  icon?: ReactNode;
  count?: number | undefined;
  current?: boolean;
  search: PullRequestsSearch;
  children: ReactNode;
}) {
  return (
    <Button
      size="sm-pill"
      variant={current ? "selected" : "secondary"}
      render={
        <Link
          to="/pull-requests"
          search={search}
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={current ? "page" : undefined}
        />
      }
    >
      {icon}
      {children}
      {count === undefined ? null : (
        <span className="text-muted-foreground tabular-nums">{count}</span>
      )}
    </Button>
  );
}

/** A heading with its count over one rounded card of rows, like the sections of Home and Settings. */
export function GitHubSection({
  title,
  count,
  children,
}: {
  title?: ReactNode;
  count?: number | undefined;
  children: ReactNode;
}) {
  return (
    <section>
      {title ? (
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          {title}
          {count === undefined ? null : (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
              {count}
            </span>
          )}
        </h2>
      ) : null}
      <div className={GITHUB_CARD_CLASS}>{children}</div>
    </section>
  );
}

export const GITHUB_CARD_CLASS =
  "divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70";
