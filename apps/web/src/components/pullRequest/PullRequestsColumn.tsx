import type { PullRequestInvolvement, PullRequestListState } from "@t3tools/contracts/pullRequest";
import { T, useGT, useMessages } from "gt-react";
import { Plug2Icon, SearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { GitHubIcon } from "../Icons";
import { RefreshIcon } from "../ui/refresh-icon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { GitHubPageTop } from "./GitHubPageTop";
import { GitHubStartChips } from "./GitHubStartChips";
import { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import type { PullRequestFilterOption } from "./PullRequestListFilters";
import { isPullRequestSearchShortcut } from "./pullRequestList.logic";
import { INVOLVEMENT_TABS, resolveFilterOptions, STATE_TABS } from "./pullRequestListOptions";
import { Link } from "@tanstack/react-router";

function ExpandableSearch({
  searchInput,
  searchValue,
  open,
  onOpenChange,
  onFocusWithin,
}: {
  searchInput: ReactNode;
  searchValue: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * An unmount fires no blur, which is the point: whoever unmounted this can still see the reader
   * was mid-typing and move the focus somewhere that continues the sentence.
   */
  onFocusWithin?: (focused: boolean) => void;
}) {
  const gt = useGT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node when the topbar search opens
  useEffect(() => {
    if (!open) return;
    containerRef.current?.querySelector("input")?.focus();
  }, [open]);
  if (open || searchValue.length > 0) {
    return (
      <div
        ref={containerRef}
        className="w-56 min-w-24 shrink"
        onFocus={() => {
          onFocusWithin?.(true);
          // Open while focused, so Escape clearing the query does not unmount the field.
          onOpenChange(true);
        }}
        onBlur={() => {
          onFocusWithin?.(false);
          onOpenChange(false);
        }}
      >
        {searchInput}
      </div>
    );
  }
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={gt`Search pull requests`}
      onClick={() => onOpenChange(true)}
    >
      <SearchIcon className="size-4" />
    </Button>
  );
}

const FIND_BLOCKER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open], [data-keybinding-capture]';

export function PullRequestsColumn({
  refreshing,
  onRefresh,
  searchValue,
  involvement,
  state,
  host,
  hostMenuOptions,
  onInvolvement,
  onState,
  onHost,
  searchInput,
  sortMenu,
  filtersMenu,
  savedViewsMenu,
  rightPanelControl,
  titlebarControls,
  rightPanelOpen,
  maximizedAway,
  listBody,
  status,
  scrollRef,
}: {
  refreshing: boolean;
  onRefresh: () => void;
  searchValue: string;
  involvement: PullRequestInvolvement;
  state: PullRequestListState;
  host: string | undefined;
  hostMenuOptions: ReadonlyArray<PullRequestFilterOption<string>>;
  onInvolvement: (involvement: PullRequestInvolvement) => void;
  onState: (state: PullRequestListState) => void;
  onHost: (host: string | undefined) => void;
  searchInput: ReactNode;
  sortMenu: ReactNode;
  filtersMenu: ReactNode;
  savedViewsMenu: ReactNode;
  rightPanelControl: ReactNode;
  titlebarControls: ReactNode;
  rightPanelOpen: boolean;
  maximizedAway: boolean;
  listBody: ReactNode;
  /** One line under the title: how many there are. */
  status: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const contentArea = workspaceAreaProps("pull-requests", 1, gt`Pull requests`);
  const markerRef = useRef<HTMLDivElement | null>(null);
  const [condensed, setCondensed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IntersectionObserver on the scroll marker condenses the topbar
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    const observer = new IntersectionObserver(
      ([entry]) => setCondensed(entry ? !entry.isIntersecting : false),
      { root: scrollRef.current },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [scrollRef]);
  // Typing into the topbar search narrows the list, and a short enough list un-scrolls the
  // page — which dissolves the condensed topbar and unmounts the very input being typed in.
  const topbarSearchFocusedRef = useRef(false);
  const inFlowSearchRef = useRef<HTMLDivElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const topbarSearchRef = useRef<HTMLDivElement | null>(null);
  const searchExpanded = searchOpen || searchValue.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener focuses the visible search input on Cmd/Ctrl+F
  useEffect(() => {
    if (maximizedAway) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!isPullRequestSearchShortcut(event)) return;
      if (event.target instanceof Element && event.target.closest(FIND_BLOCKER_SELECTOR)) return;
      event.preventDefault();
      // A closed topbar search has no input yet; opening it mounts one that focuses itself.
      if (condensed) setSearchOpen(true);
      const input = (condensed ? topbarSearchRef : inFlowSearchRef).current?.querySelector("input");
      input?.focus();
      input?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [condensed, maximizedAway]);
  if (!condensed && searchOpen) setSearchOpen(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus to the in-flow search when the topbar search it was typed in unmounts
  useEffect(() => {
    if (condensed) return;
    if (!topbarSearchFocusedRef.current) return;
    topbarSearchFocusedRef.current = false;
    const input = inFlowSearchRef.current?.querySelector("input");
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [condensed]);

  return (
    <div
      {...contentArea}
      inert={maximizedAway}
      className={cn(
        "@container/pr-list flex min-h-0 min-w-0 flex-col overflow-x-hidden bg-background",
        maximizedAway ? "w-0 flex-none" : "flex-1",
      )}
    >
      <WorkspacePageHeader
        electron={isElectron}
        reserveNativeControls={!rightPanelOpen}
        className="relative bg-background"
      >
        {titlebarControls}
        <GitHubIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <WorkspaceBreadcrumb
          ariaLabel="GitHub"
          className="flex shrink-0 items-center gap-2 sm:gap-3"
        >
          <WorkspaceBreadcrumbItem>
            <Link
              to="/pull-requests"
              search={{ browse: true, involvement: "all", state: "open" }}
              className="hover:text-foreground"
            >
              GitHub
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </WorkspaceBreadcrumb>
        {condensed ? (
          <WorkspaceBreadcrumb ariaLabel={gt`Pull request scope`} className="overflow-hidden">
            <WorkspaceBreadcrumbItem current className={cn(searchExpanded && "sr-only")}>
              <h1 className="truncate">
                <T>Pull requests</T>
              </h1>
            </WorkspaceBreadcrumbItem>
            {searchExpanded ? null : <WorkspaceBreadcrumbSeparator />}
            <WorkspaceBreadcrumbItem className="shrink gap-1.5">
              <PullRequestCompactFilterMenu
                label={gt`Filter by state`}
                value={state}
                options={resolveFilterOptions(STATE_TABS, resolve)}
                onChange={onState}
                className="shrink-0"
              />
              <PullRequestCompactFilterMenu
                label={gt`Filter by involvement`}
                value={involvement}
                options={resolveFilterOptions(INVOLVEMENT_TABS, resolve)}
                onChange={onInvolvement}
              />
              {hostMenuOptions.length > 2 ? (
                <PullRequestCompactFilterMenu
                  label={gt`Filter by host`}
                  value={host ?? ""}
                  options={hostMenuOptions}
                  onChange={(next) => onHost(next === "" ? undefined : next)}
                />
              ) : null}
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        ) : (
          <WorkspaceBreadcrumb ariaLabel={gt`Pull requests breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <span className="truncate">
                <T>Pull requests</T>
              </span>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        )}
        <div className="min-w-0 flex-1" />
        {condensed ? (
          <div ref={topbarSearchRef} className="flex shrink items-center gap-1.5">
            <ExpandableSearch
              searchInput={searchInput}
              searchValue={searchValue}
              open={searchOpen}
              onOpenChange={setSearchOpen}
              onFocusWithin={(focused) => {
                topbarSearchFocusedRef.current = focused;
              }}
            />
          </div>
        ) : null}
        <PullRequestRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        {rightPanelControl}
      </WorkspacePageHeader>

      <div
        ref={scrollRef}
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-6 pt-5"
      >
        <div className="mx-auto flex min-h-full w-full max-w-(--chat-content-max-width) flex-col gap-6 pb-16">
          <div>
            <GitHubPageTop
              title={gt`Pull requests`}
              status={status}
              field={
                <div ref={inFlowSearchRef} className="flex w-full sm:w-58">
                  {searchInput}
                </div>
              }
              chips={<GitHubStartChips current="pull-requests" />}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label={gt`Filter by involvement`}
                className="flex flex-wrap items-center gap-2"
              >
                {resolveFilterOptions(INVOLVEMENT_TABS, resolve).map((option) => (
                  <Button
                    key={option.value}
                    size="sm-pill"
                    variant={option.value === involvement ? "selected" : "secondary"}
                    aria-pressed={option.value === involvement}
                    onClick={() => onInvolvement(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                {sortMenu}
                {filtersMenu}
                {savedViewsMenu}
                {/* With one host there is nothing to choose. */}
                {hostMenuOptions.length > 2 ? (
                  <PullRequestCompactFilterMenu
                    label={gt`Filter by provider`}
                    pill
                    triggerIcon={<Plug2Icon aria-hidden className="size-4" />}
                    triggerLabel={gt({ context: "all providers" })`All`}
                    value={host ?? ""}
                    options={hostMenuOptions}
                    onChange={(next) => onHost(next === "" ? undefined : next)}
                  />
                ) : null}
              </div>
            </div>
            <div ref={markerRef} aria-hidden className="h-px w-full" />
          </div>

          {listBody}
        </div>
      </div>
    </div>
  );
}

function PullRequestRefreshControl({
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const gt = useGT();
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      className="size-10 shrink-0 sm:size-7 [-webkit-app-region:no-drag]"
      aria-label={gt`Refresh pull requests`}
      onClick={onRefresh}
      disabled={refreshing}
    >
      <RefreshIcon size="md" refreshing={refreshing} />
    </Button>
  );
}
