// Data rules of the one-page Home. Web and mobile only render what these return.
import type { ChecklistItem } from "@t3tools/contracts/checklist";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { parseHomeNextStep } from "@t3tools/shared/homeNextStep";
import { mSource, msg, type M } from "gt-i18n";
import { scopedThreadKey } from "../environment/index.ts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";
import { surveyRootRequestId } from "./pendingUserInput.ts";

export type HomeNeedsPriority = "p1" | "p2" | "p3";

const HOME_NEEDS_PRIORITY_ORDER: ReadonlyArray<HomeNeedsPriority> = ["p1", "p2", "p3"];

const HOME_NEEDS_PRIORITY_COPY = {
  p1: { label: msg("P1 · Asks you"), hint: msg("questions and approvals") },
  p2: { label: msg("P2 · Blocked on your step"), hint: msg("the thread stopped until you do it") },
  p3: { label: msg("P3 · When you have time"), hint: msg("nothing waits on these") },
} as const satisfies Record<HomeNeedsPriority, unknown>;

/**
 * P1: the thread literally asks (question, approval, guest request). P2: its last report has a
 * `Maxi:` step 1 and the thread stopped on it. P3: any other `Maxi:` step in Next steps.
 * `Maxi: nothing needed right now` is never a step (the parser reads it as `none`).
 */
export function homeNeedsPriority(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "pendingGuestMessageCount"
    | "homeFirstNextStep"
    | "runtime"
  >,
): HomeNeedsPriority {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  )
    return "p1";
  const first = parseHomeNextStep(thread.homeFirstNextStep ?? "");
  return first?.kind === "needs" && !threadRuntimeIsActive(thread.runtime) ? "p2" : "p3";
}

export interface HomeNeedsGroup<T> {
  readonly priority: HomeNeedsPriority;
  readonly label: string;
  readonly hint: string;
  readonly rows: ReadonlyArray<T>;
}

/** Needs-you rows by priority, P1 first; empty groups are left out and row order is kept. */
export function groupHomeNeedsByPriority<T extends { readonly thread: EnvironmentThreadShell }>(
  rows: ReadonlyArray<T>,
  resolve: M = mSource,
): ReadonlyArray<HomeNeedsGroup<T>> {
  return HOME_NEEDS_PRIORITY_ORDER.map((priority) => ({
    priority,
    label: resolve(HOME_NEEDS_PRIORITY_COPY[priority].label),
    hint: resolve(HOME_NEEDS_PRIORITY_COPY[priority].hint),
    rows: rows.filter((row) => homeNeedsPriority(row.thread) === priority),
  })).filter((group) => group.rows.length > 0);
}

type HomeAskReadFields = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "homeFirstNextStep"
  | "runtime"
  | "homeAskKey"
  | "homeAskReadKey"
>;

/** Any Needs-you ask the server keyed can be marked as read: questions, approvals and steps alike. */
export function isHomeAskMarkable(thread: HomeAskReadFields): boolean {
  return thread.homeAskKey != null;
}

/** Compare only. Marking read still sends the original key, including any waiting suffix. */
export function homeAskComparisonKey(
  thread: HomeAskReadFields,
  key: string | null | undefined,
): string | null {
  if (key == null) return null;
  if (!thread.hasPendingUserInput || !key.startsWith("request-")) return key;
  // The last segment hashes the text. A changed question must become unread again.
  const hashAt = key.lastIndexOf(":");
  return hashAt < 0 ? key : surveyRootRequestId(key.slice(0, hashAt)) + key.slice(hashAt);
}

/** The ask was marked read and the thread has not posted a new one since (the key changes then). */
export function isHomeAskRead(thread: HomeAskReadFields): boolean {
  return (
    isHomeAskMarkable(thread) &&
    homeAskComparisonKey(thread, thread.homeAskReadKey) ===
      homeAskComparisonKey(thread, thread.homeAskKey)
  );
}

/** Needs-you rows split into those that still need attention and the quiet read ones. */
export function partitionHomeNeedsRead<T extends { readonly thread: HomeAskReadFields }>(
  rows: ReadonlyArray<T>,
): { readonly unread: ReadonlyArray<T>; readonly read: ReadonlyArray<T> } {
  return {
    unread: rows.filter((row) => !isHomeAskRead(row.thread)),
    read: rows.filter((row) => isHomeAskRead(row.thread)),
  };
}

function ms(value: string | null | undefined): number {
  return Date.parse(value ?? "") || 0;
}

/** A finished thread Maxi has not opened since it finished. */
export function isHomeFinishedUnseen(
  thread: Pick<EnvironmentThreadShell, "lastVisitedAt" | "latestRun" | "updatedAt">,
): boolean {
  const finishedAt = ms(thread.latestRun?.completedAt ?? thread.updatedAt);
  return thread.lastVisitedAt == null || ms(thread.lastVisitedAt) < finishedAt;
}

export type HomeOnePageSection = "needs" | "finished" | "progress" | "running" | "wrapped";

/** Steps a todo list needs before Home calls the thread a feature in progress. */
const HOME_FEATURE_MIN_STEPS = 2;

export function homeStepProgress(thread: Pick<EnvironmentThreadShell, "homePlanSteps">): {
  readonly steps: ReadonlyArray<{
    readonly text: string;
    readonly status: "pending" | "running" | "completed";
  }>;
  /** 1-based step the thread works on; the first unfinished one, or the last when all are done. */
  readonly current: number;
  readonly total: number;
} | null {
  const steps = thread.homePlanSteps ?? null;
  if (steps === null || steps.length < HOME_FEATURE_MIN_STEPS) return null;
  const running = steps.findIndex((step) => step.status === "running");
  const firstOpen = steps.findIndex((step) => step.status !== "completed");
  const index = running >= 0 ? running : firstOpen >= 0 ? firstOpen : steps.length - 1;
  return { steps, current: index + 1, total: steps.length };
}

/** Which block of the one-page Home a dashboard row lists in. */
export function homeOnePageSection(row: {
  readonly section: "needs" | "waiting" | "done" | "wrapped" | "running";
  readonly thread: EnvironmentThreadShell;
}): HomeOnePageSection {
  switch (row.section) {
    case "needs":
      return "needs";
    case "wrapped":
      return "wrapped";
    case "done":
      return isHomeFinishedUnseen(row.thread) ? "finished" : "wrapped";
    case "waiting":
      return "running";
    case "running":
      return homeStepProgress(row.thread) === null ? "running" : "progress";
  }
}

const HOME_CONTEXT_WARN_TOKENS = 150_000;
const HOME_CONTEXT_CRITICAL_TOKENS = 250_000;

/** "82k" for 82,300 tokens, "1.2M" from a million. */
export function formatHomeContextTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(Math.max(0, Math.round(tokens)));
}

export function homeContextTone(tokens: number): "normal" | "warn" | "critical" {
  if (tokens > HOME_CONTEXT_CRITICAL_TOKENS) return "critical";
  if (tokens > HOME_CONTEXT_WARN_TOKENS) return "warn";
  return "normal";
}

export function homeContextLabel(
  thread: Pick<EnvironmentThreadShell, "homeContextTokens">,
): { readonly text: string; readonly tone: "normal" | "warn" | "critical" } | null {
  const tokens = thread.homeContextTokens;
  return tokens == null
    ? null
    : { text: formatHomeContextTokens(tokens), tone: homeContextTone(tokens) };
}

type TitledThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "title">;

const titleIndexKey = (environmentId: string, threadId: string) =>
  `${environmentId}\u0001${threadId}`;

/** Thread titles by environment and id; build once per list so each row looks up in O(1). */
export function buildHomeThreadTitleIndex(
  threads: ReadonlyArray<TitledThread>,
): ReadonlyMap<string, string> {
  return new Map(threads.map((t) => [titleIndexKey(t.environmentId, t.id), t.title]));
}

/** The subagent a thread waits on, for the Running row's "Waiting on subagent <title>". */
export function homeWaitingOnSubagentTitle(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "pendingBackgroundTasks">,
  threads: ReadonlyArray<TitledThread> | ReadonlyMap<string, string>,
): string | null {
  const task = thread.pendingBackgroundTasks.find(
    (candidate) =>
      candidate.kind === "subagent" &&
      candidate.awaited === true &&
      candidate.childThreadId != null,
  );
  if (task === undefined || task.kind !== "subagent" || task.childThreadId == null) return null;
  const titles = "get" in threads ? threads : buildHomeThreadTitleIndex(threads);
  return titles.get(titleIndexKey(thread.environmentId, task.childThreadId)) ?? null;
}

type FeedThread = EnvironmentThreadShell;

/** Newest first; the feed never reaches back further than this, mark seen or not. */
const HOME_FEED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const HOME_FEED_MAX_ENTRIES = 30;

/** How many Since-feed entries Home shows before "Show more". */
export const HOME_FEED_COLLAPSED_COUNT = 5;

export type HomeFeedKind = "finished" | "merged" | "failed" | "checklist";

export interface HomeFeedEntry {
  readonly key: string;
  readonly kind: HomeFeedKind;
  readonly at: number;
  readonly title: string;
  /** "failed: signing timed out"; absent when the kind says it all. */
  readonly detail: string | null;
  /** The thread a click opens first (resolve it with `resolveHomeOpenTarget`); null when none is known. */
  readonly thread: FeedThread | null;
}

function oneLine(text: string | null | undefined, limit = 80): string | null {
  const line = text
    ?.split(/\r?\n/u)
    .find((candidate) => candidate.trim().length > 0)
    ?.trim();
  return line ? line.slice(0, limit) : null;
}

/**
 * What finished, merged or failed after `seenAt`, with the shared checklist's newly done items.
 * Marking seen only moves `seenAt`; no thread changes state.
 */
export function deriveHomeSinceFeed(input: {
  readonly resolve?: M;
  readonly threads: ReadonlyArray<FeedThread>;
  readonly checklist: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly item: ChecklistItem;
  }>;
  readonly seenAt: string | null;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
}): ReadonlyArray<HomeFeedEntry> {
  const resolve = input.resolve ?? mSource;
  const nowMs = ms(input.now);
  const since = Math.max(ms(input.seenAt), nowMs - HOME_FEED_MAX_AGE_MS);
  const entries: HomeFeedEntry[] = [];
  const mergedThreads = new Set<string>();
  const listedMergedKeys = new Set<string>();
  const threadKeyOf = (thread: FeedThread) =>
    scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
  const listed = input.threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      !(input.delegatedUnderParent?.has(threadKeyOf(thread)) ?? false),
  );
  for (const thread of listed) {
    for (const pullRequest of thread.pullRequests ?? []) {
      const snapshot = pullRequest.snapshot;
      const mergedAt = ms(snapshot?.mergedAt);
      if (snapshot?.state !== "merged" || mergedAt <= since) continue;
      mergedThreads.add(threadKeyOf(thread));
      const key = `merged:${pullRequest.repository}#${pullRequest.number}`;
      // A handoff chain links the same PR on every successor.
      if (listedMergedKeys.has(key)) continue;
      listedMergedKeys.add(key);
      entries.push({
        key,
        kind: "merged",
        at: mergedAt,
        title: snapshot.title,
        detail: "merged",
        thread,
      });
    }
  }
  for (const thread of listed) {
    const run = thread.latestRun;
    if (run === null || run.completedAt === null) continue;
    const at = ms(run.completedAt);
    if (at <= since || threadRuntimeIsActive(thread.runtime)) continue;
    const settledAfter = thread.settledOverride === "settled" && ms(thread.settledAt) >= at;
    if (run.status === "failed") {
      const error = oneLine(thread.runtime?.lastError);
      entries.push({
        key: `failed:${threadKeyOf(thread)}:${run.runId}`,
        kind: "failed",
        at,
        title: thread.title || resolve(msg("New thread")),
        detail: error === null ? resolve(msg("failed")) : resolve(msg`failed: ${{ error }}`),
        thread,
      });
    } else if (
      run.status === "completed" &&
      !settledAfter &&
      !mergedThreads.has(threadKeyOf(thread))
    ) {
      entries.push({
        key: `finished:${threadKeyOf(thread)}:${run.runId}`,
        kind: "finished",
        at,
        title: thread.title || resolve(msg("New thread")),
        detail: resolve(msg("replied")),
        thread,
      });
    }
  }
  const byId = new Map(
    listed.map((thread) => [`${thread.environmentId}\u0001${thread.id}`, thread]),
  );
  for (const { environmentId, item } of input.checklist) {
    const at = item.updated * 1000;
    if (item.status !== "done" || item.hidden || at <= since) continue;
    entries.push({
      key: `checklist:${environmentId}:${item.id}`,
      kind: "checklist",
      at,
      title: item.title,
      detail: resolve(msg("checklist done")),
      thread:
        item.ownerThreadId === null
          ? null
          : (byId.get(`${environmentId}\u0001${item.ownerThreadId}`) ?? null),
    });
  }
  return [...entries].sort((a, b) => b.at - a.at).slice(0, HOME_FEED_MAX_ENTRIES);
}

/**
 * The thread a Home row or feed entry opens. A settled or handed-off thread opens the newest
 * successor in its chain: a running one if any, else the latest finished. Others open themselves.
 */
export function resolveHomeOpenTarget<
  T extends Pick<
    EnvironmentThreadShell,
    | "environmentId"
    | "id"
    | "settledOverride"
    | "homeHandedOff"
    | "supersededBy"
    | "archivedAt"
    | "deletedAt"
    | "runtime"
    | "latestRun"
  >,
>(threads: ReadonlyArray<T>, thread: T): T {
  if (
    thread.settledOverride !== "settled" &&
    thread.homeHandedOff !== true &&
    thread.supersededBy == null
  )
    return thread;
  const byId = new Map(
    threads.map((candidate) => [`${candidate.environmentId}\u0001${candidate.id}`, candidate]),
  );
  const chain: T[] = [];
  const seen = new Set<string>([`${thread.environmentId}\u0001${thread.id}`]);
  let current: T = thread;
  while (current.supersededBy != null) {
    const key = `${current.environmentId}\u0001${current.supersededBy.threadId}`;
    const next = byId.get(key);
    if (next === undefined || seen.has(key) || next.archivedAt != null || next.deletedAt != null)
      break;
    seen.add(key);
    chain.push(next);
    current = next;
  }
  if (chain.length === 0) return thread;
  const running = chain.findLast((member) => threadRuntimeIsActive(member.runtime));
  if (running !== undefined) return running;
  return (
    chain.findLast((member) => member.latestRun?.completedAt != null) ?? chain[chain.length - 1]!
  );
}
