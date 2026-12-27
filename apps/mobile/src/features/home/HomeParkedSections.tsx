import {
  homeChainEntryLabel,
  homeSettledTotal,
  HOME_SETTLED_PAGE_SIZE,
  type HomeParkedThreads,
} from "@t3tools/client-runtime/state/homeDashboard";
import {
  formatSnoozeTimes,
  formatPredecessorTimeLabel,
  formatThreadHistoryLabel,
} from "@t3tools/client-runtime/state/threadHistoryTime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { useState } from "react";
import { Pressable, View } from "react-native";

import {
  threadSearchMatchKey,
  type EnvironmentThreadSearchMatch,
} from "@t3tools/client-runtime/state/thread-search";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { ThreadPrBadge } from "../threads/ThreadPrBadge";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { useThreadPr } from "../../state/use-thread-pr";
import { composerDraftHasUserContent, useComposerDraft } from "../../state/use-composer-drafts";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { QueuedMessageIcon } from "../threads/queued-message-icon";
import { ThreadComputeClaim } from "../threads/ThreadComputeClaim";
import { ThreadDraftTag } from "../threads/ThreadDraftTag";
import { ThreadSearchMatchExcerpt } from "../threads/thread-search-match";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { HomeThreadActionMenu, type HomeThreadActions } from "./HomeThreadActionMenu";
import { useGT, useMessages } from "gt-react-native";

type ParkedKind = "snoozed" | "settled";

const TITLES: Record<ParkedKind, string> = { snoozed: "Snoozed", settled: "Settled" };

/** What a shelf header and its "Show more" row say about rows the client has not loaded yet. */
interface ParkedShelfPaging {
  /** Threads in the shelf, loaded or not. */
  readonly total: number;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly retry: () => void;
}

/** The unsent-draft tag and queued-message icon the Chats list shows beside a row's title. */
function ParkedRowMarks(props: { readonly thread: EnvironmentThreadShell }) {
  const { thread } = props;
  const draft = useComposerDraft(scopedThreadKey(thread.environmentId, thread.id));
  const queued = useQueuedThreadKeys().has(scopedThreadKey(thread.environmentId, thread.id));
  if (!composerDraftHasUserContent(draft) && !queued) return null;
  return (
    <>
      {composerDraftHasUserContent(draft) ? <ThreadDraftTag /> : null}
      {queued ? <QueuedMessageIcon /> : null}
    </>
  );
}

/** A snoozed row's pull request chip, as the Chats list's card rows show it. */
function ParkedPrBadge(props: {
  readonly thread: EnvironmentThreadShell;
  readonly onOpen: (thread: EnvironmentThreadShell, pr: ThreadPrPresentation) => void;
}) {
  const pr = useThreadPr(props.thread);
  if (!pr) return null;
  return (
    <View className="flex-row justify-end">
      <ThreadPrBadge
        pr={pr}
        onPress={() => props.onOpen(props.thread, pr)}
        mutedIconTintClassName="accent-foreground-muted"
      />
    </View>
  );
}

function ParkedGroup(props: {
  readonly kind: ParkedKind;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly predecessorsByKey: HomeParkedThreads["predecessorsByKey"];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly shown: number;
  readonly onShowMore: () => void;
  readonly paging: ParkedShelfPaging;
  readonly now: string;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly actions: HomeThreadActions;
  readonly selectedThreadKey?: string | null;
  readonly searchMatchByKey?: ReadonlyMap<string, EnvironmentThreadSearchMatch>;
  readonly searchQuery?: string;
  readonly onOpenPullRequests: (thread: EnvironmentThreadShell, pr: ThreadPrPresentation) => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { open, paging } = props;
  const [chainOpenKeys, setChainOpenKeys] = useState<ReadonlySet<string>>(new Set());
  const visible = props.kind === "settled" ? props.threads.slice(0, props.shown) : props.threads;
  const remaining = paging.total - visible.length;
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${TITLES[props.kind]}, ${paging.total}`}
        onPress={props.onToggle}
        className="flex-row items-center gap-2 py-1.5"
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
        <Text className="text-sm font-semibold text-foreground-muted">
          {TITLES[props.kind]} {paging.total}
        </Text>
      </Pressable>
      {open
        ? visible.map((thread) => {
            const threadKey = `${thread.environmentId}:${thread.id}`;
            const predecessors =
              props.predecessorsByKey.get(scopedThreadKey(thread.environmentId, thread.id)) ?? [];
            const chainOpen = chainOpenKeys.has(threadKey);
            // D578: a snoozed row says when it last did anything and, separately, when it wakes.
            const snoozeTimes =
              props.kind === "snoozed"
                ? formatSnoozeTimes(thread, props.now, undefined, resolveMessage)
                : null;
            return (
              <View key={threadKey}>
                <HomeThreadActionMenu
                  thread={thread}
                  variant={props.kind === "settled" ? "slim" : "card"}
                  snoozed={props.kind === "snoozed"}
                  now={props.now}
                  actions={props.actions}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityHint={gt`Opens the thread. Long press for more actions.`}
                    onPress={() => props.onOpen(thread)}
                    className={cn(
                      "gap-0.5 rounded-xl px-3 py-2 active:opacity-70",
                      scopedThreadKey(thread.environmentId, thread.id) ===
                        props.selectedThreadKey && "bg-thread-selected",
                    )}
                  >
                    <View className="flex-row items-center gap-2">
                      <Text numberOfLines={1} className="flex-1 text-sm text-foreground">
                        {thread.title}
                      </Text>
                      <ParkedRowMarks thread={thread} />
                      {predecessors.length > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ expanded: chainOpen }}
                          accessibilityLabel={`${predecessors.length + 1} threads`}
                          onPress={() =>
                            setChainOpenKeys((current) => {
                              const next = new Set(current);
                              if (!next.delete(threadKey)) next.add(threadKey);
                              return next;
                            })
                          }
                          className="flex-row items-center gap-1 px-1 py-0.5"
                        >
                          <Text className="text-xs text-foreground-muted">
                            {predecessors.length + 1} threads
                          </Text>
                          <SymbolView
                            name={chainOpen ? "chevron.down" : "chevron.right"}
                            size={10}
                            tintColorClassName="accent-icon-muted"
                          />
                        </Pressable>
                      ) : null}
                    </View>
                    {props.searchMatchByKey?.get(
                      threadSearchMatchKey({
                        environmentId: thread.environmentId,
                        threadId: thread.id,
                      }),
                    ) ? (
                      <ThreadSearchMatchExcerpt
                        match={props.searchMatchByKey.get(
                          threadSearchMatchKey({
                            environmentId: thread.environmentId,
                            threadId: thread.id,
                          }),
                        )!}
                        query={props.searchQuery ?? ""}
                      />
                    ) : null}
                    <Text numberOfLines={1} className="text-xs text-foreground-muted">
                      {[
                        props.projectNames.get(`${thread.environmentId}:${thread.projectId}`),
                        snoozeTimes !== null
                          ? snoozeTimes.lastActive
                          : formatThreadHistoryLabel(thread, props.now, undefined, resolveMessage),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {snoozeTimes !== null ? (
                      <Text
                        numberOfLines={1}
                        className="text-xs text-foreground-muted"
                        testID="home-parked-wakes"
                      >
                        {snoozeTimes.wakes}
                      </Text>
                    ) : null}
                    {props.kind === "snoozed" ? (
                      <ParkedPrBadge thread={thread} onOpen={props.onOpenPullRequests} />
                    ) : null}
                  </Pressable>
                </HomeThreadActionMenu>
                <ThreadComputeClaim thread={thread} />
                {chainOpen
                  ? predecessors.map((previous) => (
                      <Pressable
                        key={previous.id}
                        accessibilityRole="button"
                        onPress={() => props.onOpen(previous)}
                        className="ml-6 px-3 py-1.5 active:opacity-70"
                      >
                        <Text numberOfLines={1} className="text-xs text-foreground-muted">
                          {homeChainEntryLabel(previous, resolveMessage).text}
                        </Text>
                        <Text className="text-xs text-foreground-muted">
                          {formatPredecessorTimeLabel(
                            previous,
                            props.now,
                            undefined,
                            resolveMessage,
                          )}
                        </Text>
                      </Pressable>
                    ))
                  : null}
              </View>
            );
          })
        : null}
      {open && remaining > 0 ? (
        <Pressable
          accessibilityRole="button"
          disabled={paging.loading}
          onPress={paging.failed ? paging.retry : props.onShowMore}
          className="px-3 py-1.5"
        >
          <Text className="text-xs font-medium text-foreground-muted">
            {paging.loading
              ? gt`Loading…`
              : paging.failed
                ? gt`Couldn't load more. Retry`
                : gt`Show more (${{ remaining }})`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Home's bottom shelf: snoozed and settled threads, collapsed until asked for. */
export function HomeParkedSections(props: {
  readonly parked: HomeParkedThreads;
  /** Every thread in scope the client holds; older settled threads it does not hold are counted and paged in. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The environments and projects the shelf counts and pages older settled threads for. */
  readonly scopes: ReadonlyArray<OlderSettledScope>;
  /** A search lists only matches, so the shelf neither counts nor pages threads it does not hold. */
  readonly searching: boolean;
  readonly now: string;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly actions: HomeThreadActions;
  /** The open thread's key in the iPad sidebar, so its row reads as selected. */
  readonly selectedThreadKey?: string | null;
  /** The message each thread listed only for its messages matched, by thread key. */
  readonly searchMatchByKey?: ReadonlyMap<string, EnvironmentThreadSearchMatch>;
  readonly searchQuery?: string;
  readonly onOpenPullRequests: (thread: EnvironmentThreadShell, pr: ThreadPrPresentation) => void;
}) {
  const [open, setOpen] = useState({ snoozed: false, settled: false });
  const [settledShown, setSettledShown] = useState(HOME_SETTLED_PAGE_SIZE);
  // Older settled threads load in pages, as in the Chats list.
  const shelf = useOlderSettledShelf({
    scopes: props.scopes,
    expanded: open.settled,
    // A search lists only matches, so the shelf would page forever; loaded pages stay.
    visibleCount: props.searching ? 0 : settledShown,
  });
  const listedSettled = props.parked.settled.filter(shelf.isListed);
  useOlderSettledShelfGrowth(shelf, listedSettled);
  // Rows the client holds count as local; the rest comes from the server's counts until every
  // page has been read, after which anything uncounted locally is not Home's to list.
  const settledTotal = homeSettledTotal({
    listed: props.parked.settled.length,
    unloaded: props.searching
      ? 0
      : shelf.unloadedCount(
          props.threads.filter((thread) => thread.archivedAt === null && thread.deletedAt === null),
        ),
    exhausted: shelf.exhausted,
  });
  if (props.parked.snoozed.length === 0 && settledTotal === 0) return null;
  const shared = {
    now: props.now,
    projectNames: props.projectNames,
    onOpen: props.onOpen,
    actions: props.actions,
    selectedThreadKey: props.selectedThreadKey,
    searchMatchByKey: props.searchMatchByKey,
    searchQuery: props.searchQuery,
    onOpenPullRequests: props.onOpenPullRequests,
    predecessorsByKey: props.parked.predecessorsByKey,
  };
  return (
    <View className="gap-1 border-t border-border pt-3">
      {props.parked.snoozed.length > 0 ? (
        <ParkedGroup
          {...shared}
          kind="snoozed"
          threads={props.parked.snoozed}
          open={open.snoozed}
          onToggle={() => setOpen((current) => ({ ...current, snoozed: !current.snoozed }))}
          shown={props.parked.snoozed.length}
          onShowMore={() => undefined}
          paging={{
            total: props.parked.snoozed.length,
            loading: false,
            failed: false,
            retry: () => undefined,
          }}
        />
      ) : null}
      {settledTotal > 0 ? (
        <ParkedGroup
          {...shared}
          kind="settled"
          threads={listedSettled}
          open={open.settled}
          onToggle={() => setOpen((current) => ({ ...current, settled: !current.settled }))}
          shown={settledShown}
          onShowMore={() => setSettledShown((count) => count + HOME_SETTLED_PAGE_SIZE)}
          paging={{
            total: settledTotal,
            loading: shelf.loading,
            failed: shelf.failed,
            retry: shelf.retry,
          }}
        />
      ) : null}
    </View>
  );
}
