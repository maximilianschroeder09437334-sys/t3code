// oxlint-disable effecttsgo/global-date -- Home labels use local calendar days and Intl formatting.
import { scopedProjectKey, scopedThreadKey, scopeProjectRef } from "../environment/index.ts";
import {
  threadRuntimeIsActive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "./models.ts";
import { isShownUnderParent } from "./threadShell.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { compareThreadsByHistory, sortThreadsByHistory } from "./threadHistoryTime.ts";
import {
  resolveChainPredecessorsByHeadKey,
  resolveLiveSuccessorsByThreadKey,
} from "./threadSupersession.ts";
import { parseHomeNextStep } from "@t3tools/shared/homeNextStep";
import { mFallback, msg, type M } from "gt-i18n";
import { isHomeAskRead, isHomeFinishedUnseen } from "./homeOnePage.ts";

/** `wrapped`: done, nothing asked of Maxi and nothing pending; only Maxi settles it. */
export type HomeDashboardSection = "needs" | "waiting" | "done" | "wrapped" | "running";

export interface HomeDashboardCounts {
  readonly needs: number;
  readonly done: number;
  readonly wrapped: number;
  readonly running: number;
  readonly waiting: number;
}

export interface HomeDashboardRowLike {
  readonly section: HomeDashboardSection;
  readonly projectKey: string;
  /** Present on full rows; counts use it to leave read asks out of "need you". */
  readonly thread?: EnvironmentThreadShell;
}

export interface HomeDashboardRow extends HomeDashboardRowLike {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string;
  /** Threads this one superseded (newest first), then settled same-workstream ones. */
  readonly predecessors: ReadonlyArray<EnvironmentThreadShell>;
  readonly waitingOn?: {
    readonly title: string;
    readonly environmentId: string;
    readonly threadId: string;
  };
  readonly waitingThread?: EnvironmentThreadShell;
  /** The waited-on thread asks Maxi for something (report ask, approval, input or guest request). */
  readonly waitingOnNeedsYou?: boolean;
  readonly waitingCount?: number;
}

type HomeThreadStatus =
  | "approval"
  | "input"
  | "request"
  | "waiting"
  | "home-waiting"
  | "preparing"
  | "working"
  | "limited"
  | "failed"
  | "ready";

function homeThreadStatus(thread: EnvironmentThreadShell): HomeThreadStatus {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") return "input";
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return "request";
  const homeStep = parseHomeNextStep(thread.homeFirstNextStep ?? "");
  if (
    homeStep?.kind === "needs" &&
    !["preparing", "queued", "starting", "running", "waiting"].includes(
      thread.runtime?.status ?? "",
    )
  )
    return "input";
  if (homeStep?.kind === "wait") return "home-waiting";
  if (
    thread.runtime?.status === "idle" &&
    thread.pendingBackgroundTasks.some(
      (task) => task.kind === "subagent" && task.awaited === true && task.childThreadId != null,
    )
  )
    return "home-waiting";
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) return "waiting";
  if (thread.runtime?.status === "preparing") return "preparing";
  if (
    thread.runtime !== null &&
    ["queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  )
    return "working";
  if (thread.runtime?.status === "idle") return "waiting";
  if (thread.runtime?.status === "failed")
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  return "ready";
}

function sectionFor(thread: EnvironmentThreadShell): HomeDashboardSection {
  if (thread.homeDashboardSection !== undefined) return thread.homeDashboardSection;
  const status = homeThreadStatus(thread);
  if (status === "approval" || status === "input" || status === "request") return "needs";
  if (status === "home-waiting") return "waiting";
  return status === "preparing" ||
    status === "working" ||
    status === "waiting" ||
    status === "limited"
    ? "running"
    : "done";
}

export function homeWrappedUpSection(
  thread: Pick<
    EnvironmentThreadShell,
    "homeFirstNextStep" | "pendingBackgroundTasks" | "supersededBy" | "blockedOnThreadWait"
  >,
  section: HomeDashboardSection,
): HomeDashboardSection {
  return section === "done" &&
    parseHomeNextStep(thread.homeFirstNextStep ?? "")?.kind === "none" &&
    thread.pendingBackgroundTasks.length === 0 &&
    thread.supersededBy == null &&
    thread.blockedOnThreadWait !== true
    ? "wrapped"
    : section;
}

/** A thread that would sit in Home's Wrapped up section, ignoring cross-thread waits. */
export function isHomeWrappedUp(thread: EnvironmentThreadShell): boolean {
  return homeWrappedUpSection(thread, sectionFor(thread)) === "wrapped";
}

function workstream(thread: EnvironmentThreadShell): string {
  const prefix = thread.title.split(": ", 1)[0]?.trim();
  return prefix ? prefix.toLocaleLowerCase() : thread.id;
}

function workstreamKey(thread: EnvironmentThreadShell): string {
  return `${scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId))}\u0001${workstream(thread)}`;
}

function activity(thread: EnvironmentThreadShell): number {
  return Date.parse(thread.latestUserMessageAt ?? thread.updatedAt) || 0;
}

const NO_DELEGATED: ReadonlySet<string> = new Set();

export function deriveHomeDashboardRows(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
}): ReadonlyArray<HomeDashboardRow> {
  const projects = new Map(
    input.projects.map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      project,
    ]),
  );
  const usable = input.threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      !isShownUnderParent(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.lineage,
        input.delegatedUnderParent ?? NO_DELEGATED,
      ) &&
      !effectiveSnoozed(thread, { now: input.now }),
  );
  const threadByRef = new Map(
    input.threads.map((candidate) => [
      `${candidate.environmentId}\u0001${candidate.id}`,
      candidate,
    ]),
  );
  // A successor chain is one row: every thread that has a successor nests under the chain head
  // and never lists on its own, whatever state the head is in (settled and snoozed heads keep
  // their predecessors in Settled / Snoozed).
  const chainMembers = resolveLiveSuccessorsByThreadKey(input.threads);
  const predecessorsByHead = resolveChainPredecessorsByHeadKey(input.threads);
  const isChainMember = (thread: EnvironmentThreadShell) =>
    chainMembers.has(scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }));
  const active = usable.filter(
    (thread) => thread.settledOverride !== "settled" && !isChainMember(thread),
  );
  const newestByWorkstream = new Map<string, EnvironmentThreadShell>();
  for (const thread of active) {
    const key = workstreamKey(thread);
    const previous = newestByWorkstream.get(key);
    if (previous === undefined || activity(thread) > activity(previous))
      newestByWorkstream.set(key, thread);
  }
  const parsedWait = (thread: EnvironmentThreadShell) => {
    const parsed = parseHomeNextStep(thread.homeFirstNextStep ?? "");
    if (parsed?.kind === "wait") return parsed;
    const child = thread.pendingBackgroundTasks.find(
      (task) => task.kind === "subagent" && task.awaited === true && task.childThreadId != null,
    );
    if (!child || child.kind !== "subagent" || child.childThreadId == null) return undefined;
    const childThread = threadByRef.get(`${thread.environmentId}\u0001${child.childThreadId}`);
    return childThread
      ? {
          title: childThread.title,
          environmentId: thread.environmentId,
          threadId: child.childThreadId,
        }
      : undefined;
  };
  const waitingTargets = new Map(
    active.map((thread) => [
      `${thread.environmentId}\u0001${thread.id}`,
      sectionFor(thread) === "waiting" ? parsedWait(thread) : undefined,
    ]),
  );
  const waitingCounts = new Map<string, number>();
  for (const target of waitingTargets.values()) {
    if (!target) continue;
    const key = `${target.environmentId}\u0001${target.threadId}`;
    waitingCounts.set(key, (waitingCounts.get(key) ?? 0) + 1);
  }
  const rows = active.map((thread): HomeDashboardRow => {
    const projectKey = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
    const project = projects.get(projectKey);
    const chain = [
      ...(predecessorsByHead.get(
        scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ) ?? []),
    ].sort((a, b) => activity(b) - activity(a));
    const settledByTitle =
      newestByWorkstream.get(workstreamKey(thread))?.id !== thread.id
        ? []
        : usable
            .filter(
              (candidate) =>
                candidate.settledOverride === "settled" &&
                !isChainMember(candidate) &&
                workstreamKey(candidate) === workstreamKey(thread) &&
                activity(candidate) < activity(thread),
            )
            .sort((a, b) => activity(b) - activity(a))
            .slice(0, 10);
    const waitingOn = thread.homeWaitingOn ?? parsedWait(thread);
    const waitingThread = waitingOn
      ? threadByRef.get(`${waitingOn.environmentId}\u0001${waitingOn.threadId}`)
      : undefined;
    return {
      thread,
      section: homeWrappedUpSection(thread, sectionFor(thread)),
      projectName: project?.title ?? "Unknown project",
      projectKey,
      // D578: newest finish first across the chain and the workstream's settled threads.
      predecessors: sortThreadsByHistory([...chain, ...settledByTitle]),
      ...(waitingOn ? { waitingOn } : {}),
      ...(waitingThread
        ? {
            waitingThread,
            waitingOnNeedsYou: sectionFor(waitingThread) === "needs",
          }
        : {}),
      waitingCount:
        thread.homeWaitingCount ??
        waitingCounts.get(`${thread.environmentId}\u0001${thread.id}`) ??
        0,
    };
  });
  const sectionOrder: Record<HomeDashboardSection, number> = {
    needs: 0,
    waiting: 1,
    done: 2,
    wrapped: 3,
    running: 4,
  };
  const projectOrder = new Map(
    input.projects.map((project, index) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      index,
    ]),
  );
  return rows.sort(
    (a, b) =>
      sectionOrder[a.section] - sectionOrder[b.section] ||
      (projectOrder.get(a.projectKey) ?? Infinity) - (projectOrder.get(b.projectKey) ?? Infinity) ||
      activity(b.thread) - activity(a.thread),
  );
}

export function countHomeDashboardRows(
  rows: ReadonlyArray<HomeDashboardRowLike>,
): HomeDashboardCounts {
  const counts = { needs: 0, waiting: 0, done: 0, wrapped: 0, running: 0 };
  for (const row of rows) {
    // An ask marked as read stays listed but quiet, so it does not count as needing you.
    if (row.section === "needs" && row.thread !== undefined && isHomeAskRead(row.thread)) continue;
    // A reply already read sits under Wrapped up, so it counts there, not as new.
    if (row.section === "done" && row.thread !== undefined && !isHomeFinishedUnseen(row.thread)) {
      counts.wrapped += 1;
      continue;
    }
    counts[row.section] += 1;
  }
  return counts;
}

export function homeCountSegments(
  counts: HomeDashboardCounts,
  resolve: M = mFallback,
): ReadonlyArray<{ readonly section: HomeDashboardSection; readonly text: string }> {
  const { needs, waiting, done, wrapped, running } = counts;
  return [
    ...(needs > 0
      ? [{ section: "needs" as const, text: resolve(msg`${{ needs }} need you`) }]
      : []),
    ...(waiting > 0
      ? [{ section: "waiting" as const, text: resolve(msg`${{ waiting }} waiting`) }]
      : []),
    ...(done > 0 ? [{ section: "done" as const, text: resolve(msg`${{ done }} new`) }] : []),
    ...(wrapped > 0
      ? [{ section: "wrapped" as const, text: resolve(msg`${{ wrapped }} wrapped up`) }]
      : []),
    ...(running > 0
      ? [{ section: "running" as const, text: resolve(msg`${{ running }} running`) }]
      : []),
  ];
}

export function filterHomeDashboardRows<T extends HomeDashboardRowLike>(
  rows: ReadonlyArray<T>,
  section: HomeDashboardSection | "all",
  projectKey: string | "all",
): ReadonlyArray<T> {
  return rows.filter(
    (row) =>
      (section === "all" || row.section === section) &&
      (projectKey === "all" || row.projectKey === projectKey),
  );
}

/** Settled threads one step of Home's Settled group shows before "Show more". */
export const HOME_SETTLED_PAGE_SIZE = 20;

export interface HomeParkedThreads {
  /** Soonest wake first. */
  readonly snoozed: ReadonlyArray<EnvironmentThreadShell>;
  /** Newest settled first. A thread both snoozed and settled is listed as snoozed only. */
  readonly settled: ReadonlyArray<EnvironmentThreadShell>;
  /** Chain predecessors (newest first) nested under a snoozed or settled head, by scoped thread key. */
  readonly predecessorsByKey: ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>>;
}

/** Threads Home keeps out of its rows because Maxi parked them: snoozed or settled. */
export function deriveHomeParkedThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
}): HomeParkedThreads {
  const snoozed: EnvironmentThreadShell[] = [];
  const settled: EnvironmentThreadShell[] = [];
  // A successor chain is one row: members nest under the head, so they are neither snoozed nor
  // settled rows of their own, and the head sits where its own state puts it.
  const chainMembers = resolveLiveSuccessorsByThreadKey(input.threads);
  const predecessorsByHead = resolveChainPredecessorsByHeadKey(input.threads);
  for (const thread of input.threads) {
    const key = scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
    if (
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      chainMembers.has(key) ||
      isShownUnderParent(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.lineage,
        input.delegatedUnderParent ?? NO_DELEGATED,
      )
    )
      continue;
    if (effectiveSnoozed(thread, { now: input.now })) snoozed.push(thread);
    else if (thread.settledOverride === "settled") settled.push(thread);
  }
  const at = (value: string | null | undefined) => Date.parse(value ?? "") || 0;
  return {
    snoozed: snoozed.sort((a, b) => at(a.snoozedUntil) - at(b.snoozedUntil)),
    // D578: newest real finish first; a later settle by triage does not move a thread up.
    settled: settled.sort(compareThreadsByHistory),
    predecessorsByKey: new Map(
      [...predecessorsByHead].map(([key, members]) => [key, sortThreadsByHistory(members)]),
    ),
  };
}

/**
 * Threads in Home's Settled group, loaded or not: the listed rows plus the older settled threads
 * the server counts that are not held yet. Once every older page has been read (`exhausted`) the
 * remainder is threads Home does not list, so it no longer counts.
 */
export function homeSettledTotal(input: {
  readonly listed: number;
  readonly unloaded: number;
  readonly exhausted: boolean;
}): number {
  return input.listed + (input.exhausted ? 0 : input.unloaded);
}

function relativeAge(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** "until 14:30" (or "until Sat 14:30" on another day) for snoozed, "settled 3d ago" for settled. */
export function formatHomeParkedTime(
  thread: Pick<EnvironmentThreadShell, "snoozedUntil" | "settledAt">,
  kind: "snoozed" | "settled",
  now: string,
  timeZone?: string,
): string {
  const nowMs = Date.parse(now);
  if (kind === "settled") {
    const settledMs = Date.parse(thread.settledAt ?? "");
    return Number.isFinite(settledMs) && Number.isFinite(nowMs)
      ? `settled ${relativeAge(nowMs - settledMs)} ago`
      : "settled";
  }
  const untilMs = Date.parse(thread.snoozedUntil ?? "");
  if (!Number.isFinite(untilMs)) return "snoozed";
  const zone = timeZone ? { timeZone } : {};
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...zone,
  }).format(new Date(untilMs));
  const day = (ms: number) => new Intl.DateTimeFormat("en-CA", zone).format(new Date(ms));
  if (day(untilMs) === day(nowMs)) return `until ${clock}`;
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", ...zone }).format(
    new Date(untilMs),
  );
  return `until ${weekday} ${clock}`;
}

/** "N threads" for a Home row that continues earlier threads; null when it has no chain. */
export function homeChainToggleLabel(row: Pick<HomeDashboardRow, "predecessors">): string | null {
  return row.predecessors.length === 0 ? null : `${row.predecessors.length + 1} threads`;
}

/** One chain entry: a superseded thread still finishing, or one its successor settled. */
export function homeChainEntryText(
  title: string,
  finishing: boolean,
  resolve: M = mFallback,
): string {
  return finishing
    ? resolve(msg`${{ title }} · finishing`)
    : resolve(msg`${{ title }} · settled by successor`);
}

export function homeChainEntryLabel(
  previous: EnvironmentThreadShell,
  resolve: M = mFallback,
): {
  readonly finishing: boolean;
  readonly text: string;
} {
  const finishing = previous.supersededBy != null && threadRuntimeIsActive(previous.runtime);
  return {
    finishing,
    text: homeChainEntryText(previous.title, finishing, resolve),
  };
}
