// oxlint-disable effecttsgo/global-date -- history labels use local calendar days and Intl formatting.
import * as DateTime from "effect/DateTime";
import { mSource, msg, type M } from "gt-i18n";

import type { EnvironmentThreadShell } from "./models.ts";
import { isAutoSnooze, isIndefiniteSnooze } from "./threadSettled.ts";
import { resolveThreadActivityTimestamp } from "./threadSort.ts";

/**
 * When a thread really finished (D578): the handoff time for a handed-off thread, else the end of
 * its last run for a settled one, else the settle time. `updatedAt` and later settles by a
 * successor or triage are metadata touches and never count as the finish.
 */
export type ThreadHistoryTimeInput = Pick<
  EnvironmentThreadShell,
  "settledAt" | "snoozedUntil" | "snoozedAt" | "latestUserMessageAt" | "latestRun" | "updatedAt"
> & {
  readonly supersededBy?: EnvironmentThreadShell["supersededBy"];
  readonly latestConversationMessageAt?: string | null;
};

export type ThreadHistoryTime =
  | { readonly kind: "handedOff"; readonly at: string }
  | { readonly kind: "finished"; readonly at: string }
  | { readonly kind: "lastActive"; readonly at: string | null };

function validIso(value: string | null | undefined): string | null {
  return value != null && Number.isFinite(Date.parse(value)) ? value : null;
}

function runIsLive(thread: ThreadHistoryTimeInput): boolean {
  const run = thread.latestRun;
  return run != null && run.completedAt == null && run.startedAt != null;
}

export function resolveThreadHistoryTime(thread: ThreadHistoryTimeInput): ThreadHistoryTime {
  // Typed as DateTime.Utc, but shells decoded from JSON caches carry the ISO string.
  const rawHandoff: unknown = thread.supersededBy?.at;
  const handedOff = validIso(
    rawHandoff == null
      ? null
      : typeof rawHandoff === "string"
        ? rawHandoff
        : DateTime.formatIso(rawHandoff as DateTime.Utc),
  );
  if (handedOff !== null) return { kind: "handedOff", at: handedOff };
  if (validIso(thread.settledAt) !== null && !runIsLive(thread)) {
    const runEnd = validIso(thread.latestRun?.completedAt);
    return { kind: "finished", at: runEnd ?? (thread.settledAt as string) };
  }
  return { kind: "lastActive", at: resolveThreadActivityTimestamp(thread) };
}

/** Finish time for sorting; unfinished threads use their last activity. */
function threadHistorySortMs(thread: ThreadHistoryTimeInput): number {
  const at = resolveThreadHistoryTime(thread).at;
  const ms = at === null ? Number.NaN : Date.parse(at);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * Newest finish first (D578). Unfinished threads (still working) come before finished ones,
 * newest activity first; ties break on id so the order is stable.
 */
export function compareThreadsByHistory<T extends ThreadHistoryTimeInput & { readonly id: string }>(
  a: T,
  b: T,
): number {
  const aOpen = resolveThreadHistoryTime(a).kind === "lastActive" ? 0 : 1;
  const bOpen = resolveThreadHistoryTime(b).kind === "lastActive" ? 0 : 1;
  if (aOpen !== bOpen) return aOpen - bOpen;
  const diff = threadHistorySortMs(b) - threadHistorySortMs(a);
  if (diff !== 0 && Number.isFinite(diff)) return diff;
  if (diff !== 0) return threadHistorySortMs(a) === Number.NEGATIVE_INFINITY ? 1 : -1;
  // Same finish time: the one active last comes first, then id, so ties never shuffle.
  const activity = (thread: T) => {
    const ms = Date.parse(resolveThreadActivityTimestamp(thread) ?? "");
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  };
  const activityDiff = activity(b) - activity(a);
  if (activityDiff !== 0 && Number.isFinite(activityDiff)) return activityDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortThreadsByHistory<T extends ThreadHistoryTimeInput & { readonly id: string }>(
  threads: ReadonlyArray<T>,
): T[] {
  return [...threads].sort(compareThreadsByHistory);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatHistoryClock(date: Date, zone: { readonly timeZone?: string }, hour12: boolean) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    // hour12: false can print midnight as 24:05 in en-US; h23 prints 00:05.
    ...(hour12 ? { hour12: true } : { hourCycle: "h23" as const }),
    ...zone,
  }).format(date);
}

/** True when both instants fall on the same calendar day (in `timeZone` when given). */
export function isSameHistoryDay(aMs: number, bMs: number, timeZone?: string): boolean {
  const day = (value: number) =>
    new Intl.DateTimeFormat("en-CA", timeZone ? { timeZone } : {}).format(new Date(value));
  return day(aMs) === day(bMs);
}

/** The clock part alone, as `formatHistoryDateTime` writes it: "2:36 PM", or "14:36" in 24-hour. */
export function formatHistoryClockTime(
  iso: string,
  timeZone?: string,
  options?: { readonly hour12?: boolean },
): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return formatHistoryClock(new Date(ms), timeZone ? { timeZone } : {}, options?.hour12 ?? true);
}

/**
 * Absolute date and 12-hour time (D467): "Today 2:36 PM", "Yesterday 9:05 AM", "Mon 2:36 PM"
 * within a week, "Dec 14, 2:36 PM" this year, "Dec 14 2025, 2:36 PM" otherwise.
 * `hour12: false` is for someone who picked 24-hour timestamps.
 */
export function formatHistoryDateTime(
  iso: string,
  now: string,
  timeZone?: string,
  resolve: M = mSource,
  options?: { readonly hour12?: boolean },
): string {
  const ms = Date.parse(iso);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(ms)) return "";
  const zone = timeZone ? { timeZone } : {};
  const date = new Date(ms);
  const clock = formatHistoryClock(date, zone, options?.hour12 ?? true);
  if (!Number.isFinite(nowMs)) {
    return `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", ...zone }).format(date)}, ${clock}`;
  }
  // Local calendar days can have 23 or 25 hours across a clock change.
  const calendar = new Intl.DateTimeFormat("en-US", zone);
  const day = (value: number) => {
    const parts = new Map(
      calendar.formatToParts(value).map((part) => [part.type, Number(part.value)]),
    );
    return Date.UTC(parts.get("year")!, parts.get("month")! - 1, parts.get("day")!);
  };
  const daysApart = (day(ms) - day(nowMs)) / DAY_MS;
  if (daysApart === 0) return resolve(msg`Today ${{ clock }}`);
  if (daysApart === -1) return resolve(msg`Yesterday ${{ clock }}`);
  if (daysApart === 1) return resolve(msg`Tomorrow ${{ clock }}`);
  if (Math.abs(daysApart) < 6) {
    const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", ...zone }).format(date);
    return `${weekday} ${clock}`;
  }
  const year = (value: number) =>
    new Intl.DateTimeFormat("en-US", { year: "numeric", ...zone }).format(new Date(value));
  const sameYear = year(ms) === year(nowMs);
  const monthDay = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...zone,
  }).format(date);
  return `${monthDay}, ${clock}`;
}

/** "Handed off Today 2:36 PM", "Finished Dec 14, 9:05 AM" or "Last active Yesterday 6:10 PM". */
export function formatThreadHistoryLabel(
  thread: ThreadHistoryTimeInput,
  now: string,
  timeZone?: string,
  resolve: M = mSource,
): string | null {
  return formatHistoryTimeLabel(resolveThreadHistoryTime(thread), now, timeZone, resolve);
}

/** The same label from an already resolved history time (e.g. a header predecessor entry). */
export function formatHistoryTimeLabel(
  time: ThreadHistoryTime,
  now: string,
  timeZone?: string,
  resolve: M = mSource,
): string | null {
  if (time.at === null) return null;
  const when = formatHistoryDateTime(time.at, now, timeZone, resolve);
  if (time.kind === "handedOff") return resolve(msg`Handed off ${{ when }}`);
  if (time.kind === "finished") return resolve(msg`Finished ${{ when }}`);
  return resolve(msg`Last active ${{ when }}`);
}

export function relativeAge(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function formatPredecessorTimeLabel(
  thread:
    | ThreadHistoryTimeInput
    | {
        readonly history: ThreadHistoryTime;
        readonly latestConversationMessageAt: string | null;
        readonly settledAt: string | null;
      },
  now: string,
  timeZone?: string,
  resolve: M = mSource,
): string {
  const history = "history" in thread ? thread.history : resolveThreadHistoryTime(thread);
  const last = validIso(thread.latestConversationMessageAt);
  const settled = validIso(thread.settledAt);
  const withAge = (iso: string) => {
    const when = formatHistoryDateTime(iso, now, timeZone, resolve);
    const elapsed = Date.parse(now) - Date.parse(iso);
    if (!Number.isFinite(elapsed) || elapsed < 0) return when;
    if (elapsed < 60_000) return resolve(msg`${{ when }} (just now)`);
    return resolve(msg`${{ when }} (${{ age: relativeAge(elapsed) }} ago)`);
  };
  return [
    formatHistoryTimeLabel(history, now, timeZone, resolve),
    last === null
      ? resolve(msg`Last message unknown`)
      : resolve(msg`Last message ${{ when: withAge(last) }}`),
    settled === null ? null : resolve(msg`Settled ${{ when: withAge(settled) }}`),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Snoozed rows show both, clearly apart (D578): when it last did anything, and when it wakes. */
export function formatSnoozeTimes(
  thread: ThreadHistoryTimeInput,
  now: string,
  timeZone?: string,
  resolve: M = mSource,
): { readonly lastActive: string; readonly wakes: string } {
  const active = resolveThreadActivityTimestamp(thread);
  const until = validIso(thread.snoozedUntil);
  const activeAt = active === null ? null : formatHistoryDateTime(active, now, timeZone, resolve);
  const wakesAt = until === null ? null : formatHistoryDateTime(until, now, timeZone, resolve);
  return {
    lastActive:
      activeAt === null
        ? resolve(msg`Last active unknown`)
        : resolve(msg`Last active ${{ when: activeAt }}`),
    wakes:
      until !== null && isAutoSnooze(until)
        ? resolve(msg({ context: "snoozed row marked auto snooze" })`Auto snooze`)
        : until !== null && isIndefiniteSnooze(until)
          ? resolve(msg({ context: "snoozed row with no wake time" })`Snoozed indefinitely`)
          : wakesAt === null
            ? resolve(msg`Wakes: no time set`)
            : resolve(msg`Wakes ${{ when: wakesAt }}`),
  };
}

/** Subagent rows: when the child finished, or started when it is still running. */
export function formatSubagentHistoryTime(
  item: { readonly startedAt?: string | null; readonly completedAt?: string | null },
  now: string,
  timeZone?: string,
  resolve: M = mSource,
): string | null {
  const done = validIso(item.completedAt);
  if (done !== null) return formatHistoryDateTime(done, now, timeZone, resolve);
  const started = validIso(item.startedAt);
  if (started === null) return null;
  const when = formatHistoryDateTime(started, now, timeZone, resolve);
  return resolve(msg`Started ${{ when }}`);
}

/** How long before a takeover a carried child must have ended to count as old history (D579). */
const STALE_CARRIED_SUBAGENT_MS = 6 * 60 * 60 * 1000;

function timestampMillis(value: unknown): number | null {
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  return null;
}

/**
 * A subagent row a successor carried over at takeover (turn item id `takeover:...`) whose child
 * ended well before that takeover (D579). Such rows are old history: they fold behind "Show more"
 * instead of being pinned, even when they failed, and stay reachable there and in the predecessor.
 */
export function isStaleCarriedSubagent(item: {
  readonly id?: string | undefined;
  readonly status: string;
  readonly completedAt?: unknown;
  readonly updatedAt?: unknown;
}): boolean {
  if (item.id === undefined || !item.id.startsWith("takeover:")) return false;
  // A child still waiting on Maxi is never old history; live children have no completedAt.
  if (item.status === "waiting") return false;
  const ended = timestampMillis(item.completedAt);
  const carried = timestampMillis(item.updatedAt);
  return ended !== null && carried !== null && carried - ended > STALE_CARRIED_SUBAGENT_MS;
}
